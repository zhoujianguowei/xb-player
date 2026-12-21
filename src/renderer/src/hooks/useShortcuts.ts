import { useEffect } from 'react'
import { useAppStore } from '../store'

/**
 * Xunlei Video compatible keyboard shortcuts.
 *
 *  Space                 播放 / 暂停
 *  → / ←                 快进 / 快退（暂停且开启「暂停时逐帧」时为逐帧步进/步退）
 *  Ctrl+→ / Ctrl+←       快进 / 快退 30 秒
 *  ↑ / ↓                 音量加 / 减
 *  M / Ctrl+M            静音切换
 *  Ctrl+↑ / Ctrl+↓       加速 / 减速播放
 *  Ctrl+1 / 2 / 3        常用倍速预设
 *  Enter / Ctrl+Enter    全屏 / 退出全屏
 *  Esc                   退出全屏 / 关闭弹层
 *  PageUp / PageDown     上一集 / 下一集
 *  F8                    截图
 *  F2                    系统设置
 *  F11                   窗口置顶
 *  Ctrl+O                打开文件
 *  Ctrl+S                停止
 */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      const isEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || !!target?.isContentEditable
      const s = useAppStore.getState()
      const key = e.key
      const mod = e.ctrlKey || e.metaKey

      if (key === 'Escape') {
        if (s.ui.contextMenu) {
          e.preventDefault()
          s.closeContextMenu()
          return
        }
        if (s.ui.menu) {
          e.preventDefault()
          s.setMenu(null)
          return
        }
        if (s.ui.modal) {
          e.preventDefault()
          s.closeModal()
          return
        }
        if (isEditable) {
          target?.blur()
          return
        }
        if (s.windowState.fullscreen) {
          e.preventDefault()
          s.exitFullscreen()
        }
        return
      }

      if (isEditable || s.ui.modal) return

      const handled = (fn: () => void): void => {
        e.preventDefault()
        e.stopPropagation()
        fn()
      }

      switch (key) {
        case ' ':
        case 'Spacebar':
          handled(() => s.togglePlay())
          return
        case 'Enter':
          if (!e.shiftKey && !e.altKey) handled(() => s.toggleFullscreen())
          return
        case 'ArrowRight':
          handled(() => {
            if (mod) s.seekBy(s.settings.seekLongStep)
            else if (s.pause && s.settings.frameStepWhenPaused && s.loaded) s.frameStep(true)
            else s.seekBy(s.settings.seekStep)
          })
          return
        case 'ArrowLeft':
          handled(() => {
            if (mod) s.seekBy(-s.settings.seekLongStep)
            else if (s.pause && s.settings.frameStepWhenPaused && s.loaded) s.frameStep(false)
            else s.seekBy(-s.settings.seekStep)
          })
          return
        case 'ArrowUp':
          handled(() => (mod ? s.changeSpeed(0.1) : s.changeVolume(s.settings.volumeStep)))
          return
        case 'ArrowDown':
          handled(() => (mod ? s.changeSpeed(-0.1) : s.changeVolume(-s.settings.volumeStep)))
          return
        case 'PageUp':
          handled(() => s.playPrev())
          return
        case 'PageDown':
          handled(() => s.playNext(true))
          return
        case 'm':
        case 'M':
          handled(() => s.toggleMute())
          return
        case 'F8':
          handled(() => void s.takeScreenshot())
          return
        case 'F2':
          handled(() => (s.ui.modal === 'settings' ? s.closeModal() : s.openModal('settings')))
          return
        case 'F11':
          handled(() => s.toggleAlwaysOnTop())
          return
        default:
          break
      }

      if (mod && !e.shiftKey && !e.altKey) {
        const lower = key.toLowerCase()
        if (lower === 'o') {
          handled(() => void s.openFilesDialog())
          return
        }
        if (lower === 's') {
          handled(() => s.stop())
          return
        }
        if (key === '1' || key === '2' || key === '3') {
          const preset = s.settings.speedPresets[Number(key) - 1]
          if (typeof preset === 'number') handled(() => s.setSpeed(preset))
          return
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
