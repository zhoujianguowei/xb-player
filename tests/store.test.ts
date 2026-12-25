import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppStore, createDefaultSettings, sanitizeSettings } from '../src/main/store'

const tmpDirs: string[] = []
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xb-store-'))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('AppStore legacy config cleanup', () => {
  it('purges removed online subtitle fields and persists the cleaned state on load', () => {
    const dir = makeTmpDir()
    const file = path.join(dir, 'state.json')
    fs.writeFileSync(
      file,
      JSON.stringify({
        settings: {
          autoLoadLocalSubtitle: false,
          subtitleAutoMatch: true,
          opensubtitlesApiKey: 'key',
          opensubtitlesUsername: 'user',
          opensubtitlesPassword: 'pass',
          assrtToken: 'token',
          subtitleLanguages: ['zh-cn', 'xx-invalid']
        },
        session: { playlist: [], currentPath: null, currentIndex: 0 },
        progress: {}
      }),
      'utf8'
    )

    const store = new AppStore(dir, dir)
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(saved.settings).not.toHaveProperty('subtitleAutoMatch')
    expect(saved.settings).not.toHaveProperty('opensubtitlesApiKey')
    expect(saved.settings).not.toHaveProperty('opensubtitlesUsername')
    expect(saved.settings).not.toHaveProperty('opensubtitlesPassword')
    expect(saved.settings).not.toHaveProperty('assrtToken')
    expect(saved.settings.autoLoadLocalSubtitle).toBe(false)
    expect(saved.settings.subtitleLanguages).toEqual(['zh-cn'])
    expect(store.settings.subtitleLanguages).toEqual(['zh-cn'])
  })

  it('does not rewrite a state file that contains only current settings', () => {
    const dir = makeTmpDir()
    const file = path.join(dir, 'state.json')
    const defaults = createDefaultSettings(dir)
    const original = JSON.stringify(
      {
        settings: sanitizeSettings(defaults, defaults),
        session: { playlist: [], currentPath: null, currentIndex: 0 },
        progress: {}
      },
      null,
      2
    )
    fs.writeFileSync(file, original, 'utf8')
    const before = fs.statSync(file).mtimeMs
    new AppStore(dir, dir)
    expect(fs.readFileSync(file, 'utf8')).toBe(original)
    expect(fs.statSync(file).mtimeMs).toBe(before)
  })
})
