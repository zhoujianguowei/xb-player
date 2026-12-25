import { useState, type JSX } from 'react'
import { Captions, Check, Eye, EyeOff, FileText, Plus, X } from 'lucide-react'
import { getCurrentItem, useAppStore } from '../store'

const LANG_OPTIONS: Array<{ code: string; label: string }> = [
  { code: 'zh-cn', label: '简体中文' },
  { code: 'zh-tw', label: '繁体中文' },
  { code: 'en', label: '英文' }
]

function langBadgeClass(code: string): string {
  if (code === 'zh-cn') return 'lang-zh-cn'
  if (code === 'zh-tw') return 'lang-zh-tw'
  if (code === 'en') return 'lang-en'
  return 'lang-other'
}

export function SubtitlePanel(): JSX.Element {
  const item = useAppStore((s) => getCurrentItem(s))
  const sub = useAppStore((s) => s.sub)
  const settings = useAppStore((s) => s.settings)
  const tracks = useAppStore((s) => s.tracks)
  const sid = useAppStore((s) => s.sid)
  const subVisibility = useAppStore((s) => s.subVisibility)
  const subDelay = useAppStore((s) => s.subDelay)
  const loaded = useAppStore((s) => s.loaded)
  const [loadingPath, setLoadingPath] = useState<string | null>(null)

  const subTracks = tracks.filter((t) => t.type === 'sub')

  const toggleLanguage = (code: string): void => {
    const cur = settings.subtitleLanguages
    const next = cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code]
    if (!next.length) {
      useAppStore.getState().pushToast('info', '至少保留一种字幕语言')
      return
    }
    const ordered = LANG_OPTIONS.map((l) => l.code).filter((c) => next.includes(c))
    void useAppStore.getState().updateSettings({ subtitleLanguages: ordered })
  }

  const loadLocal = async (filePath: string): Promise<void> => {
    const f = useAppStore.getState().sub.locals.find((x) => x.path === filePath)
    if (!f || loadingPath) return
    setLoadingPath(filePath)
    try {
      await useAppStore.getState().loadLocalSubtitle(f, false)
    } finally {
      setLoadingPath(null)
    }
  }

  if (!item) {
    return (
      <div className="modal-backdrop" data-ui onMouseDown={(e) => e.target === e.currentTarget && useAppStore.getState().closeModal()}>
        <div className="modal subtitle-modal">
          <div className="modal-header">
            <div className="modal-title">
              <Captions size={18} />
              <span>字幕</span>
            </div>
            <button className="icon-btn" onClick={() => useAppStore.getState().closeModal()}>
              <X size={18} />
            </button>
          </div>
          <div className="sub-empty-state">请先打开一个视频，再查看或加载字幕。</div>
        </div>
      </div>
    )
  }

  return (
    <div className="modal-backdrop" data-ui onMouseDown={(e) => e.target === e.currentTarget && useAppStore.getState().closeModal()}>
      <div className="modal subtitle-modal">
        <div className="modal-header">
          <div className="modal-title">
            <Captions size={18} />
            <span>字幕</span>
            <span className="modal-current ellipsis" title={item.name}>
              {item.title}
            </span>
          </div>
          <button className="icon-btn" title="关闭 (Esc)" onClick={() => useAppStore.getState().closeModal()}>
            <X size={18} />
          </button>
        </div>

        <div className="sub-layout">
          <aside className="sub-side">
            <div className="sub-side-section">
              <div className="side-title">
                <span>当前字幕轨道</span>
                <button
                  className="ghost-btn small"
                  title={subVisibility ? '隐藏字幕' : '显示字幕'}
                  disabled={!loaded}
                  onClick={() => useAppStore.getState().toggleSubtitleVisibility()}
                >
                  {subVisibility ? <EyeOff size={13} /> : <Eye size={13} />}
                  {subVisibility ? '隐藏' : '显示'}
                </button>
              </div>
              <button
                className={`side-item ${sid == null ? 'active' : ''}`}
                disabled={!loaded}
                onClick={() => useAppStore.getState().setSubtitleTrack(null)}
              >
                <span className="grow">关闭字幕</span>
                {sid == null && <Check size={14} />}
              </button>
              {subTracks.map((t, i) => (
                <button
                  key={t.id}
                  className={`side-item ${sid === t.id ? 'active' : ''}`}
                  onClick={() => useAppStore.getState().setSubtitleTrack(t.id)}
                >
                  <FileText size={14} />
                  <span className="grow ellipsis">
                    {t.title || (t.lang ? t.lang.toUpperCase() : '') || t.codec?.toUpperCase() || `字幕 ${i + 1}`}
                    {t.external ? '（外挂）' : '（内嵌）'}
                  </span>
                  {sid === t.id && <Check size={14} />}
                </button>
              ))}
              {subTracks.length === 0 && <div className="side-empty">无内嵌或已加载的外挂字幕</div>}
              <div className="sub-delay-row">
                <span>延迟</span>
                <button className="ghost-btn small" onClick={() => useAppStore.getState().setSubDelay(-0.5)}>
                  -0.5s
                </button>
                <span className="delay-val">
                  {subDelay > 0 ? `+${subDelay}` : subDelay}s
                </span>
                <button className="ghost-btn small" onClick={() => useAppStore.getState().setSubDelay(0.5)}>
                  +0.5s
                </button>
              </div>
            </div>

            <div className="sub-side-section grow">
              <div className="side-title">
                <span>默认字幕语言</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '0 6px' }}>
                {LANG_OPTIONS.map((l) => (
                  <label key={l.code} className={`check-chip ${settings.subtitleLanguages.includes(l.code) ? 'on' : ''}`}>
                    <input
                      type="checkbox"
                      checked={settings.subtitleLanguages.includes(l.code)}
                      onChange={() => toggleLanguage(l.code)}
                    />
                    {l.label}
                  </label>
                ))}
              </div>
              <div className="side-empty" style={{ marginTop: 10 }}>
                自动匹配本地字幕时，优先加载所选语言的字幕文件。
              </div>
            </div>
          </aside>

          <main className="sub-main">
            <div className="sub-query-hint">
              <span>
                {item.episode != null
                  ? `已识别：${item.baseTitle} · 第${item.season ?? 1}季 第${String(item.episode).padStart(2, '0')}集`
                  : `已识别：${item.baseTitle || item.title} · 电影`}
              </span>
              <span>同目录同名自动匹配</span>
            </div>

            <div className="side-title" style={{ padding: '2px 0' }}>
              <span>本地字幕匹配</span>
              <span className="side-count">{sub.locals.length}</span>
            </div>

            <div className="sub-results">
              {sub.locals.length === 0 ? (
                <div className="sub-placeholder">
                  <FileText size={30} strokeWidth={1.2} />
                  <p>未发现与视频同名的字幕文件</p>
                  <span>
                    将字幕命名为「视频文件名.srt」或「视频文件名.zh-cn.ass」放在视频同目录即可自动匹配；
                    也可以在下方手动添加本地字幕文件
                  </span>
                </div>
              ) : (
                sub.locals.map((f) => (
                  <div key={f.path} className="candidate-row" title={f.path}>
                    <span className={`lang-pill ${langBadgeClass(f.language)}`}>{f.label}</span>
                    <div className="candidate-info">
                      <div className="candidate-title ellipsis">{f.name}</div>
                      <div className="candidate-sub ellipsis">{f.path}</div>
                    </div>
                    <div className="candidate-meta">
                      <span className="fmt-chip">{f.format.toUpperCase()}</span>
                    </div>
                    <button
                      className="primary-btn small load-btn"
                      disabled={loadingPath !== null || !loaded}
                      onClick={() => void loadLocal(f.path)}
                    >
                      {loadingPath === f.path ? '加载中' : '加载字幕'}
                    </button>
                  </div>
                ))
              )}
            </div>

            <button
              className="side-action"
              style={{ marginTop: 0 }}
              onClick={() => void useAppStore.getState().addSubtitleFileDialog()}
            >
              <Plus size={15} />
              <span>添加本地字幕...</span>
            </button>
          </main>
        </div>

        <div className="modal-footer sub-footer">
          <span>本地字幕会自动检测编码（UTF-8 / GBK / Big5 等）并转为 UTF-8 后加载</span>
          <span>提示：也可以把字幕文件直接拖放到播放窗口中加载</span>
        </div>
      </div>
    </div>
  )
}
