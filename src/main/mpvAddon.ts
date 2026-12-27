import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { platformDir } from './mpvBinary'

/**
 * macOS 原生播放插件（进程内 libmpv + NSView 嵌入）的加载封装。
 *
 * 插件 ABI 为 Node-API：与 Electron/Node 版本无关，无需按 Electron rebuild。
 * 产物由 scripts/stage-macos-embedded.mjs 构建并放入
 * resources/bin/darwin-<arch>/embedded/（xiaobai_mpv.node + lib/ 下的 libmpv 运行时），
 * 经 electron-builder extraResources 随包分发。
 *
 * 插件不可用（非 macOS、未构建、加载失败）时返回 null，由调用方回退到
 * mpv 子进程模式（独立窗口，即旧行为）。
 */

export interface EmbeddedMpvCreateOptions {
  /** Electron 主窗口的 NSView 指针（getNativeWindowHandle() 返回的 Buffer 前 8 字节） */
  viewHandle: bigint
  /** 'auto-safe' | 'no'，与子进程模式 --hwdec 一致 */
  hwdec: string
  logFile?: string
  extraOptions?: Record<string, string>
  /** mpv 事件/命令回复，JSON 行格式与 --input-ipc-server 完全一致；在 JS 主线程回调 */
  onEventLine: (line: string) => void
}

export interface EmbeddedMpvAddon {
  isSupported(): boolean
  createPlayer(options: EmbeddedMpvCreateOptions): string
  sendCommand(sessionId: string, requestId: number, cmd: unknown[]): void
  syncSize(sessionId: string): void
  setRenderVisible(sessionId: string, visible: boolean): void
  destroyPlayer(sessionId: string): void
}

/** 对插件会话的薄封装：隐藏 sessionId，destroy 后所有操作静默无效果。 */
export class EmbeddedMpvPlayer {
  private sessionId: string
  private destroyed = false

  constructor(
    private readonly addon: EmbeddedMpvAddon,
    sessionId: string
  ) {
    this.sessionId = sessionId
  }

  sendCommand(requestId: number, cmd: unknown[]): void {
    if (this.destroyed) return
    this.addon.sendCommand(this.sessionId, requestId, cmd)
  }

  syncSize(): void {
    if (this.destroyed) return
    try {
      this.addon.syncSize(this.sessionId)
    } catch {
      // 会话可能已被销毁
    }
  }

  setRenderVisible(visible: boolean): void {
    if (this.destroyed) return
    try {
      this.addon.setRenderVisible(this.sessionId, visible)
    } catch {
      // 会话可能已被销毁
    }
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    const id = this.sessionId
    this.sessionId = ''
    try {
      this.addon.destroyPlayer(id)
    } catch (err) {
      console.warn('[mpv] 销毁内嵌播放会话失败：', (err as Error).message)
    }
  }
}

function addonCandidates(): string[] {
  const rel = path.join('resources', 'bin', platformDir(), 'embedded', 'xiaobai_mpv.node')
  const candidates: string[] = []
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'bin', platformDir(), 'embedded', 'xiaobai_mpv.node'))
  }
  try {
    const appPath = app.getAppPath()
    candidates.push(path.join(appPath, rel))
    candidates.push(path.join(appPath, 'native', 'build', 'Release', 'xiaobai_mpv.node'))
    if (process.cwd() !== appPath) {
      candidates.push(path.join(process.cwd(), rel))
    }
  } catch {
    // app 尚未 ready 时忽略
  }
  return candidates
}

let cachedAddon: EmbeddedMpvAddon | null = null
let loadAttempted = false

/** 加载 macOS 原生播放插件；不可用时返回 null（调用方回退子进程模式）。 */
export function loadEmbeddedMpvAddon(): EmbeddedMpvAddon | null {
  if (process.platform !== 'darwin') return null
  if (loadAttempted) return cachedAddon
  loadAttempted = true
  for (const candidate of addonCandidates()) {
    try {
      if (!fs.existsSync(candidate)) continue
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const addon = require(candidate) as EmbeddedMpvAddon
      if (typeof addon?.createPlayer !== 'function' || !addon.isSupported()) {
        console.warn(`[mpv] 原生插件不可用：${candidate}`)
        continue
      }
      cachedAddon = addon
      console.log(`[mpv] 已加载内嵌播放插件：${candidate}`)
      return cachedAddon
    } catch (err) {
      console.warn(`[mpv] 加载原生插件失败（${candidate}）：`, (err as Error).message)
    }
  }
  return null
}