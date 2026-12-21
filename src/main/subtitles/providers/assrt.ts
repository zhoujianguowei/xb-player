import type { Settings, SubtitleCandidate, SubtitleSearchQuery } from '../../../shared/types'
import { subtitleFormat, isSubtitleExt } from '../archive'
import { languageLabel, normalizeLanguage } from '../language'
import { USER_AGENT, type RawSubtitleDownload, type SubtitleProvider } from './types'

const API = 'https://api.assrt.net'
const TIMEOUT_MS = 20000

const ASSRT_ERRORS: Record<number, string> = {
  1: 'Assrt 用户不存在',
  101: '搜索关键词过短（至少 3 个字符）',
  20000: 'Assrt 请求缺少参数',
  20001: 'Assrt Token 无效，请在设置中检查',
  20400: 'Assrt API 接口不存在',
  20900: 'Assrt 字幕不存在',
  30000: 'Assrt 服务器错误，请稍后再试',
  30001: 'Assrt 数据库暂不可用',
  30002: 'Assrt 搜索服务暂不可用',
  30300: 'Assrt API 暂时不可用',
  30900: 'Assrt 请求配额超限（每分钟 20 次），请稍后再试'
}

async function assrtGet(endpoint: string, params: Record<string, string | number | undefined>, settings: Settings): Promise<any> {
  const url = new URL(endpoint, API)
  url.searchParams.set('token', settings.assrtToken)
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v))
  }
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  let json: any = null
  try {
    json = await res.json()
  } catch {
    // handled below
  }
  if (json && typeof json.status === 'number') {
    if (json.status !== 0) {
      throw new Error(ASSRT_ERRORS[json.status] ?? `Assrt API 错误 (${json.status})`)
    }
    return json
  }
  if (!res.ok) throw new Error(`Assrt 请求失败 (HTTP ${res.status})`)
  throw new Error('Assrt 返回了无法解析的数据')
}

function inferAssrtLanguage(langlist: Record<string, unknown> | undefined, desc: string | undefined): string {
  const l = langlist ?? {}
  const on = (k: string) => l[k] === true || l[k] === 1
  if (on('langchs')) return 'zh-cn'
  if (on('langcht')) return 'zh-tw'
  const d = desc ?? ''
  if (/繁/.test(d)) return 'zh-tw'
  if (/简|中/.test(d)) return 'zh-cn'
  if (/英/.test(d)) return 'en'
  if (/日/.test(d)) return 'ja'
  if (/韩/.test(d)) return 'ko'
  if (on('langeng')) return 'en'
  if (on('langjap') || on('langjp')) return 'ja'
  if (on('langkor')) return 'ko'
  const keys = Object.keys(l).filter((k) => on(k))
  if (keys.some((k) => /chs|cn|zh/i.test(k))) return 'zh-cn'
  if (keys.some((k) => /cht|tw/i.test(k))) return 'zh-tw'
  return 'unknown'
}

function formatFromSubtype(subtype: string | undefined, filename?: string): string | undefined {
  if (filename && isSubtitleExt(filename)) return subtitleFormat(filename)
  const s = (subtype ?? '').toLowerCase()
  if (!s) return undefined
  if (s.includes('srt') || s.includes('subrip')) return 'srt'
  if (s.includes('ass') || s.includes('ssa')) return 'ass'
  if (s.includes('vobsub')) return 'sub'
  if (s.includes('pgs') || s.includes('sup')) return 'sup'
  if (s.includes('vtt')) return 'vtt'
  return subtype
}

function buildAssrtQuery(query: SubtitleSearchQuery): string {
  const title = query.title.trim()
  let q: string
  if (query.episode != null) {
    const s = String(query.season ?? 1).padStart(2, '0')
    const e = String(query.episode).padStart(2, '0')
    q = `${title} S${s}E${e}`
  } else {
    q = title
  }
  // Assrt requires at least 3 characters.
  while (q.length < 3) q += ' '
  return q
}

export const assrtProvider: SubtitleProvider = {
  id: 'assrt',
  name: 'Assrt 伪射手',
  keyField: 'assrtToken',
  signupUrl: 'https://assrt.net/user/register.xml',
  hint: '在 assrt.net 注册后，于用户面板查看 API Token（免费，20 次/分钟）。字幕服务由 assrt.net 提供。',

  isConfigured(settings) {
    return settings.assrtToken.trim().length > 0
  },

  async search(query: SubtitleSearchQuery, settings: Settings): Promise<SubtitleCandidate[]> {
    const q = buildAssrtQuery(query)
    const json = await assrtGet('/v1/sub/search', { q, cnt: 15, pos: 0, no_muxer: 1 }, settings)
    const subs = (json?.sub?.subs ?? []) as Array<Record<string, any>>
    const out: SubtitleCandidate[] = []
    for (const sub of subs) {
      if (sub?.id == null) continue
      const desc = typeof sub.lang?.desc === 'string' ? sub.lang.desc : undefined
      const language = inferAssrtLanguage(sub.lang?.langlist, desc)
      const nativeName = String(sub.native_name ?? '').trim()
      const firstSegment = nativeName.split('/')[0].trim()
      const title = firstSegment || nativeName || String(sub.videoname ?? '')
      const subtitleId = String(sub.id)
      out.push({
        id: `assrt:${subtitleId}`,
        provider: 'assrt',
        providerName: 'Assrt',
        title,
        releaseName: sub.videoname ? String(sub.videoname) : undefined,
        language,
        languageLabel: languageLabel(language, desc),
        format: formatFromSubtype(sub.subtype),
        downloadCount: typeof sub.down_count === 'number' ? sub.down_count : undefined,
        rating: typeof sub.vote_score === 'number' ? sub.vote_score : undefined,
        uploader: sub.release_site ? String(sub.release_site) : undefined,
        subtitleId,
        filename: nativeName || undefined
      })
    }
    return out
  },

  async download(candidate: SubtitleCandidate, settings: Settings): Promise<RawSubtitleDownload> {
    if (!candidate.subtitleId) throw new Error('缺少 Assrt 字幕 ID')
    const json = await assrtGet('/v1/sub/detail', { id: candidate.subtitleId }, settings)
    const sub = (json?.sub?.subs ?? [])[0] as Record<string, any> | undefined
    if (!sub) throw new Error('Assrt 字幕详情不存在')

    const filelist = (Array.isArray(sub.filelist) ? sub.filelist : []) as Array<{ url?: string; f?: string }>
    const direct = filelist
      .filter((f) => f && typeof f.url === 'string' && typeof f.f === 'string' && isSubtitleExt(f.f))
      .sort((a, b) => {
        const pa = ['srt', 'ass', 'ssa', 'vtt', 'sub', 'sup'].indexOf(subtitleFormat(String(a.f)))
        const pb = ['srt', 'ass', 'ssa', 'vtt', 'sub', 'sup'].indexOf(subtitleFormat(String(b.f)))
        return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb)
      })

    let url: string | undefined
    let filename: string | undefined
    if (direct.length > 0) {
      url = String(direct[0].url)
      filename = String(direct[0].f)
    } else if (typeof sub.url === 'string' && sub.url) {
      url = sub.url
      filename = typeof sub.filename === 'string' ? sub.filename : candidate.filename
    }
    if (!url) throw new Error('Assrt 未返回可下载的字幕文件')
    if (url.startsWith('http://')) url = 'https://' + url.slice('http://'.length)

    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(30000)
    })
    if (!res.ok) throw new Error(`下载字幕文件失败 (HTTP ${res.status})`)
    const buffer = Buffer.from(await res.arrayBuffer())
    const name = filename || `${candidate.title}.${candidate.language}.srt`
    return { filename: name, buffer, format: formatFromSubtype(sub.subtype, name) }
  }
}
