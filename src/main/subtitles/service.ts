import fs from 'node:fs'
import path from 'node:path'
import type {
  DownloadedSubtitle,
  LocalSubtitleFile,
  Settings,
  SubtitleCandidate,
  SubtitleProviderInfo,
  SubtitleSearchQuery,
  SubtitleSearchResponse
} from '../../shared/types'
import {
  extractSubtitlesFromZip,
  is7zBuffer,
  isRarBuffer,
  isSubtitleExt,
  isZipBuffer,
  subtitleFormat,
  type ExtractedSubtitle
} from './archive'
import { toUtf8Buffer } from './encoding'
import { guessLanguageFromSuffix, matchLocalSubtitle, sortLocalSubtitles } from './locals'
import { languagePreferenceScore } from './language'
import { assrtProvider } from './providers/assrt'
import { openSubtitlesProvider } from './providers/opensubtitles'
import type { SubtitleProvider } from './providers/types'

const TEXT_FORMATS = new Set(['srt', 'ass', 'ssa', 'vtt', 'sub'])
const RAW_FORMATS = new Set(['idx', 'sup'])

function sanitizeFileName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

export class SubtitleService {
  private readonly cacheDir: string
  private readonly providers: SubtitleProvider[] = [openSubtitlesProvider, assrtProvider]
  private seq = 0

  constructor(userDataDir: string) {
    this.cacheDir = path.join(userDataDir, 'subtitle-cache')
    fs.mkdirSync(this.cacheDir, { recursive: true })
  }

  providerInfos(settings: Settings): SubtitleProviderInfo[] {
    return this.providers.map((p) => ({
      id: p.id,
      name: p.name,
      configured: p.isConfigured(settings),
      keyField: p.keyField,
      signupUrl: p.signupUrl,
      hint: p.hint
    }))
  }

  async search(query: SubtitleSearchQuery, settings: Settings): Promise<SubtitleSearchResponse> {
    const response: SubtitleSearchResponse = { candidates: [], errors: [], unconfigured: [] }
    const active: SubtitleProvider[] = []
    for (const p of this.providers) {
      if (p.isConfigured(settings)) active.push(p)
      else response.unconfigured.push({ provider: p.id, providerName: p.name })
    }
    const results = await Promise.allSettled(active.map((p) => p.search(query, settings)))
    results.forEach((r, i) => {
      const p = active[i]
      if (r.status === 'fulfilled') response.candidates.push(...r.value)
      else {
        response.errors.push({
          provider: p.id,
          providerName: p.name,
          message: r.reason instanceof Error ? r.reason.message : String(r.reason)
        })
      }
    })

    const preferred = settings.subtitleLanguages
    response.candidates.sort((a, b) => {
      const la = languagePreferenceScore(a.language, preferred)
      const lb = languagePreferenceScore(b.language, preferred)
      if (la !== lb) return la - lb
      if (query.episode != null) {
        const ma = a.episode === query.episode ? 0 : a.episode == null ? 1 : 2
        const mb = b.episode === query.episode ? 0 : b.episode == null ? 1 : 2
        if (ma !== mb) return ma - mb
      }
      const da = a.downloadCount ?? 0
      const db = b.downloadCount ?? 0
      if (da !== db) return db - da
      return a.title.localeCompare(b.title, 'zh-CN')
    })
    return response
  }

  async download(candidate: SubtitleCandidate, settings: Settings): Promise<DownloadedSubtitle> {
    const provider = this.providers.find((p) => p.id === candidate.provider)
    if (!provider) throw new Error('未知的字幕来源')
    if (!provider.isConfigured(settings)) throw new Error(`${provider.name} 尚未配置，请先在设置中填写密钥`)
    const raw = await provider.download(candidate, settings)
    return this.storeSubtitleBuffer(raw.buffer, raw.filename, raw.format)
  }

  async findLocalSubtitles(videoPath: string, settings: Settings): Promise<LocalSubtitleFile[]> {
    const dir = path.dirname(videoPath)
    const videoBase = path.basename(videoPath, path.extname(videoPath))
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      return []
    }
    const files: LocalSubtitleFile[] = []
    for (const ent of entries) {
      if (!ent.isFile() && !ent.isSymbolicLink()) continue
      const name = ent.name
      if (name.startsWith('._')) continue
      const remainder = matchLocalSubtitle(videoBase, name)
      if (remainder === null) continue
      const { language, label } = guessLanguageFromSuffix(remainder)
      files.push({
        path: path.join(dir, name),
        name,
        language,
        label,
        format: subtitleFormat(name)
      })
    }
    return sortLocalSubtitles(files, settings.subtitleLanguages)
  }

  async loadLocalFile(filePath: string): Promise<DownloadedSubtitle> {
    const abs = path.resolve(filePath)
    const name = path.basename(abs)
    const format = subtitleFormat(name)
    if (!isSubtitleExt(name)) throw new Error('不是支持的字幕文件格式')

    if (format === 'idx' || format === 'sup') {
      return { path: abs, name, format }
    }
    if (format === 'sub') {
      // VobSub pair: pass the .idx file so mpv loads both parts from the original folder.
      const dir = path.dirname(abs)
      const stem = name.slice(0, name.length - 4)
      let siblings: string[] = []
      try {
        siblings = await fs.promises.readdir(dir)
      } catch {
        // ignore
      }
      const idxName = siblings.find((n) => n.toLowerCase() === `${stem}.idx`.toLowerCase())
      if (idxName) return { path: path.join(dir, idxName), name, format: 'idx' }
    }
    const buffer = await fs.promises.readFile(abs)
    return this.writeUtf8Subtitle(buffer, name, format)
  }

  /** Accept raw downloaded bytes (subtitle file or archive) and store a UTF-8 ready-to-use copy. */
  storeSubtitleBuffer(input: Buffer, originalName: string, formatHint?: string): DownloadedSubtitle {
    let buffer = input
    let name = originalName
    let format = formatHint && formatHint.trim() ? formatHint.toLowerCase() : subtitleFormat(name)

    if (isZipBuffer(buffer)) {
      const entries = extractSubtitlesFromZip(buffer)
      if (!entries.length) throw new Error('压缩包中没有找到字幕文件')
      const pair = findVobSubPair(entries)
      if (pair) return this.writeRawPair(pair.idx, pair.sub)
      const best = entries[0]
      buffer = best.buffer
      name = best.name
      format = best.format
    } else if (isRarBuffer(buffer)) {
      throw new Error('该字幕为 RAR 压缩包，暂不支持自动解压，请前往字幕站手动下载')
    } else if (is7zBuffer(buffer)) {
      throw new Error('该字幕为 7z 压缩包，暂不支持自动解压，请前往字幕站手动下载')
    }

    if (RAW_FORMATS.has(format)) {
      const safe = sanitizeFileName(name.replace(/\.[^.]+$/, '')) || 'subtitle'
      const dest = this.nextCachePath(`${safe}.${format}`)
      fs.writeFileSync(dest, buffer)
      return { path: dest, name, format }
    }
    return this.writeUtf8Subtitle(buffer, name, TEXT_FORMATS.has(format) ? format : format || 'srt')
  }

  private writeUtf8Subtitle(buffer: Buffer, name: string, format: string): DownloadedSubtitle {
    const ext = TEXT_FORMATS.has(format) ? format : 'srt'
    const { buffer: utf8 } = toUtf8Buffer(buffer)
    const safe = sanitizeFileName(name.replace(/\.[^.]+$/, '')) || 'subtitle'
    const dest = this.nextCachePath(`${safe}.${ext}`)
    fs.writeFileSync(dest, utf8)
    return { path: dest, name, format: ext }
  }

  private writeRawPair(idx: ExtractedSubtitle, sub: ExtractedSubtitle): DownloadedSubtitle {
    const safe = sanitizeFileName(idx.name.replace(/\.[^.]+$/, '')) || 'subtitle'
    const idxDest = this.nextCachePath(`${safe}.idx`)
    const subDest = idxDest.slice(0, idxDest.length - 4) + '.sub'
    fs.writeFileSync(idxDest, idx.buffer)
    fs.writeFileSync(subDest, sub.buffer)
    return { path: idxDest, name: idx.name, format: 'idx' }
  }

  private nextCachePath(fileName: string): string {
    this.seq++
    return path.join(this.cacheDir, `${Date.now()}-${this.seq}-${fileName}`)
  }
}

function findVobSubPair(entries: ExtractedSubtitle[]): { idx: ExtractedSubtitle; sub: ExtractedSubtitle } | null {
  const textPreferred = entries.some((e) => ['srt', 'ass', 'ssa', 'vtt'].includes(e.format))
  if (textPreferred) return null
  const idx = entries.find((e) => e.format === 'idx')
  if (!idx) return null
  const stem = idx.name.replace(/\.idx$/i, '').toLowerCase()
  const sub = entries.find((e) => e.format === 'sub' && e.name.replace(/\.sub$/i, '').toLowerCase() === stem)
  if (!sub) return null
  return { idx, sub }
}
