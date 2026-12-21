import type { PlaylistItem } from '@shared/types'
import type { TrackInfo } from './store'

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

export function formatTime(seconds: number | null | undefined, forceHours = false): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return forceHours ? '00:00:00' : '00:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const p = (n: number): string => String(n).padStart(2, '0')
  if (h > 0 || forceHours) return `${p(h)}:${p(m)}:${p(s)}`
  return `${p(m)}:${p(s)}`
}

export function formatSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let n = bytes
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return `${n >= 100 || i === 0 ? n.toFixed(0) : n.toFixed(1)} ${units[i]}`
}

export function basenameNoExt(p: string): string {
  const name = p.replace(/^.*[\\/]/, '')
  const idx = name.lastIndexOf('.')
  return idx > 0 ? name.slice(0, idx) : name
}

export function fileExt(p: string): string {
  const name = p.replace(/^.*[\\/]/, '')
  const idx = name.lastIndexOf('.')
  return idx > 0 ? name.slice(idx + 1).toLowerCase() : ''
}

export const VIDEO_EXTS = [
  'mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'rmvb', 'rm', 'ts', 'm2ts', 'mts', 'mpg', 'mpeg', 'm4v',
  'webm', 'vob', '3gp', '3g2', 'ogv', 'ogm', 'divx', 'f4v', 'asf', 'dat', 'tp', 'trp'
]
export const SUBTITLE_EXTS = ['srt', 'ass', 'ssa', 'vtt', 'sub', 'idx', 'sup']

const LANG_NAMES: Record<string, string> = {
  'zh-cn': '简体中文',
  'zh-tw': '繁体中文',
  zho: '中文',
  chi: '中文',
  zh: '中文',
  chs: '简体中文',
  cht: '繁体中文',
  en: '英文',
  eng: '英文',
  ja: '日文',
  jpn: '日文',
  ko: '韩文',
  kor: '韩文',
  fr: '法文',
  fre: '法文',
  fra: '法文',
  de: '德文',
  ger: '德文',
  deu: '德文',
  es: '西班牙文',
  spa: '西班牙文',
  ru: '俄文',
  rus: '俄文',
  pt: '葡萄牙文',
  por: '葡萄牙文',
  it: '意大利文',
  ita: '意大利文',
  und: '未知'
}

export function languageName(code?: string): string {
  if (!code) return ''
  const k = code.toLowerCase()
  if (LANG_NAMES[k]) return LANG_NAMES[k]
  if (k.includes('-')) {
    const base = k.split('-')[0]
    if (LANG_NAMES[base]) return LANG_NAMES[base]
  }
  return k.toUpperCase()
}

export function channelLabel(channels?: number): string {
  if (!channels) return ''
  if (channels === 1) return '单声道'
  if (channels === 2) return '立体声'
  if (channels === 6) return '5.1 声道'
  if (channels === 8) return '7.1 声道'
  return `${channels} 声道`
}

export function audioTrackLabel(t: TrackInfo, index: number): string {
  const parts: string[] = []
  if (t.title) parts.push(t.title)
  const lang = languageName(t.lang)
  if (lang && !parts.includes(lang)) parts.push(lang)
  if (t.codec) parts.push(t.codec.toUpperCase())
  if (t.channels) parts.push(channelLabel(t.channels))
  return parts.length ? parts.join(' · ') : `音轨 ${index + 1}`
}

export function subtitleTrackLabel(t: TrackInfo, index: number): string {
  if (t.external) {
    if (t.title) return t.title
    if (t.externalFilename) return t.externalFilename.replace(/^.*[\\/]/, '')
    return `外挂字幕 ${index + 1}`
  }
  if (t.title) return t.title
  const lang = languageName(t.lang)
  if (lang) return lang + (t.codec ? ` · ${t.codec.toUpperCase()}` : '')
  if (t.codec) return `内嵌字幕 · ${t.codec.toUpperCase()}`
  return `内嵌字幕 ${index + 1}`
}

export function videoTrackLabel(t: TrackInfo, index: number): string {
  return t.title || t.codec?.toUpperCase() || `视频轨 ${index + 1}`
}

export function itemProgressPercent(item: PlaylistItem): number {
  return item.duration && item.duration > 0 ? 0 : 0
}

export function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
