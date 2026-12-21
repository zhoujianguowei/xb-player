import { useEffect, useState, type JSX, type ReactNode } from 'react'
import {
  Captions,
  ExternalLink,
  FolderOpen,
  Info,
  Keyboard,
  PlayCircle,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react'
import type { Settings } from '@shared/types'
import { useAppStore, type SettingsTab } from '../store'

const TABS: Array<{ id: SettingsTab; label: string; icon: JSX.Element }> = [
  { id: 'general', label: '常规', icon: <SlidersHorizontal size={17} /> },
  { id: 'play', label: '播放', icon: <PlayCircle size={17} /> },
  { id: 'subtitle', label: '字幕', icon: <Captions size={17} /> },
  { id: 'hotkeys', label: '热键', icon: <Keyboard size={17} /> },
  { id: 'about', label: '关于', icon: <Info size={17} /> }
]

function Toggle({
  checked,
  onChange,
  label,
  desc
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  desc?: string
}): JSX.Element {
  return (
    <label className="setting-row clickable">
      <span className="setting-text">
        <span className="setting-label">{label}</span>
        {desc && <span className="setting-desc">{desc}</span>}
      </span>
      <input type="checkbox" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      <div className="settings-card">{children}</div>
    </section>
  )
}

function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  width = 84
}: {
  value: number
  onChange: (v: number) => void
  min: number
  max: number
  step?: number
  suffix?: string
  width?: number
}): JSX.Element {
  return (
    <span className="number-field">
      <input
        type="number"
        className="text-input num"
        style={{ width }}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value)
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
        }}
      />
      {suffix && <span className="suffix">{suffix}</span>}
    </span>
  )
}

function update(patch: Partial<Settings>): void {
  void useAppStore.getState().updateSettings(patch)
}

function GeneralTab(): JSX.Element {
  const settings = useAppStore((s) => s.settings)
  const [shotDir, setShotDir] = useState(settings.screenshotDir)
  useEffect(() => setShotDir(settings.screenshotDir), [settings.screenshotDir])

  const pickDir = async (): Promise<void> => {
    const dir = await window.api.dialog.pickDirectory().catch(() => null)
    if (dir) {
      setShotDir(dir)
      update({ screenshotDir: dir })
    }
  }

  return (
    <>
      <Section title="播放列表">
        <Toggle
          label="自动添加相似文件到播放列表"
          desc="打开单个剧集文件（如 神雕侠侣-02.mp4）时，自动扫描同目录并识别同一部剧的其他集，按顺序加入播放列表"
          checked={settings.autoAddSimilar}
          onChange={(v) => update({ autoAddSimilar: v })}
        />
        <Toggle
          label="播完自动播放下一集"
          desc="当前视频播放结束后，按播放模式自动切换到播放列表中的下一集"
          checked={settings.autoPlayNext}
          onChange={(v) => update({ autoPlayNext: v })}
        />
      </Section>

      <Section title="播放记录">
        <Toggle
          label="记住播放进度"
          desc="记录每个视频的观看位置，再次打开时可从上次位置继续播放"
          checked={settings.rememberProgress && settings.resumePlayback}
          onChange={(v) => update({ rememberProgress: v, resumePlayback: v })}
        />
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">播放记录</span>
            <span className="setting-desc">清除后首页的「最近播放」与断点续播进度都会被清空</span>
          </span>
          <button
            className="ghost-btn danger"
            onClick={() => {
              void window.api.store.clearAllProgress().catch(() => undefined)
              useAppStore.setState({ progress: {} })
              useAppStore.getState().pushToast('success', '已清除全部播放记录')
            }}
          >
            <Trash2 size={14} />
            清除播放记录
          </button>
        </div>
      </Section>

      <Section title="窗口">
        <Toggle
          label="窗口置顶"
          desc="让播放器窗口始终显示在其他窗口之上（快捷键 F11）"
          checked={settings.alwaysOnTop}
          onChange={(v) => update({ alwaysOnTop: v })}
        />
      </Section>

      <Section title="截图">
        <Toggle
          label="截图包含字幕"
          desc="使用 F8 截图时，将当前显示的字幕一并保存到截图中"
          checked={settings.screenshotWithSub}
          onChange={(v) => update({ screenshotWithSub: v })}
        />
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">截图保存目录</span>
            <span className="setting-desc">按 F8 截取的 PNG 图片会保存在此目录</span>
          </span>
          <span className="dir-field">
            <input
              className="text-input dir-input"
              value={shotDir}
              onChange={(e) => setShotDir(e.target.value)}
              onBlur={() => {
                const v = shotDir.trim()
                if (v && v !== settings.screenshotDir) update({ screenshotDir: v })
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              }}
            />
            <button className="ghost-btn" onClick={() => void pickDir()}>
              选择
            </button>
            <button className="ghost-btn" title="打开目录" onClick={() => void window.api.shell.openPath(settings.screenshotDir)}>
              <FolderOpen size={14} />
            </button>
          </span>
        </div>
      </Section>
    </>
  )
}

function PlayTab(): JSX.Element {
  const settings = useAppStore((s) => s.settings)
  const setPreset = (i: number, v: number): void => {
    const next = settings.speedPresets.slice()
    next[i] = v
    update({ speedPresets: next })
  }
  return (
    <>
      <Section title="解码与性能">
        <Toggle
          label="硬件解码"
          desc="使用显卡硬件加速解码（硬解），降低 4K / H.265 等高码率视频的 CPU 占用；遇到花屏或无法播放时可关闭"
          checked={settings.hwdec}
          onChange={(v) => update({ hwdec: v })}
        />
      </Section>

      <Section title="快进 / 快退">
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">快进步长（← / →）</span>
            <span className="setting-desc">按方向键左右每次快进 / 快退的秒数</span>
          </span>
          <NumberField value={settings.seekStep} onChange={(v) => update({ seekStep: Math.round(v) })} min={1} max={120} suffix="秒" />
        </div>
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">长快进步长（Ctrl + ← / →）</span>
            <span className="setting-desc">按住 Ctrl 再按方向键左右每次快进 / 快退的秒数</span>
          </span>
          <NumberField
            value={settings.seekLongStep}
            onChange={(v) => update({ seekLongStep: Math.round(v) })}
            min={5}
            max={600}
            suffix="秒"
          />
        </div>
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">音量步长（↑ / ↓）</span>
            <span className="setting-desc">按方向键上下 / 滚动鼠标滚轮每次调节的音量百分比</span>
          </span>
          <NumberField
            value={settings.volumeStep}
            onChange={(v) => update({ volumeStep: Math.round(v) })}
            min={1}
            max={20}
            suffix="%"
          />
        </div>
        <Toggle
          label="暂停时，← / → 逐帧步进 / 步退"
          desc="开启后，暂停状态下按左右方向键逐帧步进或步退；快进/快退可先恢复播放或使用 Ctrl+← / →"
          checked={settings.frameStepWhenPaused}
          onChange={(v) => update({ frameStepWhenPaused: v })}
        />
      </Section>

      <Section title="倍速快捷键">
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">常用倍速预设</span>
            <span className="setting-desc">Ctrl+1 / Ctrl+2 / Ctrl+3 快速切换的播放速度（0.25x – 4x）；Ctrl+↑ / Ctrl+↓ 每次加减 0.1x</span>
          </span>
          <span className="preset-fields">
            {[0, 1, 2].map((i) => (
              <span key={i} className="preset-field">
                <span className="keycap">Ctrl+{i + 1}</span>
                <NumberField
                  value={settings.speedPresets[i]}
                  onChange={(v) => setPreset(i, Math.round(v * 100) / 100)}
                  min={0.25}
                  max={4}
                  step={0.05}
                  suffix="x"
                  width={68}
                />
              </span>
            ))}
          </span>
        </div>
      </Section>
    </>
  )
}

function SubtitleTab(): JSX.Element {
  const settings = useAppStore((s) => s.settings)
  const providers = useAppStore((s) => s.sub.providers)
  const [osKey, setOsKey] = useState(settings.opensubtitlesApiKey)
  const [osUser, setOsUser] = useState(settings.opensubtitlesUsername)
  const [osPass, setOsPass] = useState(settings.opensubtitlesPassword)
  const [assrt, setAssrt] = useState(settings.assrtToken)

  useEffect(() => setOsKey(settings.opensubtitlesApiKey), [settings.opensubtitlesApiKey])
  useEffect(() => setOsUser(settings.opensubtitlesUsername), [settings.opensubtitlesUsername])
  useEffect(() => setOsPass(settings.opensubtitlesPassword), [settings.opensubtitlesPassword])
  useEffect(() => setAssrt(settings.assrtToken), [settings.assrtToken])

  const dirty =
    osKey.trim() !== settings.opensubtitlesApiKey ||
    osUser.trim() !== settings.opensubtitlesUsername ||
    osPass !== settings.opensubtitlesPassword ||
    assrt.trim() !== settings.assrtToken

  const saveProviders = async (): Promise<void> => {
    await useAppStore.getState().updateSettings({
      opensubtitlesApiKey: osKey.trim(),
      opensubtitlesUsername: osUser.trim(),
      opensubtitlesPassword: osPass,
      assrtToken: assrt.trim()
    })
    useAppStore.getState().pushToast('success', '已保存字幕源配置')
  }

  const osInfo = providers.find((p) => p.id === 'opensubtitles')
  const assrtInfo = providers.find((p) => p.id === 'assrt')

  const toggleLang = (code: string): void => {
    const cur = settings.subtitleLanguages
    const next = cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code]
    if (!next.length) return
    update({ subtitleLanguages: ['zh-cn', 'zh-tw', 'en'].filter((c) => next.includes(c)) })
  }

  return (
    <>
      <Section title="字幕匹配">
        <Toggle
          label="自动加载同目录本地字幕"
          desc="播放视频时，自动加载同目录下同名的字幕文件（视频名.srt / 视频名.zh-cn.ass 等）"
          checked={settings.autoLoadLocalSubtitle}
          onChange={(v) => update({ autoLoadLocalSubtitle: v })}
        />
        <Toggle
          label="在线智能字幕匹配"
          desc="播放时自动按片名与集数查询在线字幕，查到后在画面左上角黄字提示，点击即可从候选列表中选择加载"
          checked={settings.subtitleAutoMatch}
          onChange={(v) => update({ subtitleAutoMatch: v })}
        />
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">默认字幕语言 / 搜索语言</span>
            <span className="setting-desc">自动选择本地字幕、在线搜索结果排序时优先使用所选语言</span>
          </span>
          <span className="lang-checks">
            {[
              { code: 'zh-cn', label: '简体中文' },
              { code: 'zh-tw', label: '繁体中文' },
              { code: 'en', label: '英文' }
            ].map((l) => (
              <label key={l.code} className={`check-chip ${settings.subtitleLanguages.includes(l.code) ? 'on' : ''}`}>
                <input type="checkbox" checked={settings.subtitleLanguages.includes(l.code)} onChange={() => toggleLang(l.code)} />
                {l.label}
              </label>
            ))}
          </span>
        </div>
      </Section>

      <Section title="字幕样式">
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">字体大小</span>
          </span>
          <span className="slider-field">
            <input
              type="range"
              min={16}
              max={96}
              step={1}
              value={settings.subtitleFontSize}
              onChange={(e) => update({ subtitleFontSize: Number(e.target.value) })}
            />
            <span className="slider-val">{settings.subtitleFontSize}</span>
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">字体颜色</span>
          </span>
          <span className="color-field">
            <input type="color" value={settings.subtitleColor} onChange={(e) => update({ subtitleColor: e.target.value.toUpperCase() })} />
            <span className="color-hex">{settings.subtitleColor}</span>
            {['#FFFFFF', '#FFE14D', '#7CFFB2', '#69D7FF', '#FFB86B'].map((c) => (
              <button
                key={c}
                className={`color-swatch ${settings.subtitleColor === c ? 'active' : ''}`}
                style={{ background: c }}
                title={c}
                onClick={() => update({ subtitleColor: c })}
              />
            ))}
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">描边粗细</span>
          </span>
          <span className="slider-field">
            <input
              type="range"
              min={0}
              max={6}
              step={0.5}
              value={settings.subtitleOutline}
              onChange={(e) => update({ subtitleOutline: Number(e.target.value) })}
            />
            <span className="slider-val">{settings.subtitleOutline}</span>
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">显示位置</span>
            <span className="setting-desc">数值越小字幕越靠上</span>
          </span>
          <span className="slider-field">
            <input
              type="range"
              min={50}
              max={100}
              step={1}
              value={settings.subtitlePos}
              onChange={(e) => update({ subtitlePos: Number(e.target.value) })}
            />
            <span className="slider-val">{settings.subtitlePos}</span>
          </span>
        </div>
        <div className="setting-row">
          <span className="setting-text">
            <span className="setting-label">默认字幕延迟</span>
            <span className="setting-desc">打开视频时应用的初始字幕时间偏移（秒），可在播放中随时用字幕菜单微调</span>
          </span>
          <NumberField
            value={settings.subtitleDelay}
            onChange={(v) => update({ subtitleDelay: v })}
            min={-30}
            max={30}
            step={0.5}
            suffix="秒"
          />
        </div>
      </Section>

      <Section title="在线字幕源">
        <div className="provider-config">
          <div className="provider-config-head">
            <span className={`provider-badge ${osInfo?.configured ? 'ok' : 'off'}`}>
              <i />
              OpenSubtitles {osInfo?.configured ? '已配置' : '未配置'}
            </span>
            <button className="link-btn" onClick={() => window.api.shell.openExternal(osInfo?.signupUrl || 'https://www.opensubtitles.com/en/consumers')}>
              <ExternalLink size={13} />
              注册并获取 API Key
            </button>
          </div>
          <p className="provider-hint">{osInfo?.hint || '在 OpenSubtitles 注册并创建 API Consumer 获取 API Key（免费）。'}</p>
          <div className="cred-grid">
            <label>
              <span>API Key *</span>
              <input
                type="password"
                className="text-input"
                autoComplete="off"
                placeholder="OpenSubtitles API Key"
                value={osKey}
                onChange={(e) => setOsKey(e.target.value)}
              />
            </label>
            <label>
              <span>用户名（可选）</span>
              <input
                type="text"
                className="text-input"
                autoComplete="off"
                placeholder="登录后可提高每日下载配额"
                value={osUser}
                onChange={(e) => setOsUser(e.target.value)}
              />
            </label>
            <label>
              <span>密码（可选）</span>
              <input
                type="password"
                className="text-input"
                autoComplete="off"
                placeholder="OpenSubtitles 账号密码"
                value={osPass}
                onChange={(e) => setOsPass(e.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="provider-config">
          <div className="provider-config-head">
            <span className={`provider-badge ${assrtInfo?.configured ? 'ok' : 'off'}`}>
              <i />
              Assrt 伪射手 {assrtInfo?.configured ? '已配置' : '未配置'}
            </span>
            <button className="link-btn" onClick={() => window.api.shell.openExternal(assrtInfo?.signupUrl || 'https://assrt.net/user/register.xml')}>
              <ExternalLink size={13} />
              注册并获取 Token
            </button>
          </div>
          <p className="provider-hint">{assrtInfo?.hint || '在 assrt.net 注册后，于用户面板查看 API Token（免费）。字幕服务由 assrt.net 提供。'}</p>
          <div className="cred-grid single">
            <label>
              <span>Assrt Token *</span>
              <input
                type="password"
                className="text-input"
                autoComplete="off"
                placeholder="Assrt API Token"
                value={assrt}
                onChange={(e) => setAssrt(e.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="provider-save-row">
          <span className="setting-desc">密钥仅保存在本机配置文件中，不会上传到其他服务器。</span>
          <button className="primary-btn small" disabled={!dirty} onClick={() => void saveProviders()}>
            保存字幕源配置
          </button>
        </div>
      </Section>
    </>
  )
}

function HotkeysTab(): JSX.Element {
  const settings = useAppStore((s) => s.settings)
  const groups: Array<{ title: string; rows: Array<[string, string[], string?] > }> = [
    {
      title: '播放控制',
      rows: [
        ['播放 / 暂停', ['空格']],
        ['停止', ['Ctrl', 'S']],
        ['上一集', ['PageUp']],
        ['下一集', ['PageDown']],
        ['打开文件', ['Ctrl', 'O']],
        ['系统设置', ['F2']],
        ['窗口置顶', ['F11']]
      ]
    },
    {
      title: '进度与音量',
      rows: [
        ['快退', ['←'], `快退 ${settings.seekStep} 秒`],
        ['快进', ['→'], `快进 ${settings.seekStep} 秒`],
        ['快退 30 秒', ['Ctrl', '←'], `快退 ${settings.seekLongStep} 秒`],
        ['快进 30 秒', ['Ctrl', '→'], `快进 ${settings.seekLongStep} 秒`],
        ['逐帧步退 / 步进', ['←', '→'], settings.frameStepWhenPaused ? '暂停时生效（已开启）' : '暂停时生效（需在「播放」中开启）'],
        ['音量增大', ['↑'], `每次 +${settings.volumeStep}%`],
        ['音量减小', ['↓'], `每次 -${settings.volumeStep}%`],
        ['静音切换', ['M'], '也可使用 Ctrl+M']
      ]
    },
    {
      title: '倍速',
      rows: [
        ['加速播放', ['Ctrl', '↑'], '每次 +0.1x'],
        ['减速播放', ['Ctrl', '↓'], '每次 -0.1x'],
        ['常用速度 1', ['Ctrl', '1'], `${settings.speedPresets[0]}x`],
        ['常用速度 2', ['Ctrl', '2'], `${settings.speedPresets[1]}x`],
        ['常用速度 3', ['Ctrl', '3'], `${settings.speedPresets[2]}x`]
      ]
    },
    {
      title: '画面与字幕',
      rows: [
        ['进入 / 退出全屏', ['Enter'], '也可使用 Ctrl+Enter 或双击画面'],
        ['退出全屏', ['Esc'], '弹窗打开时优先关闭弹窗'],
        ['截图', ['F8'], settings.screenshotWithSub ? '包含字幕' : '不包含字幕'],
        ['鼠标滚轮', ['滚轮'], '调节音量'],
        ['双击画面', ['双击'], '全屏 / 退出全屏']
      ]
    }
  ]
  return (
    <>
      <div className="hotkey-note">
        以下为默认快捷键。播放进度步长、倍速预设可在「播放」设置中调整。
      </div>
      {groups.map((g) => (
        <Section key={g.title} title={g.title}>
          {g.rows.map(([label, keys, note]) => (
            <div key={label} className="hotkey-row">
              <span className="hotkey-label">{label}</span>
              {note && <span className="hotkey-note-text">{note}</span>}
              <span className="hotkey-keys">
                {keys.map((k, i) => (
                  <kbd key={i} className="keycap">
                    {k}
                  </kbd>
                ))}
              </span>
            </div>
          ))}
        </Section>
      ))}
    </>
  )
}

function AboutTab(): JSX.Element {
  const info = useAppStore((s) => s.info)
  return (
    <div className="about-tab">
      <div className="about-logo">
        <svg viewBox="0 0 24 24" width="34" height="34">
          <path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2Z" fill="#fff" />
        </svg>
      </div>
      <h2>小白影音</h2>
      <p className="about-version">版本 {info?.version ?? '0.1.0'}</p>
      <p className="about-desc">
        跨平台 PC 视频播放器（Windows / macOS / Linux），基于 mpv 播放内核，支持百种视频格式、同目录剧集自动连播、本地与在线字幕搜索加载，快捷键与交互参考迅雷影音。
      </p>
      <div className="about-table">
        <div>
          <span>播放内核</span>
          <span>mpv {info?.mpvVersion || '未知'}</span>
        </div>
        <div>
          <span>mpv 路径</span>
          <span className="mono ellipsis" title={info?.mpvPath}>
            {info?.mpvPath}
          </span>
        </div>
        <div>
          <span>运行平台</span>
          <span>{info?.platform}</span>
        </div>
        <div>
          <span>字幕缓存目录</span>
          <span className="mono ellipsis" title={info?.defaultSubtitleDir}>
            {info?.defaultSubtitleDir}
          </span>
        </div>
      </div>
      <p className="about-fineprint">
        播放内核 mpv 使用 GPLv2+ 许可，随本应用以独立进程方式调用；OpenSubtitles 与 Assrt 字幕数据分别由其服务提供，请遵守对应服务条款。
      </p>
    </div>
  )
}

export function SettingsModal(): JSX.Element {
  const tab = useAppStore((s) => s.ui.settingsTab)
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && useAppStore.getState().closeModal()}>
      <div className="modal settings-modal">
        <div className="settings-side">
          <div className="settings-side-title">设置中心</div>
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`settings-tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => useAppStore.getState().setSettingsTab(t.id)}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        <div className="settings-content">
          <div className="modal-header settings-header">
            <div className="modal-title">{TABS.find((t) => t.id === tab)?.label}</div>
            <button className="icon-btn" title="关闭 (Esc)" onClick={() => useAppStore.getState().closeModal()}>
              <X size={18} />
            </button>
          </div>
          <div className="settings-body">
            {tab === 'general' && <GeneralTab />}
            {tab === 'play' && <PlayTab />}
            {tab === 'subtitle' && <SubtitleTab />}
            {tab === 'hotkeys' && <HotkeysTab />}
            {tab === 'about' && <AboutTab />}
          </div>
        </div>
      </div>
    </div>
  )
}
