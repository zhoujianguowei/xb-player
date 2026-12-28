import { useEffect, useRef, useState, type JSX } from 'react'
import type { ResizeDirection } from '@shared/types'
import { useAppStore } from './store'
import { useShortcuts } from './hooks/useShortcuts'
import { TopBar } from './components/TopBar'
import { ControlBar } from './components/ControlBar'
import { PlaylistPanel } from './components/PlaylistPanel'
import { Welcome } from './components/Welcome'
import { Hints, OsdCenter, Toasts, DropOverlay, MiniOverlay } from './components/Overlays'
import { ContextMenu } from './components/ContextMenu'
import { SubtitlePanel } from './components/SubtitlePanel'
import { SettingsModal } from './components/SettingsModal'
import { MediaInfoModal } from './components/MediaInfoModal'

function useIdle(delayMs: number, active: boolean): boolean {
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    if (active) {
      setIdle(false)
      return
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    const arm = (): void => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => setIdle(true), delayMs)
    }
    const onActivity = (): void => {
      setIdle(false)
      arm()
    }
    arm()
    const events: Array<keyof WindowEventMap> = ['mousemove', 'mousedown', 'keydown', 'wheel']
    events.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }))
    return () => {
      if (timer) clearTimeout(timer)
      events.forEach((ev) => window.removeEventListener(ev, onActivity))
    }
  }, [delayMs, active])
  return idle && !active
}

const RESIZE_DIRS: ResizeDirection[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

function ResizeLayer(): JSX.Element {
  return (
    <div className="resize-layer">
      {RESIZE_DIRS.map((dir) => (
        <div
          key={dir}
          className={`resize-handle rh-${dir}`}
          onMouseDown={(e) => {
            if (e.button !== 0) return
            e.preventDefault()
            e.stopPropagation()
            window.api.window.resizeStart(dir)
            const onUp = (): void => {
              window.api.window.resizeEnd()
              window.removeEventListener('mouseup', onUp)
              window.removeEventListener('blur', onUp)
            }
            window.addEventListener('mouseup', onUp)
            window.addEventListener('blur', onUp)
          }}
        />
      ))}
    </div>
  )
}

function PlayerShell(): JSX.Element {
  useShortcuts()
  const ui = useAppStore((s) => s.ui)
  const windowState = useAppStore((s) => s.windowState)
  const playlist = useAppStore((s) => s.playlist)
  const currentPath = useAppStore((s) => s.currentPath)
  const loading = useAppStore((s) => s.loading)
  const pause = useAppStore((s) => s.pause)
  const loaded = useAppStore((s) => s.loaded)
  const ended = useAppStore((s) => s.ended)
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dragDepth = useRef(0)
  const lastWheelRef = useRef(0)

  const fullscreen = windowState.fullscreen
  const pausedChrome = !fullscreen && (pause || !loaded || ended)
  const active = !!(ui.modal || ui.menu || ui.contextMenu || ui.dragging || loading || pausedChrome)
  const idle = useIdle(2600, active)
  const mini = windowState.mini
  const showWelcome = playlist.length === 0 && !currentPath && !loading

  // Close control-bar / playlist popovers when clicking anywhere outside them.
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const st = useAppStore.getState()
      if (!st.ui.menu) return
      const target = e.target as HTMLElement | null
      if (!target?.closest('.pop-anchor')) st.setMenu(null)
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
  }, [])

  const handleClick = (e: React.MouseEvent): void => {
    const target = e.target as HTMLElement | null
    if (!target) return
    if (target.closest('[data-ui]') || target.closest('.resize-layer')) return
    const st = useAppStore.getState()
    if (st.ui.modal) return
    if (e.detail >= 2) {
      if (clickTimer.current) {
        clearTimeout(clickTimer.current)
        clickTimer.current = null
      }
      if (st.windowState.mini) st.toggleMini()
      else st.toggleFullscreen()
      return
    }
    if (clickTimer.current) clearTimeout(clickTimer.current)
    clickTimer.current = setTimeout(() => {
      clickTimer.current = null
      useAppStore.getState().togglePlay()
    }, 220)
  }

  const handleContextMenu = (e: React.MouseEvent): void => {
    const target = e.target as HTMLElement | null
    if (target && target.closest('input,textarea')) return
    e.preventDefault()
    const st = useAppStore.getState()
    if (st.ui.modal) return
    if (target?.closest('[data-ui]')) return
    st.openContextMenu(e.clientX, e.clientY)
  }

  const handleWheel = (e: React.WheelEvent): void => {
    const st = useAppStore.getState()
    if (st.ui.modal || st.ui.menu || st.ui.contextMenu || st.ui.dragging) return
    // UI 区域（播放列表侧栏、控制栏等）内的滚轮交给其自身处理（如列表滚动），不调整音量。
    const target = e.target as HTMLElement | null
    if (target?.closest('[data-ui]')) return
    if (e.deltaY === 0) return
    const now = performance.now()
    if (now - lastWheelRef.current < 50) return
    lastWheelRef.current = now
    const step = st.settings.volumeStep
    st.changeVolume(e.deltaY < 0 ? step : -step)
  }

  const handleDragEnter = (e: React.DragEvent): void => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    dragDepth.current += 1
    useAppStore.getState().setDragging(true)
  }
  const handleDragOver = (e: React.DragEvent): void => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const handleDragLeave = (e: React.DragEvent): void => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) useAppStore.getState().setDragging(false)
  }
  const handleDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    dragDepth.current = 0
    useAppStore.getState().setDragging(false)
    const files = Array.from(e.dataTransfer.files)
    const paths = files.map((f) => window.api.files.getPathForFile(f)).filter((p) => !!p)
    if (paths.length) void useAppStore.getState().openPaths(paths, 'drop')
  }

  return (
    <div
      className={`app ${fullscreen ? 'fullscreen' : ''} ${mini ? 'mini' : ''} ${idle ? 'idle' : ''} ${showWelcome ? 'is-welcome' : ''}`}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      onWheel={handleWheel}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <TopBar hidden={mini || (fullscreen && idle)} />

      {showWelcome ? (
        <Welcome />
      ) : (
        <>
          <PlaylistPanel hidden={mini || !ui.playlistOpen || (fullscreen && idle)} />
          <ControlBar hidden={mini || idle} />
          {mini && <MiniOverlay />}
        </>
      )}

      <Hints />
      <OsdCenter />
      <Toasts />

      {ui.contextMenu && <ContextMenu />}
      {ui.modal === 'settings' && <SettingsModal />}
      {ui.modal === 'subtitle' && <SubtitlePanel />}
      {ui.modal === 'mediaInfo' && <MediaInfoModal />}

      {!mini && !fullscreen && !windowState.maximized && !ui.modal && <ResizeLayer />}
      <DropOverlay />
    </div>
  )
}

export default function App(): JSX.Element {
  const booted = useAppStore((s) => s.booted)
  const boot = useAppStore((s) => s.boot)

  useEffect(() => {
    void boot()
  }, [boot])

  if (!booted) return <div className="boot-screen" />
  return <PlayerShell />
}
