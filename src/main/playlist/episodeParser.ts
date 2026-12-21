/**
 * Episode / media name parser.
 *
 * Turns a video file name like "神雕侠侣-02.mp4" or
 * "Show.Name.S01E02.1080p.WEB-DL.x264-HDSky.mkv" into a normalized title,
 * season and episode number so sibling files can be grouped into a playlist.
 */

export const VIDEO_EXTENSIONS = new Set([
  'mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'rmvb', 'rm', 'ts', 'm2ts', 'mts', 'mpg', 'mpeg',
  'm4v', 'webm', 'vob', '3gp', '3g2', 'ogv', 'ogm', 'divx', 'f4v', 'asf', 'dat', 'tp', 'trp', 'f4p'
])

export interface ParsedMediaName {
  fileName: string
  /** File name without extension (NFKC normalized) */
  baseName: string
  /** Readable cleaned title, e.g. "神雕侠侣" */
  displayTitle: string
  /** Normalized grouping key of the title (lowercase, no whitespace / punctuation) */
  titleKey: string
  season: number | null
  episode: number | null
  /** Resolution/source/codec signature used to prefer same-release duplicates */
  qualityKey: string
  /** Trailer / sample / behind-the-scenes etc. */
  isExtra: boolean
}

const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9
}
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

/** Convert Chinese numerals (十二, 一百零五, 20) to a number. Returns null on invalid input. */
export function chineseToNumber(input: string): number | null {
  const s = input.trim()
  if (!s) return null
  if (/^\d+$/.test(s)) return parseInt(s, 10)
  let total = 0
  let current = 0
  let sawAny = false
  for (const ch of s) {
    if (ch in CN_DIGITS) {
      current = CN_DIGITS[ch]
      sawAny = true
    } else if (ch in CN_UNITS) {
      const unit = CN_UNITS[ch]
      if (current === 0) current = 1
      total += current * unit
      current = 0
      sawAny = true
    } else {
      return null
    }
  }
  if (!sawAny) return null
  total += current
  return total
}

export function isVideoFile(fileName: string): boolean {
  const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase()
  return VIDEO_EXTENSIONS.has(ext)
}

export function isExtraName(baseName: string): boolean {
  return /(?:预告|花絮|片花|幕后|特辑|访谈|彩蛋|拍摄花絮|制作特辑|精彩片段|抢先看|\bsample\b|\btrailer\b|\bteaser\b|\bfeaturette\b|\bmaking[ ._-]?of\b|\binterview\b|\bbehind[ ._-]?the[ ._-]?scenes\b|\bpv\b)/i.test(
    baseName
  )
}

const RESERVED_NUMBERS = new Set([240, 264, 265, 360, 480, 540, 576, 720, 1080, 1440, 2160, 4320])

function isYearLike(n: number): boolean {
  return n >= 1900 && n <= 2099
}

function isRejectedNumber(n: number): boolean {
  return RESERVED_NUMBERS.has(n) || isYearLike(n)
}

// Noise patterns applied to the title string (case-insensitive, ASCII-boundary aware).
const NOISE_PATTERNS: RegExp[] = [
  /(?<![A-Za-z0-9])(?:19|20)\d{2}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])(?:2160|1440|1080|720|576|540|480|360)[pi](?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])(?:4k|8k|2k|uhd|fhd|hdr10\+?|hdr|sdr|dv|dolby[ ._-]?vision|dovi)(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])[xh][ ._-]?26[45](?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])(?:hevc|avc|av1|vp9|mpeg[ .-]?[24]|xvid|divx|10bit|8bit|hi10p?)(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])(?:bluray|blu-ray|bdrip|brrip|web[ .-]?dl|webrip|web|hdtv|tvrip|dvdrip|dvdscr|hdrip|remux|proper|repack|internal|limited)(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])(?:aac|ac3|eac3|dts(?:-hd)?|truehd|atmos|flac|mp3|opus|ddp?)(?:[ .]?\d(?:\.\d)?)?(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])\d\.\d(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])(?:chs|cht|chi|zho|zh|eng|en|jpn|ja|kor|ko|dual|subbed|dubbed|multi)(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])(?:dvd|bd)(?![A-Za-z0-9])/gi,
  /(?:中英双字|中英字幕|中文字幕|双语字幕|双字字幕|双字|中字|双语|简繁字幕|简体|繁体|简繁|国语|粤语|日语|韩语|英语|多音轨|原盘|国粤双语|内封|内嵌|无删减|未删减|高清|超清|蓝光|高清中字)/g
]

const QUALITY_RES = /(?<![A-Za-z0-9])(?:2160|1440|1080|720|576|540|480|360)[pi](?![A-Za-z0-9])|(?<![A-Za-z0-9])(?:4k|8k|uhd)(?![A-Za-z0-9])/i
const QUALITY_SOURCE = /(?<![A-Za-z0-9])(?:bluray|blu-ray|bdrip|brrip|web[ .-]?dl|webrip|hdtv|dvdrip|hdrip|remux)(?![A-Za-z0-9])/i
const QUALITY_CODEC = /(?<![A-Za-z0-9])(?:[xh][ ._-]?26[45]|hevc|avc|av1|vp9|xvid|divx)(?![A-Za-z0-9])/i

function extractQualityKey(raw: string): string {
  const parts: string[] = []
  const res = raw.match(QUALITY_RES)
  if (res) parts.push(res[0].toLowerCase().replace(/[^a-z0-9]/g, ''))
  const src = raw.match(QUALITY_SOURCE)
  if (src) parts.push(src[0].toLowerCase().replace(/[^a-z0-9]/g, ''))
  const codec = raw.match(QUALITY_CODEC)
  if (codec) parts.push(codec[0].toLowerCase().replace(/[^a-z0-9]/g, ''))
  return parts.join('|')
}

interface BracketParseResult {
  season: number | null
  episode: number | null
  remainder?: string
}

/** Try to interpret the content of a bracket group as season/episode marker. */
function parseBracketContent(content: string): BracketParseResult | null {
  const s = content.trim()
  if (!s) return null
  const se = s.match(/^S(\d{1,2})[ ._-]{0,3}E(\d{1,4})(?:v\d+)?$/i)
  if (se) return { season: parseInt(se[1], 10), episode: parseInt(se[2], 10) }
  const x = s.match(/^(\d{1,2})[xX](\d{1,3})(?:\s|$)/)
  if (x) return { season: parseInt(x[1], 10), episode: parseInt(x[2], 10) }
  const cnSeason = s.match(/^第\s*([0-9一二两三四五六七八九十百千零〇]+)\s*季(?:\s*第?\s*([0-9一二两三四五六七八九十百千零〇]+)\s*[集话話回期])?$/)
  if (cnSeason) {
    const season = chineseToNumber(cnSeason[1])
    const episode = cnSeason[2] ? chineseToNumber(cnSeason[2]) : null
    return { season, episode }
  }
  const cnEp = s.match(/^第\s*([0-9一二两三四五六七八九十百千零〇]+)\s*[集话話回期]$/)
  if (cnEp) return { season: null, episode: chineseToNumber(cnEp[1]) }
  const ep = s.match(/^(?:EP?|E)[ ._-]?(\d{1,4})(?:v\d+)?$/i)
  if (ep) return { season: null, episode: parseInt(ep[1], 10) }
  const cd = s.match(/^(?:CD|Disc|Disk|Part|Pt)[ ._-]?(\d{1,3})$/i)
  if (cd) return { season: null, episode: parseInt(cd[1], 10) }
  const num = s.match(/^(\d{1,4})(?:v\d+)?(?:\s*[集话話回期])?$/)
  if (num) {
    const n = parseInt(num[1], 10)
    if (n > 0 && !isRejectedNumber(n)) return { season: null, episode: n }
  }
  return null
}

function isNoiseBracketContent(content: string): boolean {
  const s = content.trim()
  if (!s) return true
  if (/字幕组|字幕社|压制|制作|发布|招募|论坛|官网|影视|资源|www\.|\.com|\.net|\.org|\.cn|@|[A-Za-z]+(?:TV|Subs?|Team|Group)/i.test(s)) {
    // "影视" / "字幕" may also be a real title; those are handled by the fallback if no other title exists.
    if (!/[\u4e00-\u9fff]{2,}/.test(s.replace(/字幕组|字幕社|字幕|压制|制作|发布|招募|论坛|官网|影视|资源/g, ''))) {
      return true
    }
  }
  // Purely technical content
  let rest = s
  for (const re of NOISE_PATTERNS) {
    rest = rest.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), ' ')
  }
  rest = rest.replace(/[\s._-]+/g, '')
  if (rest === '') return true
  // ASCII-only short identifiers are almost always release groups / tags
  if (/^[A-Za-z0-9@._-]+$/.test(s) && s.length <= 20) return true
  // Typical group names
  if (/^(?:YYeTs|人人影视|TLF|CMCT|WiKi|HDSky|FRDS|CHD|MTeam|OurBits|SSD|SubHD|RARBG|FGT|ETRG|YIFY|NTb|SPARKS|EVO|GECKOS|FUM|KILLERS|LOL|DIMENSION|IMMERSE|BAJSKORV|RMTeam)$/i.test(s)) {
    return true
  }
  return false
}

function cleanTitle(raw: string): string {
  let s = raw
  for (const re of NOISE_PATTERNS) {
    s = s.replace(re, ' ')
  }
  // Strip leftover v2 / version tags
  s = s.replace(/(?<![A-Za-z0-9])v\d+(?![A-Za-z0-9])/gi, ' ')
  // Strip trailing release group: "Title-GROUP" / "Title - GROUP" / "Title@GROUP".
  // Keep hyphenated single-token titles such as "Spider-Man".
  let prev = ''
  while (prev !== s) {
    prev = s
    const m = s.match(/^(.*?)\s*[@-]([A-Za-z][A-Za-z0-9_.]*)\s*$/)
    if (!m) break
    const prefix = m[1]
    if (!prefix.trim()) break
    const hasSeparator = /[\s._-]/.test(prefix.trim())
    const hasCjk = /[\u4e00-\u9fff]/.test(prefix)
    if (!hasSeparator && !hasCjk) break
    s = prefix
  }
  // Replace separators with spaces (keep intra-word hyphens like "Spider-Man")
  s = s.replace(/[._]+/g, ' ')
  s = s.replace(/(?<=[A-Za-z])\s*-\s*(?=[A-Za-z])/g, '\u0001')
  s = s.replace(/\s*-\s*/g, ' ')
  s = s.replace(/\u0001/g, '-')
  s = s.replace(/\s+/g, ' ').trim()
  // Trim leading/trailing separators & stray brackets
  s = s.replace(/^[\s._\-@#]+|[\s._\-@#]+$/g, '')
  return s
}

function normalizeKey(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
}

function firstValidNumberToken(s: string): { index: number; length: number; value: number } | null {
  const re = /(?:^|[\s._\-@])(\d{1,4})(?:v\d+)?(?=$|[\s._\-@])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const value = parseInt(m[1], 10)
    if (value > 0 && !isRejectedNumber(value)) {
      const start = m.index + m[0].indexOf(m[1])
      return { index: start, length: m[1].length, value }
    }
  }
  return null
}

/**
 * Parse a video file name into normalized media info.
 */
export function parseMediaName(fileName: string): ParsedMediaName {
  const normalized = fileName.normalize('NFKC')
  const extIdx = normalized.lastIndexOf('.')
  const baseName = (extIdx > 0 ? normalized.slice(0, extIdx) : normalized).trim()
  const qualityKey = extractQualityKey(baseName)
  const isExtra = isExtraName(baseName)

  let season: number | null = null
  let episode: number | null = null

  // 1. Extract bracket groups; some contain episode markers, others contain the title.
  const bracketTitleCandidates: string[] = []
  let s = baseName.replace(/[[【(（]([^[\]【】()（）]*)[\]】)）]/g, (_all, inner: string) => {
    const parsed = parseBracketContent(inner)
    if (parsed) {
      if (parsed.season != null) season = parsed.season
      if (parsed.episode != null) episode = parsed.episode
      return ' '
    }
    if (isNoiseBracketContent(inner)) return ' '
    const cleaned = cleanTitle(inner)
    if (cleaned) bracketTitleCandidates.push(cleaned)
    return ' '
  })

  // 2. Explicit season/episode markers outside brackets.
  const tryPattern = (re: RegExp, apply: (m: RegExpMatchArray) => void): boolean => {
    const m = s.match(re)
    if (!m) return false
    apply(m)
    s = s.replace(m[0], ' ')
    return true
  }

  // S01E02 / 1x02
  if (episode == null) {
    tryPattern(/S(\d{1,2})[ ._-]{0,3}E(\d{1,4})(?:v\d+)?/i, (m) => {
      season = parseInt(m[1], 10)
      episode = parseInt(m[2], 10)
    })
  }
  if (episode == null) {
    tryPattern(/(?:^|[\s._-])(\d{1,2})[xX](\d{1,3})(?=$|[\s._-])/, (m) => {
      season = parseInt(m[1], 10)
      episode = parseInt(m[2], 10)
    })
  }

  // 第N季
  tryPattern(/第\s*([0-9一二两三四五六七八九十百千零〇]+)\s*季/, (m) => {
    const n = chineseToNumber(m[1])
    if (n != null) season = n
  })
  // Season 2 / S02 (when SxxExx was not used)
  if (season == null) {
    tryPattern(/(?:^|[\s._-])(?:Season|S)[ ._-]?(\d{1,2})(?=$|[\s._-])/i, (m) => {
      season = parseInt(m[1], 10)
    })
  }

  // 第N集 / 第N话 / 第N回 / 第N期
  if (episode == null) {
    tryPattern(/第\s*([0-9一二两三四五六七八九十百千零〇]+)\s*[集话話回期]/, (m) => {
      const n = chineseToNumber(m[1])
      if (n != null) episode = n
    })
  }

  // EP02 / E02 / Ep.02
  if (episode == null) {
    tryPattern(/(?:^|[\s._-])(?:EP|E)[ ._-]?(\d{1,4})(?:v\d+)?(?=$|[\s._-])/i, (m) => {
      episode = parseInt(m[1], 10)
    })
  }
  if (episode == null) {
    // e.g. 剧名EP02 (no separator before EP)
    tryPattern(/EP[ ._-]?(\d{1,4})(?:v\d+)?(?=$|[\s._-])/i, (m) => {
      episode = parseInt(m[1], 10)
    })
  }

  // CD1 / Disc 2 / Part 1
  if (episode == null) {
    tryPattern(/(?:^|[\s._-])(?:CD|Disc|Disk|Part|Pt)[ ._-]?(\d{1,3})(?=$|[\s._-])/i, (m) => {
      episode = parseInt(m[1], 10)
    })
  }

  // 3. Remove noise tokens before looking for bare episode numbers.
  s = cleanTitle(s)

  // 4. Bare episode number: separator-delimited token or trailing digits after CJK.
  if (episode == null) {
    const tok = firstValidNumberToken(s)
    if (tok) {
      // Avoid treating a number at the very start with nothing else as episode (except "02 v2"?); still fine.
      episode = tok.value
      s = (s.slice(0, tok.index) + ' ' + s.slice(tok.index + tok.length)).trim()
    } else {
      const cjkTail = s.match(/(?<=[\u4e00-\u9fff])(\d{1,4})(?:v\d+)?$/)
      if (cjkTail) {
        const value = parseInt(cjkTail[1], 10)
        if (value > 0 && !isRejectedNumber(value)) {
          episode = value
          s = s.slice(0, s.length - cjkTail[0].length)
        }
      }
    }
  }

  // 5. Final title cleanup.
  let displayTitle = cleanTitle(s)
  if (!displayTitle) {
    // Fall back to bracket title candidates (longest first)
    const sorted = [...bracketTitleCandidates].sort((a, b) => b.length - a.length)
    displayTitle = sorted[0] ?? ''
  }
  if (!displayTitle) displayTitle = baseName
  displayTitle = displayTitle.replace(/^[\s._\-@#]+|[\s._\-@#]+$/g, '').trim() || baseName

  let titleKey = normalizeKey(displayTitle)
  if (!titleKey) titleKey = normalizeKey(baseName)

  // Effective season for grouping: episode files without explicit season belong to season 1.
  if (episode != null && season == null) season = 1

  return {
    fileName,
    baseName,
    displayTitle,
    titleKey,
    season,
    episode,
    qualityKey,
    isExtra
  }
}

export function padEpisode(episode: number): string {
  return episode < 100 ? String(episode).padStart(2, '0') : String(episode)
}

/** Human readable playlist title, e.g. "神雕侠侣 第02集" or "神雕侠侣 第2季 第05集". */
export function buildDisplayTitle(info: ParsedMediaName): string {
  if (info.episode == null) return info.displayTitle
  const seasonPart = info.season != null && info.season > 1 ? ` 第${info.season}季` : ''
  return `${info.displayTitle}${seasonPart} 第${padEpisode(info.episode)}集`
}

/** Natural comparison: 2 < 10, case-insensitive, locale aware. */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, ['zh-CN', 'en'], { numeric: true, sensitivity: 'base' })
}

/** Dice-coefficient-like similarity on title keys, used only as a conservative fallback. */
export function titleSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  const longer = a.length >= b.length ? a : b
  const shorter = a.length >= b.length ? b : a
  if (longer.length === 0) return 1
  // Levenshtein distance
  const dp: number[] = Array.from({ length: shorter.length + 1 }, (_, i) => i)
  for (let i = 1; i <= longer.length; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= shorter.length; j++) {
      const temp = dp[j]
      const cost = longer[i - 1] === shorter[j - 1] ? 0 : 1
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
      prev = temp
    }
  }
  return 1 - dp[shorter.length] / longer.length
}
