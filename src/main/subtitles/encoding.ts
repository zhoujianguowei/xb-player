import chardet from 'chardet'
import iconv from 'iconv-lite'

export interface DecodedSubtitle {
  text: string
  encoding: string
}

const FALLBACK_ENCODINGS = ['GB18030', 'BIG5', 'Shift_JIS', 'EUC-KR', 'Windows-1252']

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function tryDecode(buf: Uint8Array, enc: string): string | null {
  try {
    if (!iconv.encodingExists(enc)) return null
    return iconv.decode(Buffer.from(buf), enc)
  } catch {
    return null
  }
}

/**
 * Decode a subtitle buffer of unknown encoding into text.
 * Handles BOM, UTF-8, UTF-16 and falls back to statistical detection (GBK/Big5/...).
 */
export function decodeSubtitleBuffer(input: Buffer | Uint8Array): DecodedSubtitle {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input)

  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: stripBom(buf.subarray(3).toString('utf8')), encoding: 'UTF-8' }
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: stripBom(iconv.decode(buf.subarray(2), 'utf16le')), encoding: 'UTF-16LE' }
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { text: stripBom(iconv.decode(buf.subarray(2), 'utf16be')), encoding: 'UTF-16BE' }
  }

  // Strict UTF-8 validation: if the buffer decodes cleanly it is almost certainly UTF-8.
  const utf8 = buf.toString('utf8')
  if (!utf8.includes('\uFFFD')) {
    return { text: stripBom(utf8), encoding: 'UTF-8' }
  }

  const detected = chardet.detect(buf)
  const tried: string[] = []
  const candidates: string[] = []
  if (detected) {
    const d = String(detected)
    if (/^gb/i.test(d)) candidates.push('GB18030')
    else candidates.push(d)
  }
  candidates.push(...FALLBACK_ENCODINGS)

  for (const enc of candidates) {
    if (tried.includes(enc.toLowerCase())) continue
    tried.push(enc.toLowerCase())
    const text = tryDecode(buf, enc)
    if (text == null) continue
    // Accept the first candidate that doesn't produce replacement characters.
    if (!text.includes('\uFFFD')) return { text: stripBom(text), encoding: enc }
  }

  // Last resort: detected encoding even with minor replacement characters.
  if (detected) {
    const text = tryDecode(buf, /^gb/i.test(String(detected)) ? 'GB18030' : String(detected))
    if (text != null) return { text: stripBom(text), encoding: String(detected) }
  }
  return { text: stripBom(utf8), encoding: 'UTF-8' }
}

/** Decode to text and re-encode as clean UTF-8 (no BOM). */
export function toUtf8Buffer(input: Buffer | Uint8Array): { buffer: Buffer; encoding: string } {
  const { text, encoding } = decodeSubtitleBuffer(input)
  return { buffer: Buffer.from(stripBom(text), 'utf8'), encoding }
}
