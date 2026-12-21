import path from 'node:path'
import type { LocalSubtitleFile } from '../../shared/types'
import { SUBTITLE_EXTENSIONS, subtitleFormat } from './archive'
import { languageLabel, languagePreferenceScore, normalizeLanguage } from './language'

/**
 * If `fileName` is a subtitle belonging to the video `videoBaseName` (same folder),
 * return the suffix part (e.g. ".zh-cn" or ""), otherwise null.
 */
export function matchLocalSubtitle(videoBaseName: string, fileName: string): string | null {
  const ext = path.extname(fileName)
  const format = ext.slice(1).toLowerCase()
  if (!(SUBTITLE_EXTENSIONS as readonly string[]).includes(format)) return null
  const base = fileName.slice(0, fileName.length - ext.length)
  const vb = videoBaseName.toLowerCase()
  const fb = base.toLowerCase()
  if (!fb.startsWith(vb)) return null
  const remainder = base.slice(videoBaseName.length)
  if (remainder === '') return ''
  if (!/^[.\-_\s[\]()（）【】+&]/.test(remainder)) return null
  return remainder
}

/** Guess the subtitle language from a suffix like ".zh-cn", ".chs", ".chs&eng", ".简体". */
export function guessLanguageFromSuffix(remainder: string): { language: string; label: string } {
  const tokens = remainder
    .toLowerCase()
    .split(/[.\-_\s[\]()（）【】+&,/]+/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (tokens.length === 0) return { language: 'unknown', label: '同名字幕' }

  const lowered = remainder.toLowerCase()
  // Composite codes such as ".zh-cn" / ".zh-Hans" / ".zh-tw" must win over the bare "zh" token.
  if (/(?<![a-z])zh[\s._-]?(?:cn|hans|sg|chs)(?![a-z])/.test(lowered)) return { language: 'zh-cn', label: '简体中文' }
  if (/(?<![a-z])zh[\s._-]?(?:tw|hant|hk|cht)(?![a-z])/.test(lowered)) return { language: 'zh-tw', label: '繁体中文' }
  if (/(?<![a-z])(?:chs|sc)(?![a-z])/.test(lowered) && /(?<![a-z])(?:en|eng)(?![a-z])/.test(lowered)) return { language: 'zh-cn', label: '双语' }

  const joined = tokens.join(' ')
  // Bilingual hints: prefer the Chinese variant as primary.
  for (const token of tokens) {
    const code = normalizeLanguage(token)
    if (code === 'zh-cn' || code === 'zh-tw' || code === 'zh') return { language: code, label: languageLabel(code) }
  }
  if (/双|中英|简英|繁英|双语/.test(joined)) {
    if (/繁/.test(joined)) return { language: 'zh-tw', label: '双语（繁体）' }
    return { language: 'zh-cn', label: '双语' }
  }
  for (const token of tokens) {
    const code = normalizeLanguage(token)
    if (code !== 'unknown' && code.length <= 5 && languageLabel(code) !== '未知语言') {
      return { language: code, label: languageLabel(code) }
    }
  }
  return { language: 'unknown', label: '未知语言' }
}

function localScore(code: string, preferred: string[]): number {
  // An untagged subtitle with the exact video basename (e.g. "movie.srt") is the traditional default choice:
  // rank it right after the preferred languages, before other non-preferred ones.
  if (code === 'unknown') return 1.5
  return languagePreferenceScore(code, preferred)
}

export function sortLocalSubtitles(files: LocalSubtitleFile[], preferredLanguages: string[]): LocalSubtitleFile[] {
  return [...files].sort((a, b) => {
    const sa = localScore(a.language, preferredLanguages)
    const sb = localScore(b.language, preferredLanguages)
    if (sa !== sb) return sa - sb
    // same language: prefer exact basename (no suffix) then shorter names
    const la = a.name.length
    const lb = b.name.length
    if (la !== lb) return la - lb
    return a.name.localeCompare(b.name, ['zh-CN', 'en'], { numeric: true })
  })
}

export function pickBestLocalSubtitle(files: LocalSubtitleFile[], preferredLanguages: string[]): LocalSubtitleFile | null {
  if (!files.length) return null
  return sortLocalSubtitles(files, preferredLanguages)[0]
}

export { subtitleFormat }
