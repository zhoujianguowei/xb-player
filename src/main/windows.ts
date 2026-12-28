import { BrowserWindow, screen, type Rectangle } from 'electron'
import { IPC } from '../shared/ipc'
import type { ResizeDirection, WindowState } from '../shared/types'

const MIN_W = 900
const MIN_H = 560
const MINI_W = 480
const MINI_H = 270
const MINI_MIN_W = 360
const MINI_MIN_H = 200

export interface WindowManagerOptions {
  preloadPath: string
  rendererUrl?: string
  rendererHtml: string
}

export class WindowManager {
  mainWindow: BrowserWindow | null = null
  overlay: BrowserWindow | null = null

  private maximized = false
  private mini = false
  private alwaysOnTopFlag = false
  private normalBounds: Rectangle | null = null
  private miniPrevBounds: Rectangle | null = null
  private dragTimer: NodeJS.Timeout | null = null
  private resizeTimer: NodeJS.Timeout | null = null
  private delayedTimers: NodeJS.Timeout[] = []
  private dialogDepth = 0

  constructor(private readonly opts: WindowManagerOptions) {}

  async create(): Promise<void> {
    const isLinux = process.platform === 'linux'
    const main = new BrowserWindow({
      width: 1280,
      height: 760,
      minWidth: MIN_W,
      minHeight: MIN_H,
      frame: false,
      show: false,
      title: '小白影音',
      backgroundColor: '#000000',
      // On Linux a transparent frameless window avoids GTK client-side frame extents,
      // which would otherwise make mpv's child window larger than the content area.
      transparent: isLinux,
      hasShadow: !isLinux,
      webPreferences: {
        sandbox: false,
        contextIsolation: true,
        backgroundThrottling: false
      }
    })
    this.mainWindow = main
    await main.loadURL(
      'data:text/html,<html><head><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}</style></head><body></body></html>'
    )

    const overlay = new BrowserWindow({
      // On Linux an owned (transient) window is always constrained to the work area by the WM,
      // so it cannot cover the top panel in fullscreen. Use an independent window on Linux and
      // keep it stacked above the video window manually (see updateOverlayStacking).
      ...(isLinux ? {} : { parent: main }),
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      // Must be true on Linux: the overlay itself is put into fullscreen together with the video
      // window so that the WM lets it cover the top panel (Electron ignores setFullScreen otherwise).
      fullscreenable: isLinux,
      skipTaskbar: true,
      focusable: true,
      show: false,
      backgroundColor: '#00000000',
      width: 1280,
      height: 760,
      webPreferences: {
        preload: this.opts.preloadPath,
        sandbox: false,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        spellcheck: false
      }
    })
    this.overlay = overlay
    overlay.setBounds(main.getBounds())
    overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    main.on('move', () => this.syncOverlay())
    main.on('moved', () => this.syncOverlay())
    main.on('resize', () => this.syncOverlay())
    main.on('resized', () => this.syncOverlay())
    main.on('enter-full-screen', () => {
      if (isLinux) this.setOverlayFullscreen(true)
      for (const d of [40, 180, 420, 800]) this.scheduleSync(d)
      for (const d of [40, 350, 800]) this.scheduleEmit(d)
    })
    main.on('leave-full-screen', () => {
      if (isLinux) this.setOverlayFullscreen(false)
      for (const d of [40, 180, 420, 800]) this.scheduleSync(d)
      for (const d of [40, 350, 800]) this.scheduleEmit(d)
    })
    main.on('minimize', () => {
      this.stopDrag()
      this.stopResize()
      if (isLinux) {
        overlay.setAlwaysOnTop(false)
        overlay.hide()
      } else {
        overlay.hide()
      }
    })
    main.on('restore', () => {
      this.syncOverlay()
      overlay.show()
      main.focus()
      overlay.focus()
      if (isLinux) {
        overlay.moveTop()
        this.scheduleFocusCheck(250)
      }
      this.emitState()
    })
    if (isLinux) {
      // On Linux the overlay is a separate top-level window. Track real focus changes so that
      // when the player is not focused (and not pinned/mini) the overlay is taken off screen
      // instead of floating above the newly activated application.
      const markFocused = (): void => {
        this.updateOverlayStacking()
      }
      const markBlurred = (): void => {
        // Focus may just be moving between the main and overlay windows.
        setTimeout(() => {
          const m = this.mainWindow
          const o = this.overlay
          if ((!m || m.isDestroyed()) && (!o || o.isDestroyed())) return
          if (!this.isAnyWindowFocused()) this.updateOverlayStacking()
        }, 60)
      }
      main.on('focus', markFocused)
      main.on('blur', markBlurred)
      overlay.on('focus', markFocused)
      overlay.on('blur', markBlurred)
    }
    // If the window manager activates the main (video) window (e.g. via the taskbar/dock or
    // Alt+Tab), keep keyboard focus on the overlay UI and bring it back if it was hidden.
    main.on('focus', () => {
      const ov = this.overlay
      if (!ov || ov.isDestroyed() || ov.isFocused()) return
      setTimeout(() => {
        const cur = this.overlay
        const m = this.mainWindow
        if (!cur || cur.isDestroyed() || cur.isFocused()) return
        if (!m || m.isDestroyed() || m.isMinimized() || !m.isFocused()) return
        if (isLinux) {
          cur.show()
          this.syncOverlay()
          cur.moveTop()
        }
        cur.focus()
      }, 0)
    })
    overlay.on('closed', () => {
      // Closing the overlay by itself (e.g. Alt+F4 while it has focus) must close the player too.
      const m = this.mainWindow
      if (m && !m.isDestroyed()) m.close()
    })
    main.on('closed', () => {
      this.stopDrag()
      this.stopResize()
      this.delayedTimers.forEach(clearTimeout)
      this.delayedTimers = []
      if (this.overlay && !this.overlay.isDestroyed()) this.overlay.destroy()
      this.overlay = null
      this.mainWindow = null
    })

    if (this.opts.rendererUrl) {
      await overlay.loadURL(this.opts.rendererUrl)
    } else {
      await overlay.loadFile(this.opts.rendererHtml)
    }
  }

  /** Show the main (video) window and the overlay UI window. */
  reveal(): void {
    const main = this.mainWindow
    const overlay = this.overlay
    if (!main || !overlay) return
    this.syncOverlay()
    main.show()
    overlay.show()
    if (process.platform === 'linux') {
      overlay.moveTop()
      this.scheduleFocusCheck(250)
    }
    main.focus()
    overlay.focus()
    this.emitState()
  }

  /** Bring the player (video + UI) back to the front, e.g. when a second instance is launched. */
  focusApp(): void {
    const main = this.mainWindow
    const overlay = this.overlay
    if (!main || main.isDestroyed()) return
    if (main.isMinimized()) main.restore()
    main.show()
    main.moveTop()
    main.focus()
    if (overlay && !overlay.isDestroyed()) {
      if (!overlay.isVisible()) overlay.show()
      this.syncOverlay()
      if (process.platform === 'linux') overlay.moveTop()
      overlay.focus()
    }
    if (process.platform === 'linux') this.scheduleFocusCheck(250)
  }

  private isAnyWindowFocused(): boolean {
    const m = this.mainWindow
    const o = this.overlay
    return (!!m && !m.isDestroyed() && m.isFocused()) || (!!o && !o.isDestroyed() && o.isFocused())
  }

  private scheduleFocusCheck(delay: number): void {
    const t = setTimeout(() => {
      this.delayedTimers = this.delayedTimers.filter((x) => x !== t)
      if (!this.isAnyWindowFocused()) this.updateOverlayStacking()
    }, delay)
    this.delayedTimers.push(t)
  }

  /**
   * On Linux the overlay is an independent top-level window:
   *  - while the player is focused, or pinned (always-on-top / mini mode), it sits directly above
   *    the video window so the UI is visible and clickable;
   *  - when the player loses focus and is not pinned, the overlay is removed from screen (and its
   *    ABOVE hint cleared) so it does not float on top of the application the user switched to.
   *    The video window is a normal window and behaves like any other background window.
   *  - when the player regains focus (taskbar/dock, Alt+Tab, or clicking the video window), the
   *    video window is raised first and the overlay is shown again above it, so the video is
   *    never left hidden behind another window while the controls stay on top.
   */
  private updateOverlayStacking(): void {
    if (process.platform !== 'linux') return
    const overlay = this.overlay
    if (!overlay || overlay.isDestroyed()) return
    const main = this.mainWindow
    const pinned = this.alwaysOnTopFlag || this.mini
    const focused = this.isAnyWindowFocused()
    const visible = pinned || focused
    try {
      if (!visible) {
        overlay.setAlwaysOnTop(false)
        // 原生对话框打开期间 overlay 是其父窗口（WM_TRANSIENT_FOR）：隐藏父窗口会让
        // xdg-desktop-portal 对话框被取消关闭，因此保持 overlay 显示（对话框在更上层）。
        if (this.dialogDepth > 0) return
        if (overlay.isVisible()) overlay.hide()
        return
      }
      if (main && !main.isDestroyed() && !main.isMinimized()) {
        // Raise the video window under the overlay (the app may be returning from the background).
        main.moveTop()
      }
      overlay.setAlwaysOnTop(true)
      if (!overlay.isVisible()) {
        this.syncOverlay()
        overlay.show()
      }
      overlay.moveTop()
    } catch {
      // ignore
    }
  }

  private scheduleSync(delay: number): void {
    const t = setTimeout(() => {
      this.delayedTimers = this.delayedTimers.filter((x) => x !== t)
      this.syncOverlay()
    }, delay)
    this.delayedTimers.push(t)
  }

  private scheduleEmit(delay: number): void {
    const t = setTimeout(() => {
      this.delayedTimers = this.delayedTimers.filter((x) => x !== t)
      this.emitState()
    }, delay)
    this.delayedTimers.push(t)
  }

  syncOverlay(): void {
    const main = this.mainWindow
    const overlay = this.overlay
    if (!main || !overlay || main.isDestroyed() || overlay.isDestroyed()) return
    if (main.isMinimized()) return
    if (main.isFullScreen()) {
      // On Linux, Electron's fullscreen window bounds can include a small WM offset while the
      // real X11 window covers the full display; use the display bounds to keep the overlay aligned.
      // On macOS fullscreen the usable area starts below the notch/menu-bar strip (screen.availTop),
      // so align the overlay with the actual fullscreen window bounds instead of display.bounds;
      // otherwise the top strip of the overlay (top bar) is clipped by the system safe area.
      if (process.platform === 'linux') {
        const display = screen.getDisplayMatching(main.getBounds())
        overlay.setBounds(display.bounds)
      } else {
        overlay.setBounds(main.getBounds())
      }
      return
    }
    overlay.setBounds(main.getBounds())
  }

  /**
   * Electron's X11 backend also puts sibling top-level windows into the fullscreen state when the
   * main window enters fullscreen; mirroring the state explicitly on the overlay makes sure it is
   * cleared again when leaving fullscreen (otherwise the overlay keeps a stale fullscreen hint).
   */
  private setOverlayFullscreen(on: boolean): void {
    const overlay = this.overlay
    if (!overlay || overlay.isDestroyed()) return
    if (overlay.isFullScreen() === on) return
    try {
      overlay.setFullScreen(on)
    } catch {
      // ignore
    }
  }

  /**
   * 以正确的父窗口打开原生对话框并在结束后恢复叠放状态。
   *
   * Linux 下 overlay 是独立的置顶顶层窗口（_NET_WM_STATE_ABOVE + FOCUSED）：
   * 原生文件对话框（GTK / xdg-desktop-portal）若挂在 mainWindow 上，窗口叠放顺序
   * 会是 mainWindow → dialog → overlay，对话框被 overlay 遮挡并截获点击（“添加”无响应）。
   * 因此 Linux 下改用 overlay 作父窗口（WM_TRANSIENT_FOR=overlay），并在对话框期间
   * 临时取消 overlay 置顶，让模态对话框排在 overlay 之上；关闭后恢复显示与叠放。
   * macOS/Windows 的 overlay 本身是 mainWindow 的子窗口，保持挂在 mainWindow 上。
   */
  async withNativeDialog<T>(fn: (parent: BrowserWindow | null) => Promise<T>): Promise<T> {
    const isLinux = process.platform === 'linux'
    const overlay = this.overlay
    const main = this.mainWindow
    const useOverlay = isLinux && overlay != null && !overlay.isDestroyed()
    const parent = useOverlay
      ? overlay
      : main != null && !main.isDestroyed()
        ? main
        : null
    if (useOverlay) {
      this.dialogDepth++
      try {
        overlay.setAlwaysOnTop(false)
      } catch {
        // ignore
      }
    }
    try {
      return await fn(parent)
    } finally {
      if (useOverlay) {
        this.dialogDepth = Math.max(0, this.dialogDepth - 1)
        if (this.dialogDepth === 0) {
          try {
            overlay.show()
            this.syncOverlay()
            overlay.moveTop()
            overlay.focus()
          } catch {
            // ignore
          }
          this.updateOverlayStacking()
          this.scheduleFocusCheck(250)
        }
      }
    }
  }

  getWid(): string | null {
    const main = this.mainWindow
    if (!main) return null
    const buf = main.getNativeWindowHandle()
    if (!buf || buf.length === 0) return null
    if (process.platform === 'linux') {
      return buf.length >= 4 ? String(buf.readUInt32LE(0)) : null
    }
    if (buf.length >= 8) return buf.readBigUInt64LE(0).toString()
    return String(buf.readUInt32LE(0))
  }

  /**
   * macOS 内嵌播放用：主窗口的 NSView 指针（Electron 36+ 在 macOS 上
   * getNativeWindowHandle() 返回 NSView*）。非 macOS 或窗口未就绪返回 null。
   */
  getNativeViewHandle(): bigint | null {
    if (process.platform !== 'darwin') return null
    const main = this.mainWindow
    if (!main || main.isDestroyed()) return null
    try {
      const buf = main.getNativeWindowHandle()
      if (!buf || buf.length < 8) return null
      return buf.readBigUInt64LE(0)
    } catch {
      return null
    }
  }

  getState(): WindowState {
    const main = this.mainWindow
    return {
      maximized: this.maximized,
      fullscreen: main ? main.isFullScreen() : false,
      mini: this.mini,
      alwaysOnTop: this.mini ? true : this.alwaysOnTopFlag
    }
  }

  emitState(): void {
    const overlay = this.overlay
    if (!overlay || overlay.isDestroyed()) return
    overlay.webContents.send(IPC.WIN_STATE, this.getState())
  }

  send(channel: string, ...args: unknown[]): void {
    const overlay = this.overlay
    if (!overlay || overlay.isDestroyed()) return
    overlay.webContents.send(channel, ...args)
  }

  minimize(): void {
    this.mainWindow?.minimize()
  }

  close(): void {
    this.mainWindow?.close()
  }

  async toggleMaximize(): Promise<WindowState> {
    const main = this.mainWindow
    if (!main) return this.getState()
    if (main.isFullScreen()) return this.getState()
    if (this.mini) await this.setMini(false)
    if (!this.maximized) {
      this.normalBounds = main.getBounds()
      const display = screen.getDisplayMatching(this.normalBounds)
      this.maximized = true
      main.setBounds(display.workArea)
    } else {
      this.maximized = false
      if (this.normalBounds) main.setBounds(this.normalBounds)
    }
    this.syncOverlay()
    this.emitState()
    return this.getState()
  }

  async setFullscreen(force?: boolean): Promise<WindowState> {
    const main = this.mainWindow
    if (!main) return this.getState()
    const target = force ?? !main.isFullScreen()
    if (target === main.isFullScreen()) return this.getState()
    if (target && this.mini) await this.setMini(false)
    main.setFullScreen(target)
    if (process.platform === 'linux') this.setOverlayFullscreen(target)
    for (const d of [60, 250, 500, 900]) this.scheduleSync(d)
    for (const d of [60, 350, 900]) this.scheduleEmit(d)
    return this.getState()
  }

  async setAlwaysOnTop(on: boolean): Promise<WindowState> {
    this.alwaysOnTopFlag = on
    const main = this.mainWindow
    if (main && !this.mini) main.setAlwaysOnTop(on)
    this.updateOverlayStacking()
    this.emitState()
    return this.getState()
  }

  async setMini(on: boolean): Promise<WindowState> {
    const main = this.mainWindow
    if (!main) return this.getState()
    if (on === this.mini) return this.getState()
    if (on) {
      if (main.isFullScreen()) {
        main.setFullScreen(false)
        if (process.platform === 'linux') this.setOverlayFullscreen(false)
        await new Promise((r) => setTimeout(r, 380))
      }
      this.stopDrag()
      this.stopResize()
      const wasMaximized = this.maximized
      this.maximized = false
      const prev = wasMaximized && this.normalBounds ? { ...this.normalBounds } : main.getBounds()
      const display = screen.getDisplayMatching(prev)
      const wa = display.workArea
      prev.x = Math.min(Math.max(prev.x, wa.x), wa.x + Math.max(0, wa.width - prev.width))
      prev.y = Math.min(Math.max(prev.y, wa.y), wa.y + Math.max(0, wa.height - prev.height))
      this.miniPrevBounds = prev
      this.mini = true
      main.setMinimumSize(MINI_MIN_W, MINI_MIN_H)
      const x = Math.min(Math.max(prev.x + prev.width - MINI_W, wa.x), wa.x + Math.max(0, wa.width - MINI_W))
      const y = Math.min(Math.max(prev.y + prev.height - MINI_H, wa.y), wa.y + Math.max(0, wa.height - MINI_H))
      // Clamp inside work area
      const cx = Math.min(Math.max(x, wa.x), wa.x + Math.max(0, wa.width - MINI_W))
      const cy = Math.min(Math.max(y, wa.y), wa.y + Math.max(0, wa.height - MINI_H))
      main.setBounds({ x: cx, y: cy, width: MINI_W, height: MINI_H })
      main.setAlwaysOnTop(true)
    } else {
      this.mini = false
      main.setMinimumSize(MIN_W, MIN_H)
      if (this.miniPrevBounds) main.setBounds(this.miniPrevBounds)
      main.setAlwaysOnTop(this.alwaysOnTopFlag)
    }
    this.syncOverlay()
    main.focus()
    this.overlay?.show()
    this.overlay?.focus()
    if (process.platform === 'linux') {
      this.updateOverlayStacking()
      this.scheduleFocusCheck(250)
    }
    this.emitState()
    return this.getState()
  }

  dragStart(): void {
    const main = this.mainWindow
    if (!main) return
    if (main.isFullScreen()) return
    this.stopDrag()
    this.stopResize()

    if (this.maximized) {
      const cursor = screen.getCursorScreenPoint()
      const current = main.getBounds()
      const target = this.normalBounds ?? { x: 0, y: 0, width: 1280, height: 760 }
      const ratio = current.width > 0 ? (cursor.x - current.x) / current.width : 0.5
      const wa = screen.getDisplayNearestPoint(cursor).workArea
      const x = Math.round(cursor.x - ratio * target.width)
      const y = Math.max(wa.y, cursor.y - 24)
      this.maximized = false
      main.setBounds({ x, y, width: target.width, height: target.height })
      this.syncOverlay()
      this.emitState()
    }

    const startCursor = screen.getCursorScreenPoint()
    const startBounds = main.getBounds()
    this.dragTimer = setInterval(() => {
      if (!this.mainWindow) return
      const cur = screen.getCursorScreenPoint()
      const x = startBounds.x + (cur.x - startCursor.x)
      const y = startBounds.y + (cur.y - startCursor.y)
      this.mainWindow.setBounds({ x, y, width: startBounds.width, height: startBounds.height })
      this.syncOverlay()
    }, 16)
  }

  dragEnd(): void {
    this.stopDrag()
  }

  private stopDrag(): void {
    if (this.dragTimer) {
      clearInterval(this.dragTimer)
      this.dragTimer = null
    }
  }

  resizeStart(dir: ResizeDirection): void {
    const main = this.mainWindow
    if (!main) return
    if (main.isFullScreen() || this.maximized || this.mini) return
    this.stopDrag()
    this.stopResize()
    const startCursor = screen.getCursorScreenPoint()
    const start = main.getBounds()
    this.resizeTimer = setInterval(() => {
      if (!this.mainWindow) return
      const cur = screen.getCursorScreenPoint()
      const dx = cur.x - startCursor.x
      const dy = cur.y - startCursor.y
      let { x, y, width, height } = start
      if (dir.includes('e')) width = Math.max(MIN_W, start.width + dx)
      if (dir.includes('s')) height = Math.max(MIN_H, start.height + dy)
      if (dir.includes('w')) {
        width = Math.max(MIN_W, start.width - dx)
        x = start.x + (start.width - width)
      }
      if (dir.includes('n')) {
        height = Math.max(MIN_H, start.height - dy)
        y = start.y + (start.height - height)
      }
      this.mainWindow.setBounds({ x, y, width, height })
      this.syncOverlay()
    }, 16)
  }

  resizeEnd(): void {
    this.stopResize()
  }

  private stopResize(): void {
    if (this.resizeTimer) {
      clearInterval(this.resizeTimer)
      this.resizeTimer = null
    }
  }
}
