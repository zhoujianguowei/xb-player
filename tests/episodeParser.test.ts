import { describe, expect, it } from 'vitest'
import path from 'node:path'
import {
  buildDisplayTitle,
  chineseToNumber,
  isExtraName,
  isVideoFile,
  parseMediaName,
  titleSimilarity
} from '../src/main/playlist/episodeParser'

describe('chineseToNumber', () => {
  it('converts common Chinese numerals', () => {
    expect(chineseToNumber('十二')).toBe(12)
    expect(chineseToNumber('二十')).toBe(20)
    expect(chineseToNumber('一百零五')).toBe(105)
    expect(chineseToNumber('两')).toBe(2)
    expect(chineseToNumber('三十二')).toBe(32)
    expect(chineseToNumber('100')).toBe(100)
    expect(chineseToNumber('abc')).toBeNull()
  })
})

describe('parseMediaName', () => {
  it('parses 神雕侠侣-02.mp4', () => {
    const p = parseMediaName('神雕侠侣-02.mp4')
    expect(p.displayTitle).toBe('神雕侠侣')
    expect(p.episode).toBe(2)
    expect(p.season).toBe(1)
    expect(p.titleKey).toBe('神雕侠侣')
    expect(buildDisplayTitle(p)).toBe('神雕侠侣 第02集')
  })

  it('parses trailing CJK digits without separator', () => {
    const p = parseMediaName('神雕侠侣02.mp4')
    expect(p.displayTitle).toBe('神雕侠侣')
    expect(p.episode).toBe(2)
  })

  it('keeps episodes 2 and 10 distinct', () => {
    expect(parseMediaName('神雕侠侣-02.mp4').episode).toBe(2)
    expect(parseMediaName('神雕侠侣-10.mp4').episode).toBe(10)
  })

  it('parses scene style S01E02 names', () => {
    const p = parseMediaName('Show.Name.S01E02.1080p.WEB-DL.x264-HDSky.mkv')
    expect(p.displayTitle).toBe('Show Name')
    expect(p.titleKey).toBe('showname')
    expect(p.season).toBe(1)
    expect(p.episode).toBe(2)
    expect(p.qualityKey).toBe('1080p|webdl|x264')
  })

  it('gives the same title key to different release groups', () => {
    const a = parseMediaName('Show.Name.S01E02.1080p.WEB-DL.x264-HDSky.mkv')
    const b = parseMediaName('Show.Name.S01E03.1080p.WEB-DL.x264-FRDS.mkv')
    expect(a.titleKey).toBe(b.titleKey)
    expect(b.episode).toBe(3)
  })

  it('does not strip hyphenated single token English titles', () => {
    const p = parseMediaName('Spider-Man.2002.1080p.BluRay.x264.mkv')
    expect(p.displayTitle).toBe('Spider-Man')
    expect(p.episode).toBeNull()
  })

  it('parses bracket style names', () => {
    const p = parseMediaName('[YYeTs][神雕侠侣][第12集][1080p].mp4')
    expect(p.displayTitle).toBe('神雕侠侣')
    expect(p.episode).toBe(12)
  })

  it('parses bracketed numbers', () => {
    const p = parseMediaName('[神雕侠侣][02][1080p].mkv')
    expect(p.displayTitle).toBe('神雕侠侣')
    expect(p.episode).toBe(2)
  })

  it('ignores years and resolutions for movies', () => {
    const p = parseMediaName('流浪地球.2019.1080p.BluRay.x264.mkv')
    expect(p.episode).toBeNull()
    expect(p.titleKey).toBe('流浪地球')
    const q = parseMediaName('流浪地球2.2023.2160p.HDR.mkv')
    expect(q.titleKey).toBe('流浪地球')
    expect(q.episode).toBe(2)
  })

  it('parses seasons and Chinese numerals', () => {
    const p = parseMediaName('庆余年.S02E03.2160p.HDR.mkv')
    expect(p.titleKey).toBe('庆余年')
    expect(p.season).toBe(2)
    expect(p.episode).toBe(3)
    expect(buildDisplayTitle(p)).toBe('庆余年 第2季 第03集')

    const q = parseMediaName('神雕侠侣 第2季 第十二集.mp4')
    expect(q.season).toBe(2)
    expect(q.episode).toBe(12)

    const r = parseMediaName('剧名 第一季 第05集.mp4')
    expect(r.season).toBe(1)
    expect(r.episode).toBe(5)
  })

  it('parses EP / E / CD markers', () => {
    expect(parseMediaName('神雕侠侣.EP05.1080p.mp4').episode).toBe(5)
    expect(parseMediaName('神雕侠侣 E05.mp4').episode).toBe(5)
    expect(parseMediaName('神雕侠侣 EP05.mp4').episode).toBe(5)
    expect(parseMediaName('神雕侠侣EP05.mp4').episode).toBe(5)
    expect(parseMediaName('电影-CD1.avi').episode).toBe(1)
    expect(parseMediaName('电影-CD2.avi').episode).toBe(2)
  })

  it('handles trailing quality tokens after an episode number', () => {
    const p = parseMediaName('神雕侠侣-02-1080p-WEB-DL.mp4')
    expect(p.displayTitle).toBe('神雕侠侣')
    expect(p.episode).toBe(2)
  })

  it('flags extras', () => {
    expect(parseMediaName('神雕侠侣-预告.mp4').isExtra).toBe(true)
    expect(parseMediaName('神雕侠侣-花絮01.mp4').isExtra).toBe(true)
    expect(parseMediaName('神雕侠侣-02.mp4').isExtra).toBe(false)
    expect(isExtraName('Show.S01E02.sample.mkv')).toBe(true)
  })

  it('detects video extensions', () => {
    expect(isVideoFile('a.MKV')).toBe(true)
    expect(isVideoFile('a.rmvb')).toBe(true)
    expect(isVideoFile('a.srt')).toBe(false)
  })

  it('keeps file paths independent', () => {
    const p = parseMediaName(path.basename('/media/tv/神雕侠侣-04.mp4'))
    expect(p.episode).toBe(4)
  })
})

describe('titleSimilarity', () => {
  it('is 1 for equal keys and high for near matches', () => {
    expect(titleSimilarity('神雕侠侣', '神雕侠侣')).toBe(1)
    expect(titleSimilarity('神雕侠侣', '神雕侠侣传')).toBeGreaterThan(0.75)
    expect(titleSimilarity('神雕侠侣', '倚天屠龙记')).toBeLessThan(0.5)
  })
})
