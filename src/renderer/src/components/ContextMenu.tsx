import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import {
  Camera,
  Captions,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  FilePlus2,
  FolderOpen,
  Info,
  ListVideo,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  Square,
  Volume2
} from 'lucide-react'
import type { PlayMode } from '@shared/types'
import { getCurrentItem, useAppStore } from '../store'
import { audioTrackLabel, subtitleTrackLabel } from '../utils'

function MenuItem({
  icon,
  label,
  hint,
  onClick,
  checked,
  disabled
}: {
  icon?: ReactNode
  label: string
  hint?: string
  onClick?: () => void
  checked?: boolean
  disabled?: boolean
}): JSX.Element {
  return (
    <button className={`ctx-item ${checked ? 'checked' : ''}`} disabled={disabled} onClick={onClick}>
      <span className="ctx-icon">{checked ? <Check size={15} /> : icon}</span>
      <span className="ctx-label ellipsis">{label}</span>
      {hint && <span className="ctx-hint">{hint}</span>}
    </button>
  )
}

function SubMenu({ icon, label, children }: { icon?: ReactNode; label: string; children: ReactNode }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [flipUp, setFlipUp] = useState(false)
  const [flipLeft, setFlipLeft] = useState(false)
  const [maxH, setMaxH] = useState<number | undefined>(undefined)
  return (
    <div
      className="ctx-subwrap"
      onMouseEnter={(e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const vw = window.innerWidth
        const vh = window.innerHeight
        const spaceBelow = vh - rect.top - 8
        const spaceAbove = rect.bottom - 8
        const up = spaceBelow < 420 && spaceAbove > spaceBelow
        setFlipUp(up)
        setMaxH(Math.max(140, Math.min(vh - 16, up ? spaceAbove : spaceBelow)))
        setFlipLeft(rect.right + 4 + 260 > vw && rect.left - 4 >= 220)
        setOpen(true)
      }}
      onMouseLeave={() => setOpen(false)}
    >
      <button className={`ctx-item has-sub ${open ? 'open' : ''}`}>
        <span className="ctx-icon">{icon}</span>
        <span className="ctx-label ellipsis">{label}</span>
        <ChevronRight size={14} className="ctx-arrow" />
      </button>
      {open && (
        <div
          className={`ctx-submenu ${flipUp ? 'flip-up' : ''} ${flipLeft ? 'flip-left' : ''}`}
          style={maxH != null ? { maxHeight: maxH } : undefined}
        >
          {children}
        </div>
      )}
    </div>
  )
}

function Divider(): JSX.Element {
  return <div className="ctx-divider" />
}

export function ContextMenu(): JSX.Element | null {
  const menu = useAppStore((s) => s.ui.contextMenu)
  const loaded = useAppStore((s) => s.loaded)
  const pause = useAppStore((s) => s.pause)
  const ended = useAppStore((s) => s.ended)
  const tracks = useAppStore((s) => s.tracks)
  const aid = useAppStore((s) => s.aid)
  const sid = useAppStore((s) => s.sid)
  const subVisibility = useAppStore((s) => s.subVisibility)
  const subDelay = useAppStore((s) => s.subDelay)
  const locals = useAppStore((s) => s.sub.locals)
  const playMode = useAppStore((s) => s.settings.playMode)
  const alwaysOnTop = useAppStore((s) => s.settings.alwaysOnTop)
  const item = useAppStore((s) => getCurrentItem(s))
  const playlistLen = useAppStore((s) => s.playlist.length)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)

  // Measure the real menu height and keep the whole menu inside the viewport.
  useLayoutEffect(() => {
    if (!menu) {
      setPos(null)
      return
    }
    const el = menuRef.current
    if (!el) return
    // Use layout size (offsetWidth/offsetHeight) rather than getBoundingClientRect(), because the
    // open animation applies a scale/translate transform that would skew the measurement.
    const w = el.offsetWidth
    const h = el.offsetHeight
    const nx = Math.max(8, Math.min(menu.x, window.innerWidth - w - 8))
    const ny = Math.max(8, Math.min(menu.y, window.innerHeight - h - 8))
    setPos((prev) => (prev && prev.x === nx && prev.y === ny ? prev : { x: nx, y: ny }))
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        useAppStore.getState().closeContextMenu()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [menu])

  if (!menu) return null
  const st = useAppStore.getState()
  const audioTracks = tracks.filter((t) => t.type === 'audio')
  const subTracks = tracks.filter((t) => t.type === 'sub')

  const vw = window.innerWidth
  const vh = window.innerHeight
  // Fallback estimate for the very first (pre-measurement) render.
  const x = pos ? pos.x : Math.max(8, Math.min(menu.x, vw - 300))
  const y = pos ? pos.y : Math.max(8, Math.min(menu.y, vh - 580))

  const modes: Array<{ mode: PlayMode; label: string; icon: JSX.Element }> = [
    { mode: 'order', label: '顺序播放', icon: <ListVideo size={15} /> },
    { mode: 'loop', label: '列表循环', icon: <Repeat size={15} /> },
    { mode: 'single', label: '单个循环', icon: <Repeat1 size={15} /> }
  ]

  return (
    <>
      <div
        className="ctx-backdrop"
        onMouseDown={() => st.closeContextMenu()}
        onContextMenu={(e) => {
          e.preventDefault()
          st.openContextMenu(e.clientX, e.clientY)
        }}
      />
      <div
        className="context-menu"
        ref={menuRef}
        style={{ left: x, top: y, visibility: pos ? 'visible' : 'hidden' }}
        data-ui
      >
        <MenuItem icon={<FolderOpen size={15} />} label="打开文件..." hint="Ctrl+O" onClick={() => { st.closeContextMenu(); void st.openFilesDialog() }} />
        <MenuItem label="打开文件夹..." onClick={() => { st.closeContextMenu(); void st.openFolderDialog() }} />
        <MenuItem icon={<Plus size={15} />} label="添加字幕文件..." onClick={() => { st.closeContextMenu(); void st.addSubtitleFileDialog() }} />
        <Divider />
        <MenuItem
          icon={loaded && !pause && !ended ? <Pause size={15} /> : <Play size={15} />}
          label={loaded && !pause && !ended ? '暂停' : '播放'}
          hint="空格"
          onClick={() => { st.closeContextMenu(); st.togglePlay() }}
        />
        <MenuItem icon={<Square size={14} />} label="停止" hint="Ctrl+S" disabled={!loaded} onClick={() => { st.closeContextMenu(); st.stop() }} />
        <MenuItem icon={<SkipBack size={15} />} label="上一集" hint="PageUp" disabled={playlistLen === 0} onClick={() => { st.closeContextMenu(); st.playPrev() }} />
        <MenuItem icon={<SkipForward size={15} />} label="下一集" hint="PageDown" disabled={playlistLen === 0} onClick={() => { st.closeContextMenu(); st.playNext(true) }} />
        <Divider />
        <SubMenu icon={<ListVideo size={15} />} label="播放模式">
          {modes.map((m) => (
            <MenuItem key={m.mode} icon={m.icon} label={m.label} checked={playMode === m.mode} onClick={() => st.setPlayMode(m.mode)} />
          ))}
        </SubMenu>
        <SubMenu icon={<Volume2 size={15} />} label="音轨">
          {audioTracks.length === 0 && <MenuItem label="无可用音轨" disabled />}
          {audioTracks.map((t, i) => (
            <MenuItem key={t.id} label={audioTrackLabel(t, i)} checked={aid === t.id} onClick={() => st.setAudioTrack(t.id)} />
          ))}
        </SubMenu>
        <SubMenu icon={<Captions size={15} />} label="字幕">
          <MenuItem
            icon={subVisibility ? <EyeOff size={15} /> : <Eye size={15} />}
            label={subVisibility ? '隐藏字幕' : '显示字幕'}
            disabled={!loaded}
            onClick={() => { st.closeContextMenu(); st.toggleSubtitleVisibility() }}
          />
          <Divider />
          <MenuItem label="关闭字幕" checked={sid == null} disabled={!loaded} onClick={() => { st.closeContextMenu(); st.setSubtitleTrack(null) }} />
          {subTracks.map((t, i) => (
            <MenuItem key={t.id} label={subtitleTrackLabel(t, i)} checked={sid === t.id} onClick={() => { st.closeContextMenu(); st.setSubtitleTrack(t.id) }} />
          ))}
          <Divider />
          {locals.slice(0, 6).map((f) => (
            <MenuItem key={f.path} icon={<Captions size={14} />} label={`加载 ${f.name}`} onClick={() => { st.closeContextMenu(); void st.loadLocalSubtitle(f, false) }} />
          ))}
          <MenuItem icon={<FilePlus2 size={15} />} label="添加本地字幕..." onClick={() => { st.closeContextMenu(); void st.addSubtitleFileDialog() }} />
          <MenuItem icon={<Search size={15} />} label="在线搜索字幕..." onClick={() => { st.closeContextMenu(); st.openModal('subtitle') }} />
          <Divider />
          <MenuItem label="字幕延迟 -0.5 秒" hint={`当前 ${subDelay > 0 ? '+' : ''}${subDelay}s`} disabled={!loaded} onClick={() => st.setSubDelay(-0.5)} />
          <MenuItem label="字幕延迟 +0.5 秒" disabled={!loaded} onClick={() => st.setSubDelay(0.5)} />
          <MenuItem label="重置字幕延迟" disabled={!loaded || subDelay === 0} onClick={() => st.resetSubDelay()} />
          <Divider />
          <MenuItem label="字幕样式设置..." onClick={() => { st.closeContextMenu(); st.openModal('settings', 'subtitle') }} />
        </SubMenu>
        <MenuItem icon={<Camera size={15} />} label="截图" hint="F8" disabled={!loaded} onClick={() => { st.closeContextMenu(); void st.takeScreenshot() }} />
        <MenuItem icon={<Info size={15} />} label="媒体信息" onClick={() => { st.closeContextMenu(); st.openModal('mediaInfo') }} />
        <Divider />
        <MenuItem label="窗口置顶" hint="F11" checked={alwaysOnTop} onClick={() => { st.closeContextMenu(); st.toggleAlwaysOnTop() }} />
        <MenuItem label="迷你模式" onClick={() => { st.closeContextMenu(); st.toggleMini() }} />
        <MenuItem icon={<Settings size={15} />} label="设置中心" hint="F2" onClick={() => { st.closeContextMenu(); st.openModal('settings') }} />
        {item && (
          <>
            <Divider />
            <div className="ctx-file ellipsis" title={item.path}>
              {item.name}
            </div>
          </>
        )}
      </div>
    </>
  )
}
