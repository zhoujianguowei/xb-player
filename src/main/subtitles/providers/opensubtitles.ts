import type { Settings, SubtitleCandidate, SubtitleSearchQuery } from '../../../shared/types'
import { languageLabel, normalizeLanguage } from '../language'
import { USER_AGENT, type RawSubtitleDownload, type SubtitleProvider } from './types'

const BASE = 'https://api.opensubtitles.com/api/v1'
const TIMEOUT_MS = 20000

let loginCache: { key: string; token: string; time: number } | null = null

function authHeaders(settings: Settings, extra: Record<string, string> = {}): Record<string, string> {
  return {
    'Api-Key': settings.opensubtitlesApiKey,
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
    ...extra
  }
}

async function readError(res: Response): Promise<string> {
  try {
    const text = await res.text()
    try {
      const json = JSON.parse(text) as { message?: string; error?: string }
      return json.message || json.error || text
    } catch {
      return text
    }
  } catch {
    return ''
  }
}

function friendlyHttpError(status: number, message: string): Error {
  if (status === 401 || status === 403) return new Error('OpenSubtitles API Key 无效或无权限，请在设置中检查')
  if (status === 406) return new Error(message || 'OpenSubtitles 下载配额已用完，请稍后再试')
  if (status === 429) return new Error('OpenSubtitles 请求过于频繁，请稍后再试')
  if (status >= 500) return new Error('OpenSubtitles 服务暂时不可用，请稍后再试')
  return new Error(message || `OpenSubtitles 请求失败 (HTTP ${status})`)
}

async function ensureLoginToken(settings: Settings): Promise<string | null> {
  const username = settings.opensubtitlesUsername
  const password = settings.opensubtitlesPassword
  if (!username || !password) return null
  const key = `${settings.opensubtitlesApiKey}|${username}|${password}`
  if (loginCache && loginCache.key === key && Date.now() - loginCache.time < 12 * 3600 * 1000) {
    return loginCache.token
  }
  const res = await fetch(`${BASE}/login`, {
    method: 'POST',
    headers: authHeaders(settings, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ username, password }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  if (!res.ok) {
    const msg = await readError(res)
    throw friendlyHttpError(res.status, msg || 'OpenSubtitles 登录失败，请检查用户名和密码')
  }
  const json = (await res.json()) as { token?: string; user?: { token?: string } }
  const token = json.token || json.user?.token || null
  if (token) loginCache = { key, token, time: Date.now() }
  return token
}

export const openSubtitlesProvider: SubtitleProvider = {
  id: 'opensubtitles',
  name: 'OpenSubtitles',
  keyField: 'opensubtitlesApiKey',
  signupUrl: 'https://www.opensubtitles.com/en/consumers',
  hint: '在 OpenSubtitles 注册并创建 API Consumer 获取 API Key（免费）。',

  isConfigured(settings) {
    return settings.opensubtitlesApiKey.trim().length > 0
  },

  async search(query: SubtitleSearchQuery, settings: Settings): Promise<SubtitleCandidate[]> {
    const title = query.title.trim()
    if (!title) return []
    const params = new URLSearchParams()
    params.set('query', title)
    const langs = query.languages.filter(Boolean)
    if (langs.length) params.set('languages', langs.join(','))
    if (query.episode != null) {
      params.set('type', 'episode')
      if (query.season != null) params.set('season_number', String(query.season))
      params.set('episode_number', String(query.episode))
    } else if (query.type === 'movie') {
      params.set('type', 'movie')
    }
    if (query.year) params.set('year', String(query.year))
    params.set('page', '1')

    const res = await fetch(`${BASE}/subtitles?${params.toString()}`, {
      headers: authHeaders(settings),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!res.ok) throw friendlyHttpError(res.status, await readError(res))
    const json = (await res.json()) as { data?: Array<Record<string, unknown>> }

    const out: SubtitleCandidate[] = []
    for (const item of json.data ?? []) {
      const attrs = (item.attributes ?? {}) as Record<string, any>
      const feature = (attrs.feature_details ?? {}) as Record<string, any>
      const files = (attrs.files ?? []) as Array<Record<string, any>>
      const file = files[0]
      if (!file || file.file_id == null) continue
      const rawLang = String(attrs.language ?? '')
      const language = normalizeLanguage(rawLang)
      const fileName = file.file_name ? String(file.file_name) : undefined
      const format = fileName && fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : undefined
      const titleText = String(feature.title || feature.movie_name || attrs.release || title).trim()
      const subtitleId = String(attrs.subtitle_id ?? item.id ?? file.file_id)
      out.push({
        id: `opensubtitles:${subtitleId}:${file.file_id}`,
        provider: 'opensubtitles',
        providerName: 'OpenSubtitles',
        title: titleText,
        releaseName: attrs.release ? String(attrs.release) : undefined,
        language,
        languageLabel: languageLabel(language, rawLang),
        format,
        downloadCount: typeof attrs.download_count === 'number' ? attrs.download_count : undefined,
        rating: typeof attrs.ratings === 'number' ? attrs.ratings : undefined,
        uploader: attrs.uploader?.name ? String(attrs.uploader.name) : attrs.uploader?.uploader_name ? String(attrs.uploader.uploader_name) : undefined,
        year: typeof feature.year === 'number' ? feature.year : typeof feature.year === 'string' ? parseInt(feature.year, 10) || null : null,
        season: typeof feature.season_number === 'number' ? feature.season_number : null,
        episode: typeof feature.episode_number === 'number' ? feature.episode_number : null,
        subtitleId,
        fileId: String(file.file_id),
        filename: fileName
      })
    }
    return out
  },

  async download(candidate: SubtitleCandidate, settings: Settings): Promise<RawSubtitleDownload> {
    if (!candidate.fileId) throw new Error('缺少 OpenSubtitles 文件 ID')
    const headers = authHeaders(settings, { 'Content-Type': 'application/json' })
    const token = await ensureLoginToken(settings).catch(() => null)
    if (token) headers.Authorization = `Bearer ${token}`

    const res = await fetch(`${BASE}/download`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ file_id: Number(candidate.fileId) }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!res.ok) throw friendlyHttpError(res.status, await readError(res))
    const json = (await res.json()) as { link?: string; file_name?: string; message?: string }
    if (!json.link) throw new Error(json.message || 'OpenSubtitles 未返回下载地址')

    const fileRes = await fetch(json.link, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(30000)
    })
    if (!fileRes.ok) throw new Error(`下载字幕文件失败 (HTTP ${fileRes.status})`)
    const buffer = Buffer.from(await fileRes.arrayBuffer())
    const filename = json.file_name || candidate.filename || `${candidate.title}.${candidate.language}.srt`
    const format = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : undefined
    return { filename, buffer, format }
  }
}
