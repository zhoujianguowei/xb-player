import fs from 'node:fs'
import path from 'node:path'
import type { PersistedSession, PersistedState, PlayMode, ProgressEntry, Settings } from '../shared/types'

export const ALLOWED_SUBTITLE_LANGUAGES = ['zh-cn', 'zh-tw', 'en'] as const
const MAX_PROGRESS_ENTRIES = 200
const MAX_PLAYLIST_ITEMS = 2000

export function createDefaultSettings(picturesDir: string): Settings {
  return {
    autoAddSimilar: true,
    autoPlayNext: true,
    playMode: 'order',
    rememberProgress: true,
    resumePlayback: true,
    seekStep: 5,
    seekLongStep: 30,
    volumeStep: 5,
    frameStepWhenPaused: false,
    speedPresets: [1, 1.5, 2],
    hwdec: true,
    autoLoadLocalSubtitle: true,
    subtitleLanguages: ['zh-cn', 'zh-tw', 'en'],
    subtitleFontSize: 48,
    subtitleColor: '#FFFFFF',
    subtitleOutline: 2,
    subtitlePos: 95,
    subtitleDelay: 0,
    alwaysOnTop: false,
    screenshotDir: path.join(picturesDir, '小白影音'),
    screenshotWithSub: true
  }
}

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback
  return Math.min(max, Math.max(min, n))
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)

function sanitizePlayMode(v: unknown): PlayMode {
  return v === 'loop' || v === 'single' || v === 'order' ? v : 'order'
}

export function sanitizeSettings(raw: Partial<Settings> | undefined, defaults: Settings): Settings {
  const r = raw ?? {}
  const presetsRaw = Array.isArray(r.speedPresets) ? r.speedPresets : defaults.speedPresets
  const presets = [0, 1, 2].map((i) => clamp(presetsRaw[i], 0.25, 4, defaults.speedPresets[i]))
  const langsRaw = Array.isArray(r.subtitleLanguages) ? r.subtitleLanguages : defaults.subtitleLanguages
  const langs = langsRaw.filter((l): l is string => typeof l === 'string' && (ALLOWED_SUBTITLE_LANGUAGES as readonly string[]).includes(l))
  const color = /^#[0-9a-fA-F]{6}$/.test(str(r.subtitleColor)) ? str(r.subtitleColor).toUpperCase() : defaults.subtitleColor

  const out: Settings = {
    autoAddSimilar: bool(r.autoAddSimilar, defaults.autoAddSimilar),
    autoPlayNext: bool(r.autoPlayNext, defaults.autoPlayNext),
    playMode: sanitizePlayMode(r.playMode),
    rememberProgress: bool(r.rememberProgress, defaults.rememberProgress),
    resumePlayback: bool(r.resumePlayback, defaults.resumePlayback),
    seekStep: Math.round(clamp(r.seekStep, 1, 120, defaults.seekStep)),
    seekLongStep: Math.round(clamp(r.seekLongStep, 5, 600, defaults.seekLongStep)),
    volumeStep: Math.round(clamp(r.volumeStep, 1, 20, defaults.volumeStep)),
    frameStepWhenPaused: bool(r.frameStepWhenPaused, defaults.frameStepWhenPaused),
    speedPresets: presets,
    hwdec: bool(r.hwdec, defaults.hwdec),
    autoLoadLocalSubtitle: bool(r.autoLoadLocalSubtitle, defaults.autoLoadLocalSubtitle),
    subtitleLanguages: langs.length ? [...new Set(langs)] : defaults.subtitleLanguages,
    subtitleFontSize: clamp(r.subtitleFontSize, 16, 128, defaults.subtitleFontSize),
    subtitleColor: color,
    subtitleOutline: clamp(r.subtitleOutline, 0, 10, defaults.subtitleOutline),
    subtitlePos: clamp(r.subtitlePos, 0, 100, defaults.subtitlePos),
    subtitleDelay: clamp(r.subtitleDelay, -60, 60, defaults.subtitleDelay),
    alwaysOnTop: bool(r.alwaysOnTop, defaults.alwaysOnTop),
    screenshotDir: str(r.screenshotDir, defaults.screenshotDir).trim() || defaults.screenshotDir,
    screenshotWithSub: bool(r.screenshotWithSub, defaults.screenshotWithSub)
  }
  return out
}

function sanitizeSession(raw: unknown): PersistedSession {
  const empty: PersistedSession = { playlist: [], currentPath: null, currentIndex: 0 }
  if (!raw || typeof raw !== 'object') return empty
  const r = raw as Partial<PersistedSession>
  const playlist = Array.isArray(r.playlist)
    ? r.playlist
        .filter((it): it is NonNullable<typeof it> => !!it && typeof it === 'object' && typeof (it as { path?: unknown }).path === 'string')
        .slice(0, MAX_PLAYLIST_ITEMS)
        .map((it) => ({
          path: String(it.path),
          name: typeof it.name === 'string' ? it.name : path.basename(String(it.path)),
          title: typeof it.title === 'string' ? it.title : path.basename(String(it.path)),
          baseTitle: typeof it.baseTitle === 'string' ? it.baseTitle : '',
          season: typeof it.season === 'number' ? it.season : null,
          episode: typeof it.episode === 'number' ? it.episode : null,
          size: typeof it.size === 'number' && Number.isFinite(it.size) ? it.size : 0,
          duration: typeof it.duration === 'number' && Number.isFinite(it.duration) ? it.duration : null,
          addedAt: typeof it.addedAt === 'number' ? it.addedAt : 0
        }))
    : []
  let currentIndex = typeof r.currentIndex === 'number' && Number.isInteger(r.currentIndex) ? r.currentIndex : 0
  if (currentIndex < 0 || currentIndex >= playlist.length) currentIndex = 0
  const currentPath = typeof r.currentPath === 'string' ? r.currentPath : playlist[currentIndex]?.path ?? null
  return { playlist, currentPath, currentIndex }
}

function sanitizeProgress(raw: unknown): Record<string, ProgressEntry> {
  const out: Record<string, ProgressEntry> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue
    const v = val as Partial<ProgressEntry>
    if (typeof key !== 'string' || !key) continue
    const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : 0)
    out[key] = {
      path: key,
      position: num(v.position),
      duration: num(v.duration),
      size: num(v.size),
      mtimeMs: num(v.mtimeMs),
      updatedAt: num(v.updatedAt)
    }
  }
  return out
}

export class AppStore {
  readonly filePath: string
  private state: PersistedState
  private saveTimer: NodeJS.Timeout | null = null

  constructor(userDataDir: string, picturesDir: string) {
    this.filePath = path.join(userDataDir, 'state.json')
    const defaults = createDefaultSettings(picturesDir)
    this.state = {
      settings: defaults,
      session: { playlist: [], currentPath: null, currentIndex: 0 },
      progress: {}
    }
    this.load(defaults)
  }

  private load(defaults: Settings): void {
    try {
      if (!fs.existsSync(this.filePath)) return
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedState>
      const settings = sanitizeSettings(raw.settings, defaults)
      this.state = {
        settings,
        session: sanitizeSession(raw.session),
        progress: sanitizeProgress(raw.progress)
      }
      // Rewrite the file immediately if it still contains legacy/unknown keys
      // (e.g. removed online subtitle search configuration), so stale fields are
      // purged instead of being carried forward forever.
      const rawSettings =
        raw.settings && typeof raw.settings === 'object' ? (raw.settings as unknown as Record<string, unknown>) : null
      const hasStaleSettings = !!rawSettings && Object.keys(rawSettings).some((key) => !(key in settings))
      const hasStaleRoot = Object.keys(raw as Record<string, unknown>).some((key) => !['settings', 'session', 'progress'].includes(key))
      if (hasStaleSettings || hasStaleRoot) this.flush()
    } catch (err) {
      console.error('[store] failed to load state:', err)
    }
  }

  getState(): PersistedState {
    return this.state
  }

  get settings(): Settings {
    return this.state.settings
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.state.settings = sanitizeSettings({ ...this.state.settings, ...patch }, this.state.settings)
    this.scheduleSave()
    return this.state.settings
  }

  saveSession(session: PersistedSession): void {
    this.state.session = sanitizeSession(session)
    this.scheduleSave()
  }

  setProgress(entry: { path: string; position: number; duration: number; size: number; mtimeMs: number }): void {
    if (!this.state.settings.rememberProgress) return
    if (typeof entry.path !== 'string' || !entry.path) return
    const clean: ProgressEntry = {
      path: entry.path,
      position: Math.max(0, Number.isFinite(entry.position) ? entry.position : 0),
      duration: Math.max(0, Number.isFinite(entry.duration) ? entry.duration : 0),
      size: Number.isFinite(entry.size) ? entry.size : 0,
      mtimeMs: Number.isFinite(entry.mtimeMs) ? entry.mtimeMs : 0,
      updatedAt: Date.now()
    }
    this.state.progress[clean.path] = clean
    // prune oldest entries
    const keys = Object.keys(this.state.progress)
    if (keys.length > MAX_PROGRESS_ENTRIES) {
      keys
        .sort((a, b) => this.state.progress[a].updatedAt - this.state.progress[b].updatedAt)
        .slice(0, keys.length - MAX_PROGRESS_ENTRIES)
        .forEach((k) => delete this.state.progress[k])
    }
    this.scheduleSave()
  }

  clearProgress(filePath: string): void {
    if (filePath in this.state.progress) {
      delete this.state.progress[filePath]
      this.scheduleSave()
    }
  }

  clearAllProgress(): void {
    this.state.progress = {}
    this.scheduleSave()
  }

  private scheduleSave(): void {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.flush()
    }, 250)
  }

  /** Synchronously persist current state. */
  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const tmp = `${this.filePath}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(this.state), 'utf8')
      fs.renameSync(tmp, this.filePath)
    } catch (err) {
      console.error('[store] failed to save state:', err)
    }
  }
}
