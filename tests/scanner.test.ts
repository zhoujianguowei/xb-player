import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { scanFolder, scanSiblings } from '../src/main/playlist/scanner'

let dir: string

function touch(name: string, content = 'x') {
  fs.writeFileSync(path.join(dir, name), content)
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-scan-'))
  touch('神雕侠侣-02.mp4')
  touch('神雕侠侣-10.mp4')
  touch('神雕侠侣-03.mp4')
  touch('神雕侠侣-04.mp4')
  touch('神雕侠侣-01.1080p.mp4')
  touch('神雕侠侣-01.720p.mp4')
  touch('神雕侠侣-预告.mp4')
  touch('神雕侠侣-花絮01.mp4')
  touch('神雕侠侣主题曲.mp4')
  touch('神雕侠侣.srt')
  touch('倚天屠龙记-01.mp4')
  touch('倚天屠龙记-02.mp4')
  touch('._神雕侠侣-09.mp4')
})

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('scanSiblings', () => {
  it('collects sibling episodes, sorts naturally and dedupes by episode', async () => {
    const res = await scanSiblings(path.join(dir, '神雕侠侣-02.mp4'))
    expect(res.items.map((i) => i.episode)).toEqual([1, 2, 3, 4, 10])
    expect(res.items.map((i) => i.name)).toEqual([
      '神雕侠侣-01.1080p.mp4',
      '神雕侠侣-02.mp4',
      '神雕侠侣-03.mp4',
      '神雕侠侣-04.mp4',
      '神雕侠侣-10.mp4'
    ])
    expect(res.currentIndex).toBe(1)
    expect(res.items[1].title).toBe('神雕侠侣 第02集')
  })

  it('prefers the duplicate matching the opened file quality', async () => {
    const res = await scanSiblings(path.join(dir, '神雕侠侣-01.720p.mp4'))
    expect(res.items[0].name).toBe('神雕侠侣-01.720p.mp4')
    expect(res.currentIndex).toBe(0)
  })

  it('does not mix different series', async () => {
    const res = await scanSiblings(path.join(dir, '倚天屠龙记-01.mp4'))
    expect(res.items.map((i) => i.name)).toEqual(['倚天屠龙记-01.mp4', '倚天屠龙记-02.mp4'])
  })

  it('returns a single item for non episodic files', async () => {
    const res = await scanSiblings(path.join(dir, '神雕侠侣主题曲.mp4'))
    expect(res.items).toHaveLength(1)
    expect(res.currentIndex).toBe(0)
  })

  it('returns a single item when opening an extra', async () => {
    const res = await scanSiblings(path.join(dir, '神雕侠侣-预告.mp4'))
    expect(res.items).toHaveLength(1)
  })

  it('ignores apple double and non video files', async () => {
    const res = await scanSiblings(path.join(dir, '神雕侠侣-02.mp4'))
    expect(res.items.find((i) => i.name.includes('._'))).toBeUndefined()
    expect(res.items.find((i) => i.name.endsWith('.srt'))).toBeUndefined()
  })
})

describe('scanFolder', () => {
  it('returns all video files sorted naturally', async () => {
    const items = await scanFolder(dir)
    expect(items.map((i) => i.name)).toContain('倚天屠龙记-01.mp4')
    const idx1 = items.findIndex((i) => i.name === '神雕侠侣-02.mp4')
    const idx2 = items.findIndex((i) => i.name === '神雕侠侣-10.mp4')
    expect(idx1).toBeGreaterThanOrEqual(0)
    expect(idx1).toBeLessThan(idx2)
  })
})
