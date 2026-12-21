import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import iconv from 'iconv-lite'
import AdmZip from 'adm-zip'
import { decodeSubtitleBuffer, toUtf8Buffer } from '../src/main/subtitles/encoding'
import { guessLanguageFromSuffix, matchLocalSubtitle, pickBestLocalSubtitle, sortLocalSubtitles } from '../src/main/subtitles/locals'
import { extractSubtitlesFromZip, is7zBuffer, isRarBuffer, isZipBuffer } from '../src/main/subtitles/archive'
import { languageLabel, normalizeLanguage } from '../src/main/subtitles/language'
import { SubtitleService } from '../src/main/subtitles/service'
import { openSubtitlesProvider } from '../src/main/subtitles/providers/opensubtitles'
import { assrtProvider } from '../src/main/subtitles/providers/assrt'
import type { Settings } from '../src/shared/types'
import { createDefaultSettings, sanitizeSettings, AppStore } from '../src/main/store'

const SAMPLE_SRT = '1\n00:00:01,000 --> 00:00:03,000\n你好，世界！\n\n2\n00:00:05,000 --> 00:00:08,000\n神雕侠侣测试字幕\n'
const SAMPLE_SRT_UTF8 = '1\n00:00:01,000 --> 00:00:03,000\n你好，世界！\n'

function baseSettings(patch: Partial<Settings> = {}): Settings {
  return { ...createDefaultSettings('/tmp/pics'), ...patch }
}

function makeZip(files: Record<string, Buffer | string>): Buffer {
  const zip = new AdmZip()
  for (const [name, data] of Object.entries(files)) {
    zip.addFile(name, Buffer.isBuffer(data) ? data : Buffer.from(data))
  }
  return zip.toBuffer()
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('encoding', () => {
  it('decodes UTF-8 (with BOM)', () => {
    const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(SAMPLE_SRT_UTF8, 'utf8')])
    const r = decodeSubtitleBuffer(buf)
    expect(r.encoding).toBe('UTF-8')
    expect(r.text).toBe(SAMPLE_SRT_UTF8)
  })

  it('decodes GBK subtitles', () => {
    const buf = iconv.encode(SAMPLE_SRT, 'gbk')
    const r = decodeSubtitleBuffer(buf)
    expect(r.text).toBe(SAMPLE_SRT)
    expect(r.encoding).toMatch(/GB/i)
  })

  it('decodes UTF-16LE subtitles', () => {
    const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), iconv.encode(SAMPLE_SRT, 'utf16le')])
    const r = decodeSubtitleBuffer(buf)
    expect(r.encoding).toBe('UTF-16LE')
    expect(r.text).toBe(SAMPLE_SRT)
  })

  it('toUtf8Buffer returns clean UTF-8 without BOM', () => {
    const buf = iconv.encode(SAMPLE_SRT, 'gbk')
    const r = toUtf8Buffer(buf)
    expect(r.buffer.toString('utf8')).toBe(SAMPLE_SRT)
    expect(r.buffer[0]).not.toBe(0xef)
  })
})

describe('language helpers', () => {
  it('normalizes common language spellings', () => {
    expect(normalizeLanguage('zh-CN')).toBe('zh-cn')
    expect(normalizeLanguage('chs')).toBe('zh-cn')
    expect(normalizeLanguage('zh-Hans')).toBe('zh-cn')
    expect(normalizeLanguage('cht')).toBe('zh-tw')
    expect(normalizeLanguage('zh-Hant')).toBe('zh-tw')
    expect(normalizeLanguage('eng')).toBe('en')
    expect(normalizeLanguage('jpn')).toBe('ja')
    expect(languageLabel('zh-cn')).toBe('简体中文')
    expect(languageLabel('en')).toBe('英文')
  })
})

describe('local subtitle matching', () => {
  it('matches same-basename subtitles only', () => {
    expect(matchLocalSubtitle('神雕侠侣-02', '神雕侠侣-02.srt')).toBe('')
    expect(matchLocalSubtitle('神雕侠侣-02', '神雕侠侣-02.zh-cn.srt')).toBe('.zh-cn')
    expect(matchLocalSubtitle('神雕侠侣-02', '神雕侠侣-02.chs&eng.ass')).toBe('.chs&eng')
    expect(matchLocalSubtitle('神雕侠侣-02', '神雕侠侣-020.srt')).toBeNull()
    expect(matchLocalSubtitle('神雕侠侣-02', '神雕侠侣-02x.srt')).toBeNull()
    expect(matchLocalSubtitle('神雕侠侣-02', '神雕侠侣-03.srt')).toBeNull()
    expect(matchLocalSubtitle('神雕侠侣-02', '神雕侠侣-02.mp4')).toBeNull()
    expect(matchLocalSubtitle('Movie', 'movie.en.srt')).toBe('.en')
  })

  it('guesses language from suffix', () => {
    expect(guessLanguageFromSuffix('').language).toBe('unknown')
    expect(guessLanguageFromSuffix('.zh-cn').language).toBe('zh-cn')
    expect(guessLanguageFromSuffix('.chs').language).toBe('zh-cn')
    expect(guessLanguageFromSuffix('.cht').language).toBe('zh-tw')
    expect(guessLanguageFromSuffix('.zh-hant').language).toBe('zh-tw')
    expect(guessLanguageFromSuffix('.en').language).toBe('en')
    expect(guessLanguageFromSuffix('.eng').language).toBe('en')
    expect(guessLanguageFromSuffix('.chs&eng').language).toBe('zh-cn')
    expect(guessLanguageFromSuffix('.简体').language).toBe('zh-cn')
    expect(guessLanguageFromSuffix('.unknown').language).toBe('unknown')
  })

  it('sorts and picks preferred subtitle language', () => {
    const files = [
      { path: '/a/movie.en.srt', name: 'movie.en.srt', language: 'en', label: '英文', format: 'srt' },
      { path: '/a/movie.zh-tw.ass', name: 'movie.zh-tw.ass', language: 'zh-tw', label: '繁体中文', format: 'ass' },
      { path: '/a/movie.zh-cn.srt', name: 'movie.zh-cn.srt', language: 'zh-cn', label: '简体中文', format: 'srt' }
    ]
    const sorted = sortLocalSubtitles(files, ['zh-cn', 'zh-tw', 'en'])
    expect(sorted.map((f) => f.language)).toEqual(['zh-cn', 'zh-tw', 'en'])
    expect(pickBestLocalSubtitle(files, ['en', 'zh-cn'])?.language).toBe('en')
    expect(pickBestLocalSubtitle([], ['zh-cn'])).toBeNull()
  })
})

describe('archive handling', () => {
  it('detects archive magic numbers', () => {
    expect(isZipBuffer(makeZip({ 'a.srt': 'x' }))).toBe(true)
    expect(isRarBuffer(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]))).toBe(true)
    expect(is7zBuffer(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))).toBe(true)
  })

  it('extracts subtitle entries from zip, preferring srt/ass', () => {
    const zip = makeZip({
      '__MACOSX/._a.srt': 'junk',
      'readme.txt': 'hello',
      'folder/Movie.zh-cn.ass': '[Script Info]\n',
      'folder/Movie.chs.srt': SAMPLE_SRT_UTF8
    })
    const entries = extractSubtitlesFromZip(zip)
    expect(entries.map((e) => e.name)).toEqual(['Movie.chs.srt', 'Movie.zh-cn.ass'])
    expect(entries[0].format).toBe('srt')
  })
})

describe('SubtitleService', () => {
  it('stores downloaded GBK subtitle as UTF-8 in cache', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-sub-'))
    const svc = new SubtitleService(tmp)
    const res = svc.storeSubtitleBuffer(iconv.encode(SAMPLE_SRT, 'gbk'), 'Movie.zh-cn.srt', 'srt')
    expect(res.format).toBe('srt')
    expect(res.path.startsWith(tmp)).toBe(true)
    expect(fs.readFileSync(res.path, 'utf8')).toBe(SAMPLE_SRT)
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('extracts subtitle from a zip download', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-sub-'))
    const svc = new SubtitleService(tmp)
    const zip = makeZip({ 'a.srt': iconv.encode(SAMPLE_SRT, 'gbk'), 'b.txt': 'x' })
    const res = svc.storeSubtitleBuffer(zip, 'pack.zip', 'zip')
    expect(res.format).toBe('srt')
    expect(res.name).toBe('a.srt')
    expect(fs.readFileSync(res.path, 'utf8')).toBe(SAMPLE_SRT)
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('rejects rar/7z archives with a clear message', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-sub-'))
    const svc = new SubtitleService(tmp)
    expect(() => svc.storeSubtitleBuffer(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0x00]), 'x.rar')).toThrow(/RAR/)
    expect(() => svc.storeSubtitleBuffer(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x00]), 'x.7z')).toThrow(/7z/)
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('loads a local GBK subtitle into UTF-8 cache and discovers siblings', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-sub-'))
    const videoDir = path.join(tmp, 'videos')
    fs.mkdirSync(videoDir)
    const video = path.join(videoDir, '神雕侠侣-02.mp4')
    fs.writeFileSync(video, 'not a real video')
    fs.writeFileSync(path.join(videoDir, '神雕侠侣-02.srt'), iconv.encode(SAMPLE_SRT, 'gbk'))
    fs.writeFileSync(path.join(videoDir, '神雕侠侣-02.en.srt'), SAMPLE_SRT_UTF8)
    fs.writeFileSync(path.join(videoDir, '神雕侠侣-03.srt'), SAMPLE_SRT_UTF8)
    const svc = new SubtitleService(tmp)
    const settings = baseSettings()
    const locals = await svc.findLocalSubtitles(video, settings)
    expect(locals.map((l) => l.name).sort()).toEqual(['神雕侠侣-02.en.srt', '神雕侠侣-02.srt'])
    // The untagged exact-basename subtitle is the default choice and ranks before movie.en.srt
    expect(locals[0].name).toBe('神雕侠侣-02.srt')
    expect(locals[0].language).toBe('unknown')
    const loaded = await svc.loadLocalFile(path.join(videoDir, '神雕侠侣-02.srt'))
    expect(fs.readFileSync(loaded.path, 'utf8')).toBe(SAMPLE_SRT)
    fs.rmSync(tmp, { recursive: true, force: true })
  })
})

describe('OpenSubtitles provider', () => {
  it('searches and maps candidates', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init })
        return new Response(
          JSON.stringify({
            data: [
              {
                id: '1',
                attributes: {
                  subtitle_id: '123',
                  language: 'zh-cn',
                  download_count: 999,
                  release: 'Show.S01E02.1080p.WEB-DL',
                  uploader: { name: 'uploader1' },
                  feature_details: { title: '神雕侠侣', year: 2024, season_number: 1, episode_number: 2 },
                  files: [{ file_id: 456, file_name: 'Show.S01E02.zh-cn.srt' }]
                }
              }
            ]
          }),
          { status: 200 }
        )
      })
    )
    const settings = baseSettings({ opensubtitlesApiKey: 'KEY123' })
    const list = await openSubtitlesProvider.search(
      { title: '神雕侠侣', season: 1, episode: 2, languages: ['zh-cn', 'en'], type: 'episode' },
      settings
    )
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      provider: 'opensubtitles',
      language: 'zh-cn',
      languageLabel: '简体中文',
      format: 'srt',
      downloadCount: 999,
      fileId: '456',
      subtitleId: '123',
      season: 1,
      episode: 2,
      year: 2024
    })
    const url = new URL(calls[0].url)
    expect(url.origin + url.pathname).toBe('https://api.opensubtitles.com/api/v1/subtitles')
    expect(url.searchParams.get('query')).toBe('神雕侠侣')
    expect(url.searchParams.get('season_number')).toBe('1')
    expect(url.searchParams.get('episode_number')).toBe('2')
    expect(url.searchParams.get('type')).toBe('episode')
    expect(url.searchParams.get('languages')).toBe('zh-cn,en')
    expect((calls[0].init?.headers as Record<string, string>)['Api-Key']).toBe('KEY123')
  })

  it('maps HTTP 403 to a friendly error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'Invalid Api-Key' }), { status: 403 })))
    const settings = baseSettings({ opensubtitlesApiKey: 'BAD' })
    await expect(openSubtitlesProvider.search({ title: 'x', languages: ['en'] }, settings)).rejects.toThrow(/API Key/)
  })

  it('downloads subtitle through link', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(String(url))
        if (String(url).includes('/download')) {
          return new Response(JSON.stringify({ link: 'https://dl.example/file.srt', file_name: 'Movie.zh-cn.srt' }), { status: 200 })
        }
        return new Response(Buffer.from(SAMPLE_SRT_UTF8), { status: 200 })
      })
    )
    const settings = baseSettings({ opensubtitlesApiKey: 'KEY' })
    const res = await openSubtitlesProvider.download(
      {
        id: 'opensubtitles:123:456',
        provider: 'opensubtitles',
        providerName: 'OpenSubtitles',
        title: 'Movie',
        language: 'zh-cn',
        languageLabel: '简体中文',
        subtitleId: '123',
        fileId: '456'
      },
      settings
    )
    expect(res.filename).toBe('Movie.zh-cn.srt')
    expect(res.buffer.toString('utf8')).toBe(SAMPLE_SRT_UTF8)
    expect(calls[1]).toBe('https://dl.example/file.srt')
  })
})

describe('Assrt provider', () => {
  it('searches and maps candidates', async () => {
    const calls: Array<{ url: string }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push({ url: String(url) })
        return new Response(
          JSON.stringify({
            status: 0,
            sub: {
              subs: [
                {
                  id: 594897,
                  native_name: '神雕侠侣 第02集/Return of the Condor Heroes',
                  videoname: '神雕侠侣.S01E02.1080p',
                  subtype: 'Subrip(srt)',
                  vote_score: 12,
                  release_site: '人人影视',
                  lang: { desc: '简 双语', langlist: { langchs: true, langeng: true } }
                }
              ]
            }
          }),
          { status: 200 }
        )
      })
    )
    const settings = baseSettings({ assrtToken: 'TOK' })
    const list = await assrtProvider.search({ title: '神雕侠侣', season: 1, episode: 2, languages: ['zh-cn'] }, settings)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      provider: 'assrt',
      subtitleId: '594897',
      title: '神雕侠侣 第02集',
      language: 'zh-cn',
      format: 'srt',
      releaseName: '神雕侠侣.S01E02.1080p',
      uploader: '人人影视',
      rating: 12
    })
    const url = new URL(calls[0].url)
    expect(url.host).toBe('api.assrt.net')
    expect(url.pathname).toBe('/v1/sub/search')
    expect(url.searchParams.get('token')).toBe('TOK')
    expect(url.searchParams.get('q')).toBe('神雕侠侣 S01E02')
    expect(url.searchParams.get('no_muxer')).toBe('1')
  })

  it('maps API error codes to friendly messages', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 20001 }), { status: 200 })))
    const settings = baseSettings({ assrtToken: 'BAD' })
    await expect(assrtProvider.search({ title: '神雕侠侣', languages: ['zh-cn'] }, settings)).rejects.toThrow(/Token/)
  })

  it('downloads direct subtitle from filelist', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/v1/sub/detail')) {
          return new Response(
            JSON.stringify({
              status: 0,
              sub: {
                subs: [
                  {
                    id: 602333,
                    subtype: 'Subrip(srt)',
                    filelist: [
                      { f: 'movie.en.srt', url: 'http://file0.assrt.net/onthefly/1/movie.en.srt?x=1' },
                      { f: 'movie.zh-cn.srt', url: 'http://file0.assrt.net/onthefly/1/movie.zh-cn.srt?x=1' }
                    ]
                  }
                ]
              }
            }),
            { status: 200 }
          )
        }
        return new Response(Buffer.from(SAMPLE_SRT_UTF8), { status: 200 })
      })
    )
    const settings = baseSettings({ assrtToken: 'TOK' })
    const res = await assrtProvider.download(
      {
        id: 'assrt:602333',
        provider: 'assrt',
        providerName: 'Assrt',
        title: '神雕侠侣',
        language: 'zh-cn',
        languageLabel: '简体中文',
        subtitleId: '602333'
      },
      settings
    )
    expect(res.buffer.toString('utf8')).toBe(SAMPLE_SRT_UTF8)
    // prefers srt/ass sorted entry (first .en.srt in our priority sort since both srt)
    expect(res.filename).toMatch(/^movie\.(en|zh-cn)\.srt$/)
  })
})

describe('SubtitleService.search aggregation', () => {
  it('reports unconfigured providers and aggregates configured ones', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-sub-'))
    const svc = new SubtitleService(tmp)
    const settings = baseSettings()
    const empty = await svc.search({ title: 'x', languages: ['zh-cn'] }, settings)
    expect(empty.candidates).toHaveLength(0)
    expect(empty.unconfigured.map((u) => u.provider).sort()).toEqual(['assrt', 'opensubtitles'])

    const info = svc.providerInfos(baseSettings({ assrtToken: 'T' }))
    expect(info.find((i) => i.id === 'assrt')?.configured).toBe(true)
    expect(info.find((i) => i.id === 'opensubtitles')?.configured).toBe(false)
    fs.rmSync(tmp, { recursive: true, force: true })
  })
})

describe('AppStore persistence', () => {
  it('sanitizes settings, session and progress', () => {
    const defaults = createDefaultSettings('/tmp/pics')
    const s = sanitizeSettings({ seekStep: 999, volumeStep: -5, subtitleColor: 'red', speedPresets: [10, 0.1, 1.5], subtitleLanguages: ['xx', 'en'] }, defaults)
    expect(s.seekStep).toBe(120)
    expect(s.volumeStep).toBe(1)
    expect(s.subtitleColor).toBe('#FFFFFF')
    expect(s.speedPresets).toEqual([4, 0.25, 1.5])
    expect(s.subtitleLanguages).toEqual(['en'])
  })

  it('persists and reloads state', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-store-'))
    const store = new AppStore(tmp, '/tmp/pics')
    store.updateSettings({ seekStep: 10, autoAddSimilar: false })
    store.saveSession({
      playlist: [
        { path: '/v/神雕侠侣-02.mp4', name: '神雕侠侣-02.mp4', title: '神雕侠侣 第02集', baseTitle: '神雕侠侣', season: 1, episode: 2, size: 100, duration: 40, addedAt: 1 }
      ],
      currentPath: '/v/神雕侠侣-02.mp4',
      currentIndex: 0
    })
    store.setProgress({ path: '/v/神雕侠侣-02.mp4', position: 12.5, duration: 40, size: 100, mtimeMs: 1 })
    store.flush()
    const store2 = new AppStore(tmp, '/tmp/pics')
    expect(store2.settings.seekStep).toBe(10)
    expect(store2.settings.autoAddSimilar).toBe(false)
    expect(store2.getState().session.playlist[0].title).toBe('神雕侠侣 第02集')
    expect(store2.getState().progress['/v/神雕侠侣-02.mp4'].position).toBe(12.5)
    store2.clearProgress('/v/神雕侠侣-02.mp4')
    expect(store2.getState().progress['/v/神雕侠侣-02.mp4']).toBeUndefined()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
})
