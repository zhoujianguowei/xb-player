import { useEffect, useState, type JSX } from 'react'
import {
  Captions,
  Check,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  FileText,
  Loader2,
  Plus,
  Search,
  Settings,
  X
} from 'lucide-react'
import type { SubtitleCandidate } from '@shared/types'
import { getCurrentItem, useAppStore } from '../store'
import { formatTime } from '../utils'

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
  const currentPath = useAppStore((s) => s.currentPath)
  const loaded = useAppStore((s) => s.loaded)
  const [title, setTitle] = useState('')

  useEffect(() => {
    const st = useAppStore.getState()
    const it = getCurrentItem(st)
    setTitle(it ? it.baseTitle || it.title : '')
  }, [currentPath])

  const subTracks = tracks.filter((t) => t.type === 'sub')
  const configured = sub.providers.filter((p) => p.configured)
  const unconfigured = sub.providers.filter((p) => !p.configured)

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

  const doSearch = (): void => {
    void useAppStore.getState().searchOnline({ title: title.trim(), manual: true })
  }

  if (!item) {
    return (
      <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && useAppStore.getState().closeModal()}>
        <div className="modal subtitle-modal">
          <div className="modal-header">
            <div className="modal-title">
              <Captions size={18} />
              <span>字幕搜索与加载</span>
            </div>
            <button className="icon-btn" onClick={() => useAppStore.getState().closeModal()}>
              <X size={18} />
            </button>
          </div>
          <div className="sub-empty-state">请先打开一个视频，再搜索或加载字幕。</div>
        </div>
      </div>
    )
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && useAppStore.getState().closeModal()}>
      <div className="modal subtitle-modal">
        <div className="modal-header">
          <div className="modal-title">
            <Captions size={18} />
            <span>字幕搜索与加载</span>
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
                <span>本地字幕匹配</span>
                <span className="side-count">{sub.locals.length}</span>
              </div>
              {sub.locals.length === 0 && <div className="side-empty">未发现与视频同名的字幕文件（如 视频名.srt / 视频名.zh-cn.srt）</div>}
              {sub.locals.map((f) => (
                <button
                  key={f.path}
                  className="side-item"
                  title={f.path}
                  onClick={() => void useAppStore.getState().loadLocalSubtitle(f, false)}
                >
                  <span className="lang-badge">{f.label}</span>
                  <span className="grow ellipsis">{f.name}</span>
                  <span className="fmt-chip">{f.format.toUpperCase()}</span>
                </button>
              ))}
              <button className="side-action" onClick={() => void useAppStore.getState().addSubtitleFileDialog()}>
                <Plus size={15} />
                <span>添加本地字幕...</span>
              </button>
            </div>
          </aside>

          <main className="sub-main">
            <div className="sub-search-row">
              <div className="search-input-wrap">
                <Search size={16} />
                <input
                  className="text-input"
                  placeholder="输入片名 / 剧名进行搜索"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') doSearch()
                  }}
                />
              </div>
              <div className="lang-toggles">
                {LANG_OPTIONS.map((l) => (
                  <label key={l.code} className={`check-chip ${settings.subtitleLanguages.includes(l.code) ? 'on' : ''}`}>
                    <input type="checkbox" checked={settings.subtitleLanguages.includes(l.code)} onChange={() => toggleLanguage(l.code)} />
                    {l.label}
                  </label>
                ))}
              </div>
              <button className="primary-btn small" disabled={sub.searching || !title.trim()} onClick={doSearch}>
                {sub.searching ? <Loader2 size={15} className="spin" /> : <Search size={15} />}
                搜索
              </button>
            </div>

            <div className="sub-query-hint">
              {item.episode != null ? (
                <span>
                  已识别：{item.baseTitle} · 第{item.season ?? 1}季 第{String(item.episode).padStart(2, '0')}集
                </span>
              ) : (
                <span>已识别：{item.baseTitle || item.title} · 电影</span>
              )}
              {sub.searchedFor === currentPath && sub.searched && !sub.searching && (
                <span className="sub-result-count">共 {sub.candidates.length} 条结果</span>
              )}
            </div>

            <div className="sub-provider-row">
              {sub.providers.map((p) => (
                <span key={p.id} className={`provider-badge ${p.configured ? 'ok' : 'off'}`}>
                  <i />
                  {p.name}
                  {p.configured ? ' 已配置' : ' 未配置'}
                </span>
              ))}
              <div className="grow" />
              <button className="link-btn" onClick={() => useAppStore.getState().openModal('settings', 'subtitle')}>
                <Settings size={13} />
                字幕源设置
              </button>
            </div>

            {configured.length === 0 && (
              <div className="sub-notice">
                <p>
                  <strong>尚未配置在线字幕源。</strong>
                  在线搜索需要填写 OpenSubtitles API Key 或 Assrt Token（均免费注册获取），填写一次即可长期使用。
                </p>
                <div className="sub-notice-actions">
                  <button className="primary-btn small" onClick={() => useAppStore.getState().openModal('settings', 'subtitle')}>
                    前往设置填写密钥
                  </button>
                  {unconfigured.map((p) => (
                    <button key={p.id} className="link-btn" onClick={() => window.api.shell.openExternal(p.signupUrl)}>
                      <ExternalLink size={13} />
                      获取 {p.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {sub.errors.length > 0 && (
              <div className="sub-errors">
                {sub.errors.map((e, i) => (
                  <div key={i}>
                    <strong>{e.providerName}：</strong>
                    {e.message}
                  </div>
                ))}
              </div>
            )}

            <div className="sub-results">
              {sub.searching && (
                <div className="sub-loading">
                  <Loader2 size={24} className="spin" />
                  <span>正在搜索在线字幕...</span>
                </div>
              )}
              {!sub.searching && !sub.searched && (
                <div className="sub-placeholder">
                  <Search size={30} strokeWidth={1.2} />
                  <p>点击「搜索」在线查找匹配的字幕</p>
                  <span>会使用当前视频解析出的片名、季集与语言偏好进行搜索，最多展示各字幕源的前 15 条结果</span>
                </div>
              )}
              {!sub.searching && sub.searched && sub.candidates.length === 0 && configured.length > 0 && sub.errors.length === 0 && (
                <div className="sub-placeholder">
                  <Captions size={30} strokeWidth={1.2} />
                  <p>没有找到匹配的字幕</p>
                  <span>可以尝试修改上方片名关键词（例如去掉副标题），或换用更简短的关键词重新搜索</span>
                </div>
              )}
              {!sub.searching && sub.searched && sub.candidates.length === 0 && configured.length === 0 && (
                <div className="sub-placeholder">
                  <Captions size={30} strokeWidth={1.2} />
                  <p>请先配置在线字幕源</p>
                  <span>填写 OpenSubtitles API Key 或 Assrt Token 后即可在线搜索并一键加载字幕</span>
                </div>
              )}
              {!sub.searching &&
                sub.candidates.map((c) => <CandidateRow key={c.id} c={c} downloading={sub.downloadingId === c.id} />)}
            </div>
          </main>
        </div>

        <div className="modal-footer sub-footer">
          <span>字幕服务由 assrt.net、OpenSubtitles 提供 · 下载的字幕会自动转为 UTF-8 编码后加载</span>
          <span>提示：将字幕命名为「视频文件名.srt」放在同目录即可自动加载</span>
        </div>
      </div>
    </div>
  )
}

function CandidateRow({ c, downloading }: { c: SubtitleCandidate; downloading: boolean }): JSX.Element {
  return (
    <div className="candidate-row">
      <span className={`lang-pill ${langBadgeClass(c.language)}`}>{c.languageLabel}</span>
      <div className="candidate-info">
        <div className="candidate-title ellipsis" title={c.title}>
          {c.title}
        </div>
        <div className="candidate-sub ellipsis" title={c.releaseName || ''}>
          {c.releaseName || c.filename || '—'}
        </div>
      </div>
      <div className="candidate-meta">
        <span className={`provider-pill ${c.provider}`}>{c.providerName}</span>
        {c.format && <span className="fmt-chip">{c.format.toUpperCase()}</span>}
        {c.downloadCount != null && c.downloadCount > 0 && <span className="meta-text">下载 {c.downloadCount}</span>}
        {c.uploader && <span className="meta-text ellipsis">{c.uploader}</span>}
      </div>
      <button
        className="primary-btn small load-btn"
        disabled={downloading}
        onClick={() => void useAppStore.getState().loadOnlineCandidate(c)}
      >
        {downloading ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
        {downloading ? '加载中' : '下载并加载'}
      </button>
    </div>
  )
}

export { formatTime }
