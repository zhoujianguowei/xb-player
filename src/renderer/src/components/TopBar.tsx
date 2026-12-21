import type { JSX } from 'react'
import { FolderOpen, Minus, Copy, X, Settings, Pin, PictureInPicture2 } from 'lucide-react'
import { useAppStore } from '../store'

export function TopBar({ hidden }: { hidden: boolean }): JSX.Element {
  const title = useAppStore((s) => {
    const idx = s.playlist.findIndex((i) => i.path === s.currentPath)
    const item = idx >= 0 ? s.playlist[idx] : null
    return item ? item.title : s.currentPath ? '' : '小白影音'
  })
  const windowState = useAppStore((s) => s.windowState)
  const settings = useAppStore((s) => s.settings)
  const hasVideo = useAppStore((s) => !!s.currentPath)

  const onMouseDown = (e: React.MouseEvent): void => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('button,[data-no-drag]')) return
    window.api.window.dragStart()
    const onUp = (): void => {
      window.api.window.dragEnd()
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', onUp)
    }
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', onUp)
  }

  const onDoubleClick = (e: React.MouseEvent): void => {
    const target = e.target as HTMLElement
    if (target.closest('button,[data-no-drag]')) return
    if (windowState.fullscreen) return
    void window.api.window.toggleMaximize().then((ws) => useAppStore.getState().handleWindowState(ws))
  }

  return (
    <header
      className={`topbar ${hidden ? 'chrome-hidden' : ''}`}
      data-ui
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
    >
      <div className="brand">
        <div className="brand-logo">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2Z" fill="#fff" stroke="none" />
          </svg>
        </div>
        <span className="brand-name">小白影音</span>
      </div>

      <div className="topbar-title" title={title}>
        {hasVideo && title ? title : ''}
      </div>

      <div className="topbar-actions" data-no-drag>
        <button className="icon-btn" title="打开文件 (Ctrl+O)" tabIndex={-1} onClick={() => void useAppStore.getState().openFilesDialog()}>
          <FolderOpen size={17} />
        </button>
        <button
          className={`icon-btn ${settings.alwaysOnTop ? 'active' : ''}`}
          title="窗口置顶 (F11)"
          tabIndex={-1}
          onClick={() => useAppStore.getState().toggleAlwaysOnTop()}
        >
          <Pin size={16} />
        </button>
        <button className="icon-btn" title="迷你模式" tabIndex={-1} onClick={() => useAppStore.getState().toggleMini()}>
          <PictureInPicture2 size={17} />
        </button>
        <button className="icon-btn" title="设置中心 (F2)" tabIndex={-1} onClick={() => useAppStore.getState().openModal('settings')}>
          <Settings size={17} />
        </button>
        <span className="topbar-divider" />
        <button className="icon-btn" title="最小化" tabIndex={-1} onClick={() => window.api.window.minimize()}>
          <Minus size={17} />
        </button>
        <button
          className="icon-btn"
          title={windowState.maximized ? '还原' : '最大化'}
          tabIndex={-1}
          onClick={() => useAppStore.getState().toggleMaximize()}
        >
          <Copy size={15} />
        </button>
        <button className="icon-btn danger" title="关闭" tabIndex={-1} onClick={() => window.api.window.close()}>
          <X size={18} />
        </button>
      </div>
    </header>
  )
}
