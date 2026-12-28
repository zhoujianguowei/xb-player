import { app, dialog, ipcMain, Menu, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { IPC } from '../shared/ipc'
import type {
  AppInfo,
  MpvEvent,
  MpvTick,
  ResizeDirection,
  Settings
} from '../shared/types'
import { MpvController } from './mpv'
import { getMpvVersion, resolveMpvBinary } from './mpvBinary'
import { VIDEO_EXTENSIONS } from './playlist/episodeParser'
import { makePlaylistItem, scanFolder, scanSiblings } from './playlist/scanner'
import { AppStore } from './store'
import { SubtitleService } from './subtitles/service'
import { WindowManager } from './windows'

const APP_DISPLAY_NAME = '小白影音'

// mpv's --wid embedding requires X11 on Linux (X11 or XWayland).
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('ozone-platform', 'x11')
}
app.setName(APP_DISPLAY_NAME)

let windows: WindowManager | null = null
let mpv: MpvController | null = null
let store: AppStore | null = null
let subtitleService: SubtitleService | null = null
let mpvPath = ''
let mpvVersion = ''
let rendererReady = false
let mpvStartupError: string | null = null
let pendingExternalFiles: string[] = []
const queuedMessages: Array<{ channel: string; payload: unknown }> = []

function extractFilePathsFromArgv(argv: string[], cwd: string): string[] {
  const out: string[] = []
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith('-')) continue
    try {
      const p = path.isAbsolute(arg) ? arg : path.resolve(cwd, arg)
      if (fs.existsSync(p) && fs.statSync(p).isFile()) out.push(p)
    } catch {
      // ignore
    }
  }
  return out
}

function deliverFiles(files: string[]): void {
  const existing = files.filter((f) => {
    try {
      return fs.existsSync(f) && fs.statSync(f).isFile()
    } catch {
      return false
    }
  })
  if (!existing.length) return
  if (rendererReady && windows) windows.send(IPC.APP_OPEN_FILES_EXTERNAL, existing)
  else pendingExternalFiles.push(...existing)
}

function flushPendingFiles(): void {
  if (!pendingExternalFiles.length) return
  const files = pendingExternalFiles
  pendingExternalFiles = []
  windows?.send(IPC.APP_OPEN_FILES_EXTERNAL, files)
}

function sendOrQueue(channel: string, payload: unknown): void {
  if (rendererReady && windows) {
    windows.send(channel, payload)
  } else {
    queuedMessages.push({ channel, payload })
    if (queuedMessages.length > 300) queuedMessages.shift()
  }
}

function focusWindow(): void {
  windows?.focusApp()
}

function registerIpc(): void {
  const wm = (): WindowManager => {
    if (!windows) throw new Error('窗口尚未初始化')
    return windows
  }

  // ---- window ----
  ipcMain.on(IPC.WIN_MINIMIZE, () => windows?.minimize())
  ipcMain.on(IPC.WIN_CLOSE, () => windows?.close())
  ipcMain.handle(IPC.WIN_TOGGLE_MAXIMIZE, () => wm().toggleMaximize())
  ipcMain.handle(IPC.WIN_SET_FULLSCREEN, (_e, force?: boolean) => wm().setFullscreen(force))
  ipcMain.handle(IPC.WIN_SET_ALWAYS_ON_TOP, (_e, on: boolean) => wm().setAlwaysOnTop(!!on))
  ipcMain.handle(IPC.WIN_SET_MINI, (_e, on: boolean) => wm().setMini(!!on))
  ipcMain.on(IPC.WIN_DRAG_START, () => windows?.dragStart())
  ipcMain.on(IPC.WIN_DRAG_END, () => windows?.dragEnd())
  ipcMain.on(IPC.WIN_RESIZE_START, (_e, dir: ResizeDirection) => windows?.resizeStart(dir))
  ipcMain.on(IPC.WIN_RESIZE_END, () => windows?.resizeEnd())
  ipcMain.handle(IPC.WIN_GET_STATE, () => wm().getState())

  // ---- dialogs ----
  ipcMain.handle(IPC.DIALOG_OPEN_FILES, async () => {
    return wm().withNativeDialog(async (parent) => {
      const res = await dialog.showOpenDialog(parent!, {
        title: '打开文件',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: '视频文件', extensions: [...VIDEO_EXTENSIONS] },
          { name: '所有文件', extensions: ['*'] }
        ]
      })
      return res.canceled ? [] : res.filePaths
    })
  })
  ipcMain.handle(IPC.DIALOG_OPEN_FOLDER, async () => {
    return wm().withNativeDialog(async (parent) => {
      const res = await dialog.showOpenDialog(parent!, {
        title: '打开文件夹',
        properties: ['openDirectory']
      })
      return res.canceled || !res.filePaths.length ? null : res.filePaths[0]
    })
  })
  ipcMain.handle(IPC.DIALOG_OPEN_SUBTITLE, async () => {
    return wm().withNativeDialog(async (parent) => {
      const res = await dialog.showOpenDialog(parent!, {
        title: '添加本地字幕',
        properties: ['openFile'],
        filters: [
          { name: '字幕文件', extensions: ['srt', 'ass', 'ssa', 'vtt', 'sub', 'idx', 'sup'] },
          { name: '所有文件', extensions: ['*'] }
        ]
      })
      return res.canceled || !res.filePaths.length ? null : res.filePaths[0]
    })
  })
  ipcMain.handle(IPC.DIALOG_PICK_DIRECTORY, async () => {
    return wm().withNativeDialog(async (parent) => {
      const res = await dialog.showOpenDialog(parent!, {
        title: '选择目录',
        properties: ['openDirectory', 'createDirectory']
      })
      return res.canceled || !res.filePaths.length ? null : res.filePaths[0]
    })
  })

  // ---- media ----
  ipcMain.handle(IPC.MEDIA_SCAN_SIBLINGS, async (_e, filePath: string) => {
    const abs = path.resolve(String(filePath))
    if (!store?.settings.autoAddSimilar) {
      const item = makePlaylistItem(abs)
      return item ? { items: [item], currentIndex: 0 } : { items: [], currentIndex: 0 }
    }
    return scanSiblings(abs)
  })
  ipcMain.handle(IPC.MEDIA_SCAN_FOLDER, async (_e, folder: string) => scanFolder(path.resolve(String(folder))))
  ipcMain.handle(IPC.MEDIA_TO_ITEM, async (_e, filePath: string) => makePlaylistItem(path.resolve(String(filePath))))

  // ---- subtitles ----
  ipcMain.handle(IPC.SUB_LOCALS, (_e, videoPath: string) => subtitleService!.findLocalSubtitles(String(videoPath), store!.settings))
  ipcMain.handle(IPC.SUB_LOAD_LOCAL, (_e, filePath: string) => subtitleService!.loadLocalFile(String(filePath)))

  // ---- store ----
  ipcMain.handle(IPC.STORE_GET_STATE, () => store!.getState())
  ipcMain.handle(IPC.STORE_SET_SETTINGS, async (_e, patch: Partial<Settings>) => {
    const before = store!.settings
    const updated = store!.updateSettings(patch ?? {})
    if (updated.hwdec !== before.hwdec && mpv?.isConnected) {
      mpv.setProperty('hwdec', updated.hwdec ? 'auto-safe' : 'no').catch(() => undefined)
    }
    if (updated.alwaysOnTop !== before.alwaysOnTop) {
      await windows?.setAlwaysOnTop(updated.alwaysOnTop)
    }
    return updated
  })
  ipcMain.handle(IPC.STORE_SAVE_SESSION, (_e, session) => {
    store!.saveSession(session)
  })
  ipcMain.handle(IPC.STORE_SET_PROGRESS, (_e, entry) => {
    if (entry && typeof entry.path === 'string') store!.setProgress(entry)
  })
  ipcMain.handle(IPC.STORE_CLEAR_PROGRESS, (_e, p: string) => {
    if (typeof p === 'string') store!.clearProgress(p)
  })
  ipcMain.handle(IPC.STORE_CLEAR_ALL_PROGRESS, () => {
    store!.clearAllProgress()
  })

  // ---- mpv ----
  const ensureMpv = async (): Promise<MpvController> => {
    if (!mpv) throw new Error('播放内核尚未初始化')
    if (mpvStartupError && !mpv.isConnected) throw new Error(mpvStartupError)
    await mpv.waitConnected()
    return mpv
  }
  ipcMain.handle(IPC.MPV_COMMAND, async (_e, cmd: unknown[]) => {
    const controller = await ensureMpv()
    return controller.command(Array.isArray(cmd) ? cmd : [])
  })
  ipcMain.handle(IPC.MPV_SET_PROPERTY, async (_e, name: string, value: unknown) => {
    const controller = await ensureMpv()
    return controller.setProperty(String(name), value)
  })
  ipcMain.handle(IPC.MPV_GET_PROPERTY, async (_e, name: string) => {
    const controller = await ensureMpv()
    return controller.getProperty(String(name))
  })

  // ---- app ----
  ipcMain.handle(IPC.APP_INFO, async (): Promise<AppInfo> => {
    const pictures = app.getPath('pictures')
    return {
      version: app.getVersion(),
      mpvPath,
      mpvVersion,
      platform: process.platform,
      defaultScreenshotDir: path.join(pictures, '小白影音'),
      defaultSubtitleDir: path.join(app.getPath('userData'), 'subtitle-cache')
    }
  })
  ipcMain.on(IPC.APP_RENDERER_READY, () => {
    if (rendererReady) return
    rendererReady = true
    windows?.emitState()
    flushPendingFiles()
    for (const msg of queuedMessages.splice(0)) windows?.send(msg.channel, msg.payload)
  })

  // ---- screenshot ----
  ipcMain.handle(IPC.SHOT_CAPTURE, async (_e, videoPath: string, withSub: boolean) => {
    if (!mpv?.isConnected) throw new Error('播放内核尚未就绪')
    const pictures = app.getPath('pictures')
    const dir = store?.settings.screenshotDir || path.join(pictures, '小白影音')
    await fs.promises.mkdir(dir, { recursive: true })
    const rawBase = path.basename(String(videoPath || 'video'), path.extname(String(videoPath || 'video'))) || 'video'
    const safeBase = rawBase.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 60)
    const now = new Date()
    const p2 = (n: number): string => String(n).padStart(2, '0')
    const stamp = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`
    const out = path.join(dir, `${safeBase}_${stamp}.png`)
    await mpv.command(['screenshot-to-file', out, withSub ? 'subtitles' : 'video'])
    const deadline = Date.now() + 2000
    while (Date.now() < deadline) {
      if (fs.existsSync(out)) break
      await new Promise((r) => setTimeout(r, 50))
    }
    if (!fs.existsSync(out)) throw new Error('截图失败：未生成截图文件')
    return { path: out }
  })

  // ---- shell ----
  ipcMain.on(IPC.SHELL_SHOW_ITEM, (_e, p: string) => {
    if (typeof p === 'string' && p) shell.showItemInFolder(path.resolve(p))
  })
  ipcMain.handle(IPC.SHELL_OPEN_PATH, async (_e, p: string) => {
    if (typeof p !== 'string' || !p) return 'invalid path'
    return shell.openPath(path.resolve(p))
  })
  ipcMain.on(IPC.SHELL_OPEN_EXTERNAL, (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) void shell.openExternal(url)
  })
}

async function onReady(): Promise<void> {
  Menu.setApplicationMenu(null)
  const picturesDir = app.getPath('pictures')
  store = new AppStore(app.getPath('userData'), picturesDir)
  subtitleService = new SubtitleService(app.getPath('userData'))

  const mpvBin = resolveMpvBinary()
  mpvPath = mpvBin.path
  mpvVersion = await getMpvVersion(mpvBin.path)

  registerIpc()

  windows = new WindowManager({
    preloadPath: path.join(__dirname, '../preload/index.js'),
    rendererUrl: process.env['ELECTRON_RENDERER_URL'],
    rendererHtml: path.join(__dirname, '../renderer/index.html')
  })
  await windows.create()
  windows.reveal()

  mpv = new MpvController()
  mpv.onEvent = (ev: MpvEvent) => sendOrQueue(IPC.MPV_EVENT, ev)
  mpv.onTick = (tick: MpvTick) => sendOrQueue(IPC.MPV_TICK, tick)

  // macOS：优先用原生插件（进程内 libmpv + render API）在应用窗口内播放。
  // mpv 官方 macOS 二进制忽略 --wid（上游 PR mpv#19011 未合并），子进程模式
  // 会弹出独立 mpv 窗口；内嵌失败时仍回退到该模式（旧行为），不至于无法播放。
  let embeddedStarted = false
  if (process.platform === 'darwin') {
    const mainWin = windows.mainWindow
    if (mainWin && !mainWin.isDestroyed()) {
      const sync = (): void => mpv?.syncVideoSurface()
      mainWin.on('resize', sync)
      mainWin.on('resized', sync)
      mainWin.on('enter-full-screen', sync)
      mainWin.on('leave-full-screen', sync)
      mainWin.on('minimize', () => mpv?.setVideoSurfaceVisible(false))
      mainWin.on('restore', () => {
        mpv?.setVideoSurfaceVisible(true)
        mpv?.syncVideoSurface()
      })
    }
    const viewHandle = windows.getNativeViewHandle()
    if (viewHandle != null) {
      try {
        await mpv.startEmbedded({
          viewHandle,
          hwdec: store.settings.hwdec,
          logFile: path.join(app.getPath('userData'), 'mpv.log')
        })
        embeddedStarted = true
        // 内嵌模式实际使用随包 libmpv，其版本可能与子进程二进制不同。
        const ver = await mpv.getProperty('mpv-version')
        if (typeof ver === 'string' && ver) mpvVersion = ver
      } catch (err) {
        console.warn('[mpv] 内嵌播放启动失败，回退到独立 mpv 窗口：', (err as Error).message)
      }
    }
  }
  if (!embeddedStarted) {
    try {
      await mpv.start({
        mpvPath,
        wid: windows.getWid(),
        hwdec: store.settings.hwdec,
        logFile: path.join(app.getPath('userData'), 'mpv.log')
      })
    } catch (err) {
      mpvStartupError = `无法启动播放内核 mpv（${mpvPath}）：${(err as Error).message}`
      const ev: MpvEvent = { type: 'process-error', message: mpvStartupError }
      sendOrQueue(IPC.MPV_EVENT, ev)
    }
  }
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  // Register macOS open-file before ready.
  app.on('open-file', (event, filePath) => {
    event.preventDefault()
    if (rendererReady) deliverFiles([filePath])
    else pendingExternalFiles.push(filePath)
  })

  pendingExternalFiles.push(...extractFilePathsFromArgv(process.argv, process.cwd()))

  app.on('second-instance', (_event, argv, workingDirectory) => {
    const files = extractFilePathsFromArgv(argv, workingDirectory)
    if (files.length) deliverFiles(files)
    focusWindow()
  })

  app.whenReady().then(onReady).catch((err) => {
    console.error('[main] failed to start:', err)
    dialog.showErrorBox('启动失败', String(err?.stack || err))
    app.quit()
  })

  app.on('window-all-closed', () => app.quit())

  app.on('before-quit', () => {
    mpv?.killNow()
    store?.flush()
  })
}
