import AdmZip from 'adm-zip'

export const SUBTITLE_EXTENSIONS = ['srt', 'ass', 'ssa', 'vtt', 'sub', 'idx', 'sup'] as const

export function isSubtitleExt(fileName: string): boolean {
  const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase()
  return (SUBTITLE_EXTENSIONS as readonly string[]).includes(ext)
}

export function subtitleFormat(fileName: string): string {
  const idx = fileName.lastIndexOf('.')
  return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : ''
}

export function isZipBuffer(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)
}

export function isRarBuffer(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x52 && buf[1] === 0x61 && buf[2] === 0x72 && buf[3] === 0x21
}

export function is7zBuffer(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x37 && buf[1] === 0x7a && buf[2] === 0xbc && buf[3] === 0xaf
}

const FORMAT_PRIORITY: Record<string, number> = { srt: 0, ass: 1, ssa: 2, vtt: 3, sub: 4, idx: 5, sup: 6 }

export interface ExtractedSubtitle {
  name: string
  buffer: Buffer
  format: string
}

/** Extract subtitle files from a zip archive, best candidates first. */
export function extractSubtitlesFromZip(zipBuffer: Buffer): ExtractedSubtitle[] {
  let zip: AdmZip
  try {
    zip = new AdmZip(zipBuffer)
  } catch (err) {
    throw new Error(`无法解压字幕压缩包：${(err as Error).message}`)
  }
  const out: ExtractedSubtitle[] = []
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue
    const name = entry.entryName
    // Skip macOS resource forks and hidden files
    if (/(^|\/)__MACOSX\//.test(name) || /(^|\/)\._/.test(name)) continue
    if (/\.(txt|nfo|url|jpg|jpeg|png|gif)$/i.test(name)) continue
    if (!isSubtitleExt(name)) continue
    try {
      const data = entry.getData()
      if (data.length === 0) continue
      out.push({ name: name.split('/').pop() ?? name, buffer: data, format: subtitleFormat(name) })
    } catch {
      // ignore corrupted entry
    }
  }
  out.sort((a, b) => {
    const pa = FORMAT_PRIORITY[a.format] ?? 9
    const pb = FORMAT_PRIORITY[b.format] ?? 9
    if (pa !== pb) return pa - pb
    return b.buffer.length - a.buffer.length
  })
  return out
}
