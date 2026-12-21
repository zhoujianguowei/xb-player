import type { JSX } from 'react'
import { Check, ListVideo, Plus, Repeat, Repeat1, Trash2, X, Volume2 } from 'lucide-react'
import type { PlayMode } from '@shared/types'
import { useAppStore } from '../store'
import { formatTime } from '../utils'

function ModeIcon({ mode }: { mode: PlayMode }): JSX.Element {
  if (mode === 'loop') return <Repeat size={15} />
  if (mode === 'single') return <Repeat1 size={15} />
  return <ListVideo size={15} />
}

export function PlaylistPanel({ hidden }: { hidden: boolean }): JSX.Element {
  const playlist = useAppStore((s) => s.playlist)
  const currentPath = useAppStore((s) => s.currentPath)
  const currentIndex = useAppStore((s) => s.currentIndex)
  const playMode = useAppStore((s) => s.settings.playMode)
  const menu = useAppStore((s) => s.ui.menu)

  const modeLabel = playMode === 'order' ? '顺序播放' : playMode === 'loop' ? '列表循环' : '单个循环'

  return (
    <aside className={`playlist-panel ${hidden ? 'chrome-hidden' : ''}`} data-ui>
      <div className="playlist-header">
        <div className="playlist-title">
          <ListVideo size={17} />
          <span>播放列表</span>
          {playlist.length > 0 && (
            <span className="playlist-count">
              {Math.min(currentIndex + 1, playlist.length)} / {playlist.length}
            </span>
          )}
        </div>
        <button className="icon-btn small" title="收起播放列表" tabIndex={-1} onClick={() => useAppStore.getState().togglePlaylist()}>
          <X size={16} />
        </button>
      </div>

      {playlist.length === 0 ? (
        <div className="playlist-empty">
          <ListVideo size={34} strokeWidth={1.2} />
          <p>播放列表为空</p>
          <span>打开视频后会自动添加同目录的剧集</span>
        </div>
      ) : (
        <div className="playlist-body" onScroll={() => useAppStore.getState().closeContextMenu()}>
          {playlist.map((item, index) => {
            const active = item.path === currentPath || (currentPath == null && index === currentIndex)
            const badge = item.episode != null ? (item.episode < 100 ? String(item.episode).padStart(2, '0') : String(item.episode)) : String(index + 1).padStart(2, '0')
            return (
              <div
                key={item.path}
                className={`playlist-item ${active ? 'active' : ''}`}
                title={`${item.name}\n${item.path}`}
                onClick={() => void useAppStore.getState().playItemAt(index, { resume: true })}
              >
                <div className="pl-badge">{active ? <Volume2 size={14} /> : badge}</div>
                <div className="pl-info">
                  <div className="pl-title ellipsis">{item.title}</div>
                  <div className="pl-sub ellipsis">{item.name}</div>
                </div>
                <div className="pl-right">
                  {item.duration ? (
                    <span className="pl-duration">{formatTime(item.duration)}</span>
                  ) : (
                    <span className="pl-duration muted">--:--</span>
                  )}
                  <button
                    className="pl-remove"
                    title="从列表移除"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation()
                      useAppStore.getState().removeFromPlaylist(index)
                    }}
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="playlist-footer">
        <div className="pop-anchor">
          <button
            className={`pl-footer-btn ${menu === 'playmode' ? 'active' : ''}`}
            title="播放模式"
            tabIndex={-1}
            onClick={() => useAppStore.getState().setMenu('playmode')}
          >
            <ModeIcon mode={playMode} />
            <span>{modeLabel}</span>
          </button>
          {menu === 'playmode' && <PlaylistModeMenu />}
        </div>
        <div className="pl-footer-spacer" />
        <button className="pl-footer-btn" title="添加文件到播放列表" tabIndex={-1} onClick={() => void useAppStore.getState().addFilesDialog()}>
          <Plus size={15} />
          <span>添加</span>
        </button>
        <button
          className="pl-footer-btn danger"
          title="清空播放列表"
          tabIndex={-1}
          disabled={playlist.length === 0}
          onClick={() => useAppStore.getState().clearPlaylist()}
        >
          <Trash2 size={15} />
          <span>清空</span>
        </button>
      </div>
    </aside>
  )
}

function PlaylistModeMenu(): JSX.Element {
  const playMode = useAppStore((s) => s.settings.playMode)
  const setPlayMode = useAppStore((s) => s.setPlayMode)
  const opts: Array<{ mode: PlayMode; label: string }> = [
    { mode: 'order', label: '顺序播放' },
    { mode: 'loop', label: '列表循环' },
    { mode: 'single', label: '单个循环' }
  ]
  return (
    <div className="popover playlist-mode-pop">
      <div className="popover-title">播放模式</div>
      {opts.map((o) => (
        <button key={o.mode} className={`pop-item ${playMode === o.mode ? 'checked' : ''}`} onClick={() => setPlayMode(o.mode)}>
          <span className="grow">{o.label}</span>
          {playMode === o.mode && <Check size={15} />}
        </button>
      ))}
    </div>
  )
}
