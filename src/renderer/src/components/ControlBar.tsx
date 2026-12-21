import { useRef, useState, type CSSProperties, type JSX } from 'react'
import {
  AudioLines,
  Camera,
  Captions,
  Check,
  Eye,
  EyeOff,
  ListVideo,
  Maximize,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Volume1,
  Volume2,
  VolumeX,
  ArrowRightLeft
} from 'lucide-react'
import type { PlayMode, Settings } from '@shared/types'
import { useAppStore } from '../store'
import { audioTrackLabel, clamp, formatTime, subtitleTrackLabel } from '../utils'

const PLAY_MODE_LABEL: Record<PlayMode, string> = {
  order: '顺序播放',
  loop: '列表循环',
  single: '单个循环'
}

function PlayModeIcon({ mode, size = 18 }: { mode: PlayMode; size?: number }): JSX.Element {
  if (mode === 'loop') return <Repeat size={size} />
  if (mode === 'single') return <Repeat1 size={size} />
  return <ListVideo size={size} />
}

function ProgressBar(): JSX.Element {
  const loaded = useAppStore((s) => s.loaded)
  const ended = useAppStore((s) => s.ended)
  const timePos = useAppStore((s) => s.timePos)
  const duration = useAppStore((s) => s.duration)
  const barRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)
  const lastSeekRef = useRef(0)
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)
  const [dragRatio, setDragRatio] = useState<number | null>(null)

  const ratioFromEvent = (clientX: number): number => {
    const el = barRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return 0
    return clamp((clientX - rect.left) / rect.width, 0, 1)
  }

  const canSeek = loaded && !ended && duration > 0
  const playedRatio = dragRatio ?? (duration > 0 ? clamp(timePos / duration, 0, 1) : 0)
  const forceHours = duration >= 3600
  const tooltipRatio = dragRatio ?? hoverRatio

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || !canSeek) return
    e.currentTarget.setPointerCapture(e.pointerId)
    draggingRef.current = true
    const r = ratioFromEvent(e.clientX)
    setDragRatio(r)
    lastSeekRef.current = Date.now()
    useAppStore.getState().seekTo(r * duration)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const r = ratioFromEvent(e.clientX)
    setHoverRatio(r)
    if (!draggingRef.current || !canSeek) return
    setDragRatio(r)
    const now = Date.now()
    if (now - lastSeekRef.current > 100) {
      lastSeekRef.current = now
      useAppStore.getState().seekTo(r * duration)
    }
  }

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return
    draggingRef.current = false
    const r = ratioFromEvent(e.clientX)
    setDragRatio(null)
    if (canSeek) useAppStore.getState().seekTo(r * duration)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  return (
    <div
      className={`progress-wrap ${canSeek ? '' : 'disabled'} ${dragRatio != null ? 'dragging' : ''}`}
      ref={barRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onPointerLeave={() => setHoverRatio(null)}
    >
      {tooltipRatio != null && duration > 0 && (
        <div className="progress-tooltip" style={{ left: `${tooltipRatio * 100}%` }}>
          {formatTime(tooltipRatio * duration, forceHours)}
        </div>
      )}
      <div className="progress-track">
        <div className="progress-hover" style={{ width: `${(hoverRatio ?? 0) * 100}%` }} />
        <div className="progress-played" style={{ width: `${playedRatio * 100}%` }}>
          <span className="progress-thumb" />
        </div>
      </div>
    </div>
  )
}

function SpeedPopover({ settings }: { settings: Settings }): JSX.Element {
  const speed = useAppStore((s) => s.speed)
  const setSpeed = useAppStore((s) => s.setSpeed)
  const changeSpeed = useAppStore((s) => s.changeSpeed)
  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
  return (
    <div className="popover speed-popover">
      <div className="popover-title">播放速度</div>
      <div className="speed-fine">
        <button className="ghost-btn" title="减速 (Ctrl+↓)" onClick={() => changeSpeed(-0.1)}>
          <Minus size={14} /> 减速
        </button>
        <span className="speed-current">{speed}x</span>
        <button className="ghost-btn" title="加速 (Ctrl+↑)" onClick={() => changeSpeed(0.1)}>
          加速 <Plus size={14} />
        </button>
      </div>
      <div className="pop-sep" />
      <div className="pop-label">常用倍速</div>
      <div className="speed-list">
        {speeds.map((sp) => (
          <button key={sp} className={`speed-chip ${Math.abs(speed - sp) < 0.001 ? 'active' : ''}`} onClick={() => setSpeed(sp)}>
            {sp}x
          </button>
        ))}
      </div>
      <div className="pop-sep" />
      <div className="pop-label">倍速快捷键</div>
      {settings.speedPresets.map((sp, i) => (
        <button key={i} className={`pop-item ${Math.abs(speed - sp) < 0.001 ? 'checked' : ''}`} onClick={() => setSpeed(sp)}>
          <span className="keycap">Ctrl+{i + 1}</span>
          <span className="grow">{sp}x</span>
          {Math.abs(speed - sp) < 0.001 && <Check size={15} />}
        </button>
      ))}
    </div>
  )
}

function AudioPopover(): JSX.Element {
  const tracks = useAppStore((s) => s.tracks)
  const aid = useAppStore((s) => s.aid)
  const setAudioTrack = useAppStore((s) => s.setAudioTrack)
  const audioTracks = tracks.filter((t) => t.type === 'audio')
  return (
    <div className="popover">
      <div className="popover-title">音轨</div>
      {audioTracks.length === 0 && <div className="pop-empty">当前视频没有可选音轨</div>}
      {audioTracks.map((t, i) => (
        <button key={t.id} className={`pop-item ${aid === t.id ? 'checked' : ''}`} onClick={() => setAudioTrack(t.id)}>
          <span className="grow ellipsis">{audioTrackLabel(t, i)}</span>
          {aid === t.id && <Check size={15} />}
        </button>
      ))}
    </div>
  )
}

function SubtitlePopover(): JSX.Element {
  const tracks = useAppStore((s) => s.tracks)
  const sid = useAppStore((s) => s.sid)
  const subVisibility = useAppStore((s) => s.subVisibility)
  const subDelay = useAppStore((s) => s.subDelay)
  const locals = useAppStore((s) => s.sub.locals)
  const subTracks = tracks.filter((t) => t.type === 'sub')
  const closeMenu = (): void => useAppStore.getState().setMenu(null)

  return (
    <div className="popover sub-popover">
      <div className="popover-title">字幕</div>
      <button
        className="pop-item"
        onClick={() => {
          useAppStore.getState().toggleSubtitleVisibility()
        }}
      >
        {subVisibility ? <EyeOff size={15} /> : <Eye size={15} />}
        <span className="grow">{subVisibility ? '隐藏字幕' : '显示字幕'}</span>
      </button>
      <div className="pop-sep" />
      <div className="pop-label">字幕轨道</div>
      <div className="pop-scroll">
        <button
          className={`pop-item ${sid == null ? 'checked' : ''}`}
          onClick={() => {
            useAppStore.getState().setSubtitleTrack(null)
          }}
        >
          <span className="grow">关闭字幕</span>
          {sid == null && <Check size={15} />}
        </button>
        {subTracks.map((t, i) => (
          <button
            key={t.id}
            className={`pop-item ${sid === t.id ? 'checked' : ''}`}
            onClick={() => {
              useAppStore.getState().setSubtitleTrack(t.id)
            }}
          >
            <span className="grow ellipsis">{subtitleTrackLabel(t, i)}</span>
            {sid === t.id && <Check size={15} />}
          </button>
        ))}
        {subTracks.length === 0 && <div className="pop-empty">无内嵌/外挂字幕</div>}
      </div>
      <div className="pop-sep" />
      <div className="pop-label">本地同名/同目录字幕</div>
      {locals.length === 0 && <div className="pop-empty">未发现本地字幕文件</div>}
      {locals.slice(0, 4).map((f) => (
        <button
          key={f.path}
          className="pop-item"
          title={f.name}
          onClick={() => {
            closeMenu()
            void useAppStore.getState().loadLocalSubtitle(f, false)
          }}
        >
          <span className="lang-badge">{f.label}</span>
          <span className="grow ellipsis">{f.name}</span>
        </button>
      ))}
      <button
        className="pop-item accent"
        onClick={() => {
          closeMenu()
          void useAppStore.getState().addSubtitleFileDialog()
        }}
      >
        <Plus size={15} />
        <span className="grow">添加本地字幕...</span>
      </button>
      <button
        className="pop-item accent"
        onClick={() => {
          closeMenu()
          useAppStore.getState().openModal('subtitle')
        }}
      >
        <Search size={15} />
        <span className="grow">在线搜索字幕...</span>
      </button>
      <div className="pop-sep" />
      <div className="pop-row">
        <span className="pop-row-label">字幕延迟</span>
        <button className="ghost-btn small" onClick={() => useAppStore.getState().setSubDelay(-0.5)}>
          -0.5s
        </button>
        <span className="delay-val">{subDelay > 0 ? `+${subDelay}` : subDelay}s</span>
        <button className="ghost-btn small" onClick={() => useAppStore.getState().setSubDelay(0.5)}>
          +0.5s
        </button>
        <button className="ghost-btn small" onClick={() => useAppStore.getState().resetSubDelay()}>
          重置
        </button>
      </div>
      <button
        className="pop-item"
        onClick={() => {
          closeMenu()
          useAppStore.getState().openModal('settings', 'subtitle')
        }}
      >
        <SlidersHorizontal size={15} />
        <span className="grow">字幕样式设置...</span>
      </button>
    </div>
  )
}

function PlayModePopover(): JSX.Element {
  const playMode = useAppStore((s) => s.settings.playMode)
  const setPlayMode = useAppStore((s) => s.setPlayMode)
  const options: Array<{ mode: PlayMode; desc: string }> = [
    { mode: 'order', desc: '播放完当前视频后播放下一集，播完最后一集停止' },
    { mode: 'loop', desc: '播放列表播完后从头循环播放' },
    { mode: 'single', desc: '始终重复播放当前视频' }
  ]
  return (
    <div className="popover">
      <div className="popover-title">播放模式</div>
      {options.map((o) => (
        <button key={o.mode} className={`pop-item tall ${playMode === o.mode ? 'checked' : ''}`} onClick={() => setPlayMode(o.mode)}>
          <PlayModeIcon mode={o.mode} size={16} />
          <span className="grow">
            <span className="pop-item-title">{PLAY_MODE_LABEL[o.mode]}</span>
            <span className="pop-item-desc">{o.desc}</span>
          </span>
          {playMode === o.mode && <Check size={15} />}
        </button>
      ))}
    </div>
  )
}

export function ControlBar({ hidden }: { hidden: boolean }): JSX.Element {
  const loaded = useAppStore((s) => s.loaded)
  const pause = useAppStore((s) => s.pause)
  const ended = useAppStore((s) => s.ended)
  const timePos = useAppStore((s) => s.timePos)
  const duration = useAppStore((s) => s.duration)
  const volume = useAppStore((s) => s.volume)
  const mute = useAppStore((s) => s.mute)
  const speed = useAppStore((s) => s.speed)
  const sid = useAppStore((s) => s.sid)
  const subVisibility = useAppStore((s) => s.subVisibility)
  const settings = useAppStore((s) => s.settings)
  const menu = useAppStore((s) => s.ui.menu)
  const playlistOpen = useAppStore((s) => s.ui.playlistOpen)
  const playlist = useAppStore((s) => s.playlist)
  const currentPath = useAppStore((s) => s.currentPath)
  const fullscreen = useAppStore((s) => s.windowState.fullscreen)
  const panelOpen = useAppStore((s) => s.ui.playlistOpen && !s.windowState.mini)

  const setMenu = useAppStore((s) => s.setMenu)
  const forceHours = duration >= 3600
  const playing = loaded && !pause && !ended

  const volStyle = { '--vol': `${mute ? 0 : volume}%` } as CSSProperties

  return (
    <div className={`controlbar ${hidden ? 'chrome-hidden' : ''}`} data-ui style={{ right: panelOpen ? 340 : 0 }}>
      <ProgressBar />
      <div className="control-row">
        <div className="ctrl-group left">
          <button
            className="ctrl-btn primary"
            title="播放/暂停 (空格)"
            tabIndex={-1}
            disabled={!currentPath && playlist.length === 0}
            onClick={() => useAppStore.getState().togglePlay()}
          >
            {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
          </button>
          <button className="ctrl-btn" title="停止 (Ctrl+S)" tabIndex={-1} disabled={!loaded} onClick={() => useAppStore.getState().stop()}>
            <Square size={15} fill="currentColor" />
          </button>
          <button className="ctrl-btn" title="上一集 (PageUp)" tabIndex={-1} onClick={() => useAppStore.getState().playPrev()}>
            <SkipBack size={18} />
          </button>
          <button className="ctrl-btn" title="下一集 (PageDown)" tabIndex={-1} onClick={() => useAppStore.getState().playNext(true)}>
            <SkipForward size={18} />
          </button>
          <div className="time-display" title="当前时间 / 总时长">
            <span>{formatTime(ended ? duration : timePos, forceHours)}</span>
            <span className="time-sep">/</span>
            <span className="time-total">{formatTime(duration, forceHours)}</span>
          </div>
          {Math.abs(speed - 1) > 0.001 && <span className="speed-badge">{speed}x</span>}
        </div>

        <div className="ctrl-group right">
          <div className="pop-anchor">
            <button
              className={`ctrl-btn text-btn ${menu === 'speed' ? 'active' : ''}`}
              title="播放速度 (Ctrl+↑/↓)"
              tabIndex={-1}
              onClick={() => setMenu('speed')}
            >
              {speed}x
            </button>
            {menu === 'speed' && <SpeedPopover settings={settings} />}
          </div>
          <div className="pop-anchor">
            <button
              className={`ctrl-btn ${menu === 'audio' ? 'active' : ''}`}
              title="音轨切换"
              tabIndex={-1}
              onClick={() => setMenu('audio')}
            >
              <AudioLines size={18} />
            </button>
            {menu === 'audio' && <AudioPopover />}
          </div>
          <div className="pop-anchor">
            <button
              className={`ctrl-btn ${sid != null && subVisibility ? 'on' : ''} ${menu === 'subtitle' ? 'active' : ''}`}
              title="字幕"
              tabIndex={-1}
              onClick={() => setMenu('subtitle')}
            >
              <Captions size={19} />
            </button>
            {menu === 'subtitle' && <SubtitlePopover />}
          </div>
          <div className="pop-anchor">
            <button
              className={`ctrl-btn ${menu === 'playmode' ? 'active' : ''}`}
              title={`播放模式：${PLAY_MODE_LABEL[settings.playMode]}`}
              tabIndex={-1}
              onClick={() => setMenu('playmode')}
            >
              <PlayModeIcon mode={settings.playMode} />
            </button>
            {menu === 'playmode' && <PlayModePopover />}
          </div>
          <div className="volume-group">
            <button
              className="ctrl-btn"
              title={mute ? '取消静音 (M)' : '静音 (M)'}
              tabIndex={-1}
              onClick={() => useAppStore.getState().toggleMute()}
            >
              {mute || volume === 0 ? <VolumeX size={18} /> : volume < 50 ? <Volume1 size={18} /> : <Volume2 size={18} />}
            </button>
            <input
              className="volume-slider"
              type="range"
              min={0}
              max={100}
              step={1}
              value={mute ? 0 : volume}
              style={volStyle}
              tabIndex={-1}
              title={`音量 ${mute ? 0 : volume}%`}
              onChange={(e) => useAppStore.getState().setVolume(Number(e.target.value))}
            />
          </div>
          <button className="ctrl-btn" title="截图 (F8)" tabIndex={-1} onClick={() => void useAppStore.getState().takeScreenshot()}>
            <Camera size={18} />
          </button>
          <button
            className={`ctrl-btn ${playlistOpen ? 'on' : ''}`}
            title="播放列表"
            tabIndex={-1}
            onClick={() => useAppStore.getState().togglePlaylist()}
          >
            <ListVideo size={19} />
          </button>
          <button
            className="ctrl-btn"
            title={fullscreen ? '退出全屏 (Esc)' : '全屏 (Enter)'}
            tabIndex={-1}
            onClick={() => useAppStore.getState().toggleFullscreen()}
          >
            {fullscreen ? <Minimize2 size={19} /> : <Maximize size={19} />}
          </button>
        </div>
      </div>
    </div>
  )
}

export { PLAY_MODE_LABEL }
