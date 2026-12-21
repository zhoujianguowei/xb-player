export const LANGUAGE_LABELS: Record<string, string> = {
  'zh-cn': '简体中文',
  'zh-tw': '繁体中文',
  zh: '中文',
  en: '英文',
  ja: '日文',
  ko: '韩文',
  fr: '法文',
  de: '德文',
  es: '西班牙文',
  ru: '俄文',
  pt: '葡萄牙文',
  it: '意大利文',
  ar: '阿拉伯文',
  unknown: '未知语言'
}

export function languageLabel(code: string, fallback?: string): string {
  const key = code.toLowerCase()
  if (LANGUAGE_LABELS[key]) return LANGUAGE_LABELS[key]
  if (fallback && fallback.trim()) return fallback.trim()
  if (!key || key === 'unknown') return '未知语言'
  return key.toUpperCase()
}

/** Normalize many language spellings (ISO 639-1/2, OpenSubtitles, Assrt, file suffixes) to a short code. */
export function normalizeLanguage(raw?: string | null): string {
  if (!raw) return 'unknown'
  const s = raw.trim().toLowerCase().replace(/_/g, '-')
  if (!s) return 'unknown'
  if (['zh-cn', 'zh-hans', 'zh-hans-cn', 'zh-chs', 'zh-sg', 'chs', 'sc', 'cn', 'zho-cn', 'chi-cn', '简', '简体', '简体中文', '简中', '中文(简体)', 'chinese', 'chinese simplified', 'hans'].includes(s)) {
    return 'zh-cn'
  }
  if (['zh-tw', 'zh-hant', 'zh-hant-tw', 'zh-cht', 'zh-hk', 'cht', 'tc', 'tw', 'zho-tw', 'chi-tw', '繁', '繁体', '繁體', '繁体中文', '繁中', '中文(繁體)', 'chinese traditional', 'hant'].includes(s)) {
    return 'zh-tw'
  }
  if (s === 'zh' || s === 'zho' || s === 'chi' || s === '中文' || s === '中字' || s === '中英' || s === '双语' || s === 'bilingual') return 'zh'
  if (['en', 'eng', 'english', '英文', '英语', '英语(us)', '英语(uk)'].includes(s)) return 'en'
  if (['ja', 'jpn', 'jp', 'japanese', '日文', '日语', '日本語'].includes(s)) return 'ja'
  if (['ko', 'kor', 'kr', 'korean', '韩文', '韩语', '한국어'].includes(s)) return 'ko'
  if (['fr', 'fre', 'fra', 'french', '法文', '法语'].includes(s)) return 'fr'
  if (['de', 'ger', 'deu', 'german', '德文', '德语'].includes(s)) return 'de'
  if (['es', 'spa', 'spanish', '西班牙文', '西班牙语'].includes(s)) return 'es'
  if (['ru', 'rus', 'russian', '俄文', '俄语'].includes(s)) return 'ru'
  if (['pt', 'por', 'pob', 'portuguese', '葡萄牙文', '葡萄牙语'].includes(s)) return 'pt'
  if (['it', 'ita', 'italian', '意大利文', '意大利语'].includes(s)) return 'it'
  return s
}

/** Sort order index of a language against user preferred languages. Lower is better. */
export function languagePreferenceScore(code: string, preferred: string[]): number {
  const idx = preferred.indexOf(code)
  if (idx >= 0) return idx
  if (code === 'zh') return Math.max(0, preferred.indexOf('zh-cn')) + 0.5
  if (code === 'unknown') return 5
  return 10
}
