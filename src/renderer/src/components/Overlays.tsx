import type { JSX } from 'react'
import {
  AudioLines,
  Camera,
  Captions,
  FastForward,
  Gauge,
  Maximize,
  Minimize2,
  Pause,
  Pin,
  Play,
  Repeat,
  Rewind,
  SkipBack,
  SkipForward,
  Square,
  Upload,
  Volume1,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { useAppStore } from '../store'

export function Hints(): JSX.Element {
  const subHint = useAppStore((s) => s.ui.subHint)
  const shotHint = useAppStore((s) => s.ui.shotHint)
  return (
    <div className="hints">
      {subHint && (
        <div className="hint-line">
          <button
            className="hint-text yellow"
            onClick={() => {
              useAppStore.getState().openModal('subtitle')
            }}
          >
            {subHint}
          </button>
          <button className="hint-close" title="关闭提示" onClick={() => useAppStore.getState().dismissSubHint()}>
            <X size={13} />
          </button>
        </div>
      )}
      {shotHint && (
        <div className="hint-line">
          <button
            className="hint-text yellow"
            onClick={() => {
              window.api.shell.showItemInFolder(shotHint.path)
            }}
          >
            {shotHint.text}
          </button>
          <button className="hint-close" title="关闭提示" onClick={() => useAppStore.getState().dismissShotHint()}>
            <X size={13} />
          </button>
        </div>
      )}
    </div>
  )
}

function OsdIcon({ name }: { name: string }): JSX.Element {
  const size = 46
  switch (name) {
    case 'play':
      return <Play size={size} fill="currentColor" />
    case 'pause':
      return <Pause size={size} fill="currentColor" />
    case 'stop':
      return <Square size={size - 8} fill="currentColor" />
    case 'forward':
      return <FastForward size={size} fill="currentColor" />
    case 'rewind':
      return <Rewind size={size} fill="currentColor" />
    case 'volume-up':
      return <Volume2 size={size} />
    case 'volume-down':
      return <Volume1 size={size} />
    case 'volume-mute':
      return <VolumeX size={size} />
    case 'speed':
      return <Gauge size={size} />
    case 'fullscreen':
      return <Maximize size={size} />
    case 'fullscreen-exit':
      return <Minimize2 size={size} />
    case 'next':
      return <SkipForward size={size} />
    case 'prev':
      return <SkipBack size={size} />
    case 'screenshot':
      return <Camera size={size} />
    case 'subtitle':
      return <Captions size={size} />
    case 'audio':
      return <AudioLines size={size} />
    case 'pin':
      return <Pin size={size} />
    case 'playmode':
      return <Repeat size={size} />
    default:
      return <Play size={size} />
  }
}

export function OsdCenter(): JSX.Element | null {
  const osd = useAppStore((s) => s.ui.osd)
  if (!osd) return null
  return (
    <div className="osd-center" key={osd.id}>
      <div className="osd-box">
        <OsdIcon name={osd.icon} />
        {osd.text && <div className="osd-text">{osd.text}</div>}
      </div>
    </div>
  )
}

export function Toasts(): JSX.Element {
  const toasts = useAppStore((s) => s.ui.toasts)
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span className="toast-text">{t.text}</span>
          <button className="toast-close" onClick={() => useAppStore.getState().dismissToast(t.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}

export function DropOverlay(): JSX.Element | null {
  const dragging = useAppStore((s) => s.ui.dragging)
  if (!dragging) return null
  return (
    <div className="drop-overlay" data-ui>
      <div className="drop-box">
        <Upload size={42} />
        <div className="drop-title">释放鼠标以播放</div>
        <div className="drop-sub">支持视频文件、文件夹与字幕文件</div>
      </div>
    </div>
  )
}

/** Minimal always-on-top chrome used in mini mode. */
export function MiniOverlay(): JSX.Element {
  const pause = useAppStore((s) => s.pause)
  const ended = useAppStore((s) => s.ended)
  const loaded = useAppStore((s) => s.loaded)
  const timePos = useAppStore((s) => s.timePos)
  const duration = useAppStore((s) => s.duration)
  const playlist = useAppStore((s) => s.playlist)
  const currentIndex = useAppStore((s) => s.currentIndex)
  const item = playlist[currentIndex]
  const playing = loaded && !pause && !ended
  return (
    <div className="mini-overlay" data-ui>
      <div className="mini-top">
        <span className="mini-title ellipsis">{item ? item.title : '小白影音'}</span>
        <div className="mini-actions">
          <button className="icon-btn" title="退出迷你模式" onClick={() => useAppStore.getState().toggleMini()}>
            <Maximize size={15} />
          </button>
        </div>
      </div>
      <div className="mini-bottom">
        <button className="ctrl-btn" title="上一集" onClick={() => useAppStore.getState().playPrev()}>
          <SkipBack size={17} />
        </button>
        <button className="ctrl-btn primary" title="播放/暂停 (空格)" onClick={() => useAppStore.getState().togglePlay()}>
          {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </button>
        <button className="ctrl-btn" title="下一集" onClick={() => useAppStore.getState().playNext(true)}>
          <SkipForward size={17} />
        </button>
        <div className="mini-progress">
          <div className="mini-bar">
            <i style={{ width: `${duration > 0 ? Math.min(100, (timePos / duration) * 100) : 0}%` }} />
          </div>
        </div>
        <span className="mini-time">{duration > 0 ? `${Math.floor(timePos / 60)}:${String(Math.floor(timePos % 60)).padStart(2, '0')}` : ''}</span>
      </div>
    </div>
  )
}
