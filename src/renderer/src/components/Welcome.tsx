import type { JSX } from 'react'
import { AlertCircle, Clock, FileVideo, FolderOpen, Folder, Play } from 'lucide-react'
import { getHistoryEntries, useAppStore } from '../store'
import { formatTime, basenameNoExt, formatSize } from '../utils'

export function Welcome(): JSX.Element {
  const progress = useAppStore((s) => s.progress)
  const info = useAppStore((s) => s.info)
  const mpvError = useAppStore((s) => s.mpvError)
  const history = getHistoryEntries(progress).slice(0, 12)

  return (
    <div className="welcome" data-ui>
      <div className="welcome-bg-glow" />
      <div className="welcome-main">
        <div className="welcome-hero">
          <div className="welcome-logo">
            <svg viewBox="0 0 24 24" width="40" height="40">
              <path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2Z" fill="#fff" />
            </svg>
          </div>
          <h1>小白影音</h1>
          <p className="welcome-tagline">专业播放 · 百种格式流畅播 · 自动连播 · 本地字幕自动匹配</p>
          <div className="welcome-actions">
            <button className="primary-btn" onClick={() => void useAppStore.getState().openFilesDialog()}>
              <FolderOpen size={18} />
              打开文件
            </button>
            <button className="secondary-btn" onClick={() => void useAppStore.getState().openFolderDialog()}>
              <Folder size={18} />
              打开文件夹
            </button>
          </div>
          <p className="welcome-drop-hint">将视频、文件夹或字幕文件拖放到窗口中即可播放 / 加载</p>
        </div>

        {mpvError && (
          <div className="welcome-error">
            <AlertCircle size={18} />
            <div>
              <strong>播放内核初始化失败</strong>
              <p>{mpvError}</p>
              <p className="welcome-error-hint">请确认已安装 mpv（Linux: apt install mpv；macOS: brew install mpv；Windows 请将 mpv.exe 放到资源目录或 PATH 中）。</p>
            </div>
          </div>
        )}

        {history.length > 0 && (
          <div className="welcome-history">
            <div className="welcome-history-head">
              <Clock size={15} />
              <span>最近播放</span>
            </div>
            <div className="welcome-history-list">
              {history.map((h) => {
                const pct = h.duration > 0 ? Math.min(100, Math.round((h.position / h.duration) * 100)) : 0
                return (
                  <button
                    key={h.path}
                    className="history-item"
                    title={h.path}
                    onClick={() => void useAppStore.getState().openPaths([h.path], 'open')}
                  >
                    <FileVideo size={17} />
                    <div className="history-info">
                      <div className="history-title ellipsis">{basenameNoExt(h.path)}</div>
                      <div className="history-meta">
                        <span className="history-bar">
                          <i style={{ width: `${pct}%` }} />
                        </span>
                        <span>
                          {formatTime(h.position)} / {formatTime(h.duration || 0)}
                        </span>
                        {h.size > 0 && <span>{formatSize(h.size)}</span>}
                      </div>
                    </div>
                    <Play size={15} className="history-play" />
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
      <div className="welcome-footer">
        <span>小白影音 v{info?.version ?? '0.1.0'}</span>
        {info?.mpvVersion && <span>mpv {info.mpvVersion}</span>}
        <span>支持 MP4 · MKV · AVI · MOV · WMV · FLV · RMVB · TS · WebM 等格式</span>
      </div>
    </div>
  )
}
