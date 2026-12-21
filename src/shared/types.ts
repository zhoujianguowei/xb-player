export type PlayMode = 'order' | 'loop' | 'single'

export interface PlaylistItem {
  /** Absolute file path, also used as the unique id */
  path: string
  /** File name, e.g. 神雕侠侣-02.mp4 */
  name: string
  /** Display title, e.g. 神雕侠侣 第02集 */
  title: string
  /** Parsed base title (without episode markers) */
  baseTitle: string
  season: number | null
  episode: number | null
  size: number
  duration: number | null
  addedAt: number
}

export interface ProgressEntry {
  path: string
  position: number
  duration: number
  size: number
  mtimeMs: number
  updatedAt: number
}

export interface Settings {
  // Playback
  autoAddSimilar: boolean
  autoPlayNext: boolean
  playMode: PlayMode
  rememberProgress: boolean
  resumePlayback: boolean
  seekStep: number
  seekLongStep: number
  volumeStep: number
  frameStepWhenPaused: boolean
  speedPresets: number[]
  hwdec: boolean
  // Subtitles
  autoLoadLocalSubtitle: boolean
  subtitleAutoMatch: boolean
  subtitleLanguages: string[]
  subtitleFontSize: number
  subtitleColor: string
  subtitleOutline: number
  subtitlePos: number
  subtitleDelay: number
  // Subtitle provider credentials
  opensubtitlesApiKey: string
  opensubtitlesUsername: string
  opensubtitlesPassword: string
  assrtToken: string
  // Window / misc
  alwaysOnTop: boolean
  screenshotDir: string
  screenshotWithSub: boolean
}

export interface PersistedSession {
  playlist: PlaylistItem[]
  currentPath: string | null
  currentIndex: number
}

export interface PersistedState {
  settings: Settings
  session: PersistedSession
  progress: Record<string, ProgressEntry>
}

export interface SubtitleCandidate {
  id: string
  provider: 'opensubtitles' | 'assrt'
  providerName: string
  title: string
  releaseName?: string
  language: string
  languageLabel: string
  format?: string
  downloadCount?: number
  rating?: number
  uploader?: string
  year?: number | null
  season?: number | null
  episode?: number | null
  subtitleId: string
  fileId?: string
  filename?: string
}

export interface SubtitleSearchQuery {
  title: string
  season?: number | null
  episode?: number | null
  year?: number | null
  type?: 'movie' | 'episode'
  languages: string[]
}

export interface SubtitleSearchResponse {
  candidates: SubtitleCandidate[]
  errors: { provider: string; providerName: string; message: string }[]
  unconfigured: { provider: string; providerName: string }[]
}

export interface SubtitleProviderInfo {
  id: string
  name: string
  configured: boolean
  keyField: 'opensubtitlesApiKey' | 'assrtToken'
  signupUrl: string
  hint: string
}

export interface DownloadedSubtitle {
  /** UTF-8 normalized subtitle file ready for mpv */
  path: string
  name: string
  format: string
  autoLoaded?: boolean
}

export interface LocalSubtitleFile {
  path: string
  name: string
  language: string
  label: string
  format: string
}

export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export interface WindowState {
  maximized: boolean
  fullscreen: boolean
  mini: boolean
  alwaysOnTop: boolean
}

export interface AppInfo {
  version: string
  mpvPath: string
  mpvVersion: string
  platform: string
  defaultScreenshotDir: string
  defaultSubtitleDir: string
}

export type MpvEvent =
  | { type: 'property'; name: string; value: unknown }
  | { type: 'start-file' }
  | { type: 'file-loaded' }
  | { type: 'end-file'; reason: string; error?: string }
  | { type: 'seek' }
  | { type: 'playback-restart' }
  | { type: 'shutdown' }
  | { type: 'process-exit'; code: number | null }
  | { type: 'process-error'; message: string }

export interface MpvTick {
  timePos: number | null
  duration: number | null
}
