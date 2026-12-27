import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { MpvEvent, MpvTick } from '../shared/types'
import { getMpvEnv } from './mpvBinary'
import { loadEmbeddedMpvAddon, EmbeddedMpvPlayer } from './mpvAddon'

interface PendingRequest {
  resolve: (value: any) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

const OBSERVED_PROPERTIES: Array<[number, string]> = [
  [1, 'pause'],
  [2, 'volume'],
  [3, 'mute'],
  [4, 'duration'],
  [5, 'speed'],
  [6, 'track-list'],
  [7, 'sid'],
  [8, 'aid'],
  [9, 'media-title'],
  [10, 'path'],
  [11, 'video-params'],
  [12, 'audio-params'],
  [13, 'metadata'],
  [14, 'sub-visibility'],
  [15, 'sub-delay'],
  [16, 'hwdec-current'],
  [17, 'file-format']
]

const TICK_INTERVAL_MS = 200
const COMMAND_TIMEOUT_MS = 15000

export interface MpvStartOptions {
  mpvPath: string
  wid: string | null
  hwdec: boolean
  logFile?: string
  extraArgs?: string[]
}

export interface MpvEmbeddedStartOptions {
  /** Electron 主窗口 NSView 指针（macOS 内嵌播放的宿主视图） */
  viewHandle: bigint
  hwdec: boolean
  logFile?: string
  extraOptions?: Record<string, string>
}

export class MpvController {
  onEvent: ((ev: MpvEvent) => void) | null = null
  onTick: ((tick: MpvTick) => void) | null = null

  private proc: ChildProcess | null = null
  private socket: net.Socket | null = null
  private embedded: EmbeddedMpvPlayer | null = null
  private sockPath = ''
  private readBuffer = ''
  private connected = false
  private fileLoaded = false
  private reqId = 0
  private pending = new Map<number, PendingRequest>()
  private tickTimer: NodeJS.Timeout | null = null
  private tickBusy = false
  private cachedDuration: number | null = null
  private stopping = false
  private recentLogs: string[] = []
  private exited = false
  private exitCode: number | null = null
  private spawnError: Error | null = null
  private logFile = ''

  get isConnected(): boolean {
    return this.connected
  }

  /** Wait until the IPC socket is connected (used to avoid races right after startup). */
  async waitConnected(timeoutMs = 15000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!this.connected) {
      if (this.stopping) throw new Error('mpv 已退出')
      if (this.spawnError) {
        throw new Error(this.describeFailure(`mpv 启动失败：${this.spawnError.message}`))
      }
      if (this.exited || (this.proc && this.proc.exitCode != null)) {
        const code = this.exitCode ?? this.proc?.exitCode
        throw new Error(this.describeFailure(`mpv 进程已退出（退出码 ${code ?? '未知'}）`))
      }
      if (Date.now() > deadline) throw new Error(this.describeFailure('mpv 未连接（启动超时）'))
      await new Promise((r) => setTimeout(r, 30))
    }
  }

  /** Build a concise diagnostic summary from the mpv log (falls back to captured stderr). */
  private describeFailure(base: string): string {
    let lines: string[] = []
    if (this.logFile) {
      try {
        const stat = fs.statSync(this.logFile)
        const size = Math.min(stat.size, 32 * 1024)
        if (size > 0) {
          const fd = fs.openSync(this.logFile, 'r')
          try {
            const buf = Buffer.alloc(size)
            fs.readSync(fd, buf, 0, size, stat.size - size)
            lines = buf
              .toString('utf8')
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)
          } finally {
            fs.closeSync(fd)
          }
        }
      } catch {
        // log file may not exist yet
      }
    }
    if (!lines.length) lines = this.recentLogs
    const important = lines.filter((l) => /\[(e|f)\]|error|fail|cannot|couldn't|exited/i.test(l))
    const picked = (important.length ? important.slice(-3) : lines.slice(-3)).map((l) =>
      l.replace(/^\[[^\]]*\]\[[^\]]*\](?:\[[^\]]*\])?\s*/, '').trim()
    )
    const detail = picked.join('；').slice(0, 300)
    if (detail) console.warn(`[mpv] ${base}：${detail}${this.logFile ? `（${this.logFile}）` : ''}`)
    return detail ? `${base}：${detail}` : base
  }

  async start(opts: MpvStartOptions): Promise<void> {
    this.stopping = false
    this.connected = false
    this.exited = false
    this.exitCode = null
    this.spawnError = null
    this.recentLogs = []
    this.initLogFile(opts.logFile)
    this.sockPath = this.makeSocketPath()
    this.cleanupSocketFile()
    const args: string[] = [
      '--no-config',
      '--idle=yes',
      `--input-ipc-server=${this.sockPath}`,
      '--no-terminal',
      '--input-default-bindings=no',
      '--input-vo-keyboard=no',
      '--osc=no',
      '--osd-level=0',
      '--osd-on-seek=no',
      // Do NOT use --force-window=yes here: it makes mpv create the VO during idle startup.
      // On systems whose GPU driver cannot initialize D3D11/GPU contexts (notably some VMs),
      // that fatal error makes mpv exit before the IPC socket connects, which surfaces as
      // "mpv 未连接" and prevents playback entirely. Let the VO initialize on first playback.
      '--keep-open=no',
      '--no-resume-playback',
      '--save-position-on-quit=no',
      '--sub-auto=no',
      '--audio-display=no',
      '--load-scripts=no',
      '--msg-level=all=warn',
      `--hwdec=${opts.hwdec ? 'auto-safe' : 'no'}`
    ]
    if (this.logFile) args.push(`--log-file=${this.logFile}`)
    if (opts.wid) args.push(`--wid=${opts.wid}`)
    // Electron runs on X11/XWayland on Linux; force mpv's X11 GPU context so it does not
    // fall back to EGL/VDPAU probing on systems where auto-detection is unreliable.
    if (process.platform === 'linux') args.push('--gpu-context=x11')
    if (opts.extraArgs) args.push(...opts.extraArgs)

    let proc: ChildProcess
    try {
      proc = spawn(opts.mpvPath, args, {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
        // On Windows mpv.exe statically imports vulkan-1.dll. Electron ships that loader
        // next to its own executable, so run mpv from the app directory as a fallback DLL
        // search path (also added to PATH by getMpvEnv) for machines without a system copy.
        cwd: process.platform === 'win32' ? path.dirname(process.execPath) : undefined,
        env: getMpvEnv(opts.mpvPath)
      })
    } catch (err) {
      const message = `无法启动 mpv：${(err as Error).message}`
      this.emit({ type: 'process-error', message })
      throw new Error(message)
    }
    this.proc = proc
    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue
        this.recentLogs.push(line)
        if (this.recentLogs.length > 80) this.recentLogs.shift()
      }
    })
    proc.on('error', (err) => {
      this.spawnError = err
      this.connected = false
      this.emit({ type: 'process-error', message: `mpv 进程错误：${err.message}` })
    })
    proc.on('exit', (code, signal) => {
      const wasStopping = this.stopping
      this.exited = true
      this.exitCode = code
      this.connected = false
      this.fileLoaded = false
      this.stopTick()
      this.rejectAllPending(new Error('mpv 进程已退出'))
      this.socket?.destroy()
      this.socket = null
      this.cleanupSocketFile()
      if (!wasStopping) {
        const base = `mpv 进程意外退出（退出码 ${code ?? '未知'}${signal ? `，信号 ${signal}` : ''}）`
        console.warn(`[mpv] ${base}`)
        this.emit({ type: 'process-exit', code })
      }
    })

    await this.connectWithRetry()
    for (const [id, name] of OBSERVED_PROPERTIES) {
      try {
        await this.command(['observe_property', id, name])
      } catch (err) {
        console.warn(`[mpv] observe_property ${name} failed:`, (err as Error).message)
      }
    }
    this.startTick()
  }

  /**
   * macOS 内嵌播放：进程内 libmpv，经原生插件把视频渲染进 Electron 窗口
   * （mpv 官方 macOS 二进制忽略 --wid，只能走 render API 嵌入）。
   * 失败时抛错，由调用方回退到 start() 子进程模式。
   */
  async startEmbedded(opts: MpvEmbeddedStartOptions): Promise<void> {
    this.stopping = false
    this.connected = false
    this.exited = false
    this.exitCode = null
    this.spawnError = null
    this.recentLogs = []
    this.fileLoaded = false
    this.initLogFile(opts.logFile)

    const addon = loadEmbeddedMpvAddon()
    if (!addon) {
      throw new Error('内嵌播放插件不可用（未构建或加载失败）')
    }

    const player = new EmbeddedMpvPlayer(
      addon,
      addon.createPlayer({
        viewHandle: opts.viewHandle,
        hwdec: opts.hwdec ? 'auto-safe' : 'no',
        logFile: opts.logFile,
        extraOptions: opts.extraOptions,
        onEventLine: (line) => this.onEmbeddedLine(line)
      })
    )
    this.embedded = player
    this.connected = true

    for (const [id, name] of OBSERVED_PROPERTIES) {
      try {
        await this.command(['observe_property', id, name])
      } catch (err) {
        console.warn(`[mpv] observe_property ${name} failed:`, (err as Error).message)
      }
    }
    this.startTick()
  }

  private initLogFile(logFile?: string): void {
    this.logFile = logFile || ''
    if (this.logFile) {
      try {
        fs.mkdirSync(path.dirname(this.logFile), { recursive: true })
        fs.writeFileSync(this.logFile, '')
      } catch {
        this.logFile = ''
      }
    }
  }

  /** 内嵌插件事件行：与 JSON IPC 输出同构，直接复用 socket 模式的解析逻辑。 */
  private onEmbeddedLine(line: string): void {
    if (!this.embedded || this.stopping) return
    // 内嵌模式没有 stderr 捕获：warn 级日志经 log-message 事件进入 recentLogs，
    // 供启动/播放失败的诊断信息使用（socket 模式则来自 stderr）。
    if (line.includes('"log-message"')) {
      try {
        const msg = JSON.parse(line)
        if (msg.event === 'log-message') {
          const text = String(msg.text ?? '').trim()
          if (text) {
            this.recentLogs.push(text)
            if (this.recentLogs.length > 80) this.recentLogs.shift()
          }
          return
        }
      } catch {
        // 解析失败则按普通行处理
      }
    }
    this.onLine(line)
  }

  private makeSocketPath(): string {
    if (process.platform === 'win32') {
      return `\\\\.\\pipe\\xiaobai-player-mpv-${process.pid}`
    }
    return path.join(os.tmpdir(), `xiaobai-player-mpv-${process.pid}.sock`)
  }

  private cleanupSocketFile(): void {
    if (process.platform === 'win32' || !this.sockPath) return
    try {
      if (fs.existsSync(this.sockPath)) fs.unlinkSync(this.sockPath)
    } catch {
      // ignore
    }
  }

  private async connectWithRetry(): Promise<void> {
    const deadline = Date.now() + 15000
    let lastError: Error | null = null
    while (Date.now() < deadline) {
      if (this.spawnError || this.exited || !this.proc || this.proc.exitCode != null) break
      try {
        await this.connectOnce()
        return
      } catch (err) {
        lastError = err as Error
        await new Promise((r) => setTimeout(r, 60))
      }
    }
    let reason: string
    if (this.spawnError) {
      reason = `mpv 启动失败：${this.spawnError.message}`
    } else if (this.exited || (this.proc && this.proc.exitCode != null)) {
      const code = this.exitCode ?? this.proc?.exitCode
      reason = `mpv 进程已退出（退出码 ${code ?? '未知'}）`
    } else {
      reason = `无法连接 mpv IPC：${lastError?.message ?? '超时'}`
    }
    throw new Error(this.describeFailure(reason))
  }

  private connectOnce(): Promise<void> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(this.sockPath)
      let settled = false
      const onError = (err: Error) => {
        sock.destroy()
        if (!settled) {
          settled = true
          reject(err)
        }
      }
      sock.once('error', onError)
      sock.once('connect', () => {
        settled = true
        sock.removeListener('error', onError)
        this.socket = sock
        this.connected = true
        this.readBuffer = ''
        sock.setEncoding('utf8')
        sock.on('data', (chunk: string) => this.onData(chunk))
        sock.on('error', (err) => {
          console.warn('[mpv] IPC socket error:', err.message)
        })
        sock.on('close', () => {
          this.connected = false
        })
        resolve()
      })
    })
  }

  private onData(chunk: string): void {
    this.readBuffer += chunk
    let idx: number
    while ((idx = this.readBuffer.indexOf('\n')) >= 0) {
      const line = this.readBuffer.slice(0, idx).trim()
      this.readBuffer = this.readBuffer.slice(idx + 1)
      if (line) this.onLine(line)
    }
  }

  private onLine(line: string): void {
    let msg: any
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (msg.request_id != null) {
      const pending = this.pending.get(msg.request_id)
      if (!pending) return
      this.pending.delete(msg.request_id)
      clearTimeout(pending.timer)
      if (msg.error && msg.error !== 'success') pending.reject(new Error(String(msg.error)))
      else pending.resolve(msg.data)
      return
    }
    if (msg.event) this.handleEvent(msg)
  }

  private handleEvent(msg: any): void {
    switch (msg.event) {
      case 'property-change': {
        if (msg.name === 'duration' && typeof msg.data === 'number') this.cachedDuration = msg.data
        if (msg.name === 'path' && !msg.data) this.fileLoaded = false
        this.emit({ type: 'property', name: String(msg.name ?? ''), value: msg.data })
        break
      }
      case 'start-file': {
        this.fileLoaded = false
        this.cachedDuration = null
        this.emit({ type: 'start-file' })
        break
      }
      case 'file-loaded': {
        this.fileLoaded = true
        this.emit({ type: 'file-loaded' })
        // mpv only emits property-change when values differ, so refresh key props explicitly for each new file.
        void this.refreshKeyProperties()
        break
      }
      case 'end-file': {
        this.fileLoaded = false
        const fileError = msg.file_error ?? msg.error
        const ev: MpvEvent = {
          type: 'end-file',
          reason: String(msg.reason ?? ''),
          error: fileError ? String(fileError) : undefined
        }
        this.emit(ev)
        break
      }
      case 'seek':
        this.emit({ type: 'seek' })
        break
      case 'playback-restart':
        this.emit({ type: 'playback-restart' })
        break
      case 'shutdown':
        this.emit({ type: 'shutdown' })
        break
      default:
        break
    }
  }

  private async refreshKeyProperties(): Promise<void> {
    const names = ['pause', 'duration', 'speed', 'sid', 'aid', 'volume', 'mute', 'track-list', 'sub-visibility', 'sub-delay']
    for (const name of names) {
      try {
        const value = await this.getProperty(name)
        if (name === 'duration' && typeof value === 'number') this.cachedDuration = value
        this.emit({ type: 'property', name, value })
      } catch {
        // property may be unavailable for the current file
      }
    }
  }

  private emit(ev: MpvEvent): void {
    try {
      this.onEvent?.(ev)
    } catch (err) {
      console.error('[mpv] event handler error:', err)
    }
  }

  command(cmd: unknown[]): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.reqId
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`mpv 命令超时：${String(cmd[0])}`))
      }, COMMAND_TIMEOUT_MS)
      this.pending.set(id, { resolve, reject, timer })
      const player = this.embedded
      if (player) {
        // 内嵌模式：命令经原生插件直达 libmpv，回复以 JSON 行走同一解析管线。
        try {
          player.sendCommand(id, cmd)
        } catch (err) {
          clearTimeout(timer)
          this.pending.delete(id)
          reject(err as Error)
        }
        return
      }
      if (!this.socket || !this.connected) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new Error('mpv 未连接'))
        return
      }
      try {
        this.socket.write(`${JSON.stringify({ command: cmd, request_id: id })}\n`)
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(err as Error)
      }
    })
  }

  async setProperty(name: string, value: unknown): Promise<void> {
    await this.command(['set_property', name, value])
  }

  async getProperty(name: string): Promise<unknown> {
    return this.command(['get_property', name])
  }

  async loadFile(filePath: string): Promise<void> {
    await this.command(['loadfile', filePath, 'replace'])
  }

  async stopPlayback(): Promise<void> {
    try {
      await this.command(['stop'])
    } catch {
      // ignore
    }
  }

  getRecentLogs(): string[] {
    return [...this.recentLogs]
  }

  private startTick(): void {
    this.stopTick()
    this.tickTimer = setInterval(() => {
      if (!this.connected || !this.fileLoaded || this.tickBusy) return
      this.tickBusy = true
      this.getProperty('time-pos')
        .then((tp) => {
          this.onTick?.({
            timePos: typeof tp === 'number' && Number.isFinite(tp) ? tp : null,
            duration: this.cachedDuration
          })
        })
        .catch(() => {
          this.onTick?.({ timePos: null, duration: this.cachedDuration })
        })
        .finally(() => {
          this.tickBusy = false
        })
    }, TICK_INTERVAL_MS)
  }

  private stopTick(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer)
      this.tickTimer = null
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(err)
    }
    this.pending.clear()
  }

  /** Synchronously terminate mpv (used during app quit). */
  killNow(): void {
    this.stopping = true
    this.stopTick()
    const player = this.embedded
    if (player) {
      this.embedded = null
      this.connected = false
      this.fileLoaded = false
      this.rejectAllPending(new Error('mpv 已退出'))
      // 内嵌模式无子进程：直接销毁 libmpv 会话（同步、防死锁时序在插件内保证）。
      player.destroy()
      return
    }
    try {
      if (this.socket && this.connected) {
        this.socket.write(`${JSON.stringify({ command: ['quit'] })}\n`)
      }
    } catch {
      // ignore
    }
    const proc = this.proc
    this.proc = null
    if (proc && proc.exitCode == null) {
      try {
        proc.kill()
      } catch {
        // ignore
      }
    }
    this.socket?.destroy()
    this.socket = null
    this.cleanupSocketFile()
  }

  /** 窗口尺寸变化后同步内嵌视频视图（仅内嵌模式有效）。 */
  syncVideoSurface(): void {
    this.embedded?.syncSize()
  }

  /** 窗口最小化/恢复时暂停或恢复内嵌视频的绘制（仅内嵌模式有效）。 */
  setVideoSurfaceVisible(visible: boolean): void {
    this.embedded?.setRenderVisible(visible)
  }
}
