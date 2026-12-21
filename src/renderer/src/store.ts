import { create } from 'zustand'
import type {
  AppInfo,
  DownloadedSubtitle,
  LocalSubtitleFile,
  MpvEvent,
  MpvTick,
  PlayMode,
  PlaylistItem,
  ProgressEntry,
  Settings,
  SubtitleCandidate,
  SubtitleProviderInfo,
  SubtitleSearchQuery,
  WindowState
} from '@shared/types'
import { basenameNoExt, clamp, fileExt, SUBTITLE_EXTS, uid, VIDEO_EXTS } from './utils'

export interface TrackInfo {
  id: number
  type: 'video' | 'audio' | 'sub'
  title?: string
  lang?: string
  codec?: string
  selected: boolean
  external: boolean
  externalFilename?: string
  channels?: number
  default?: boolean
  forced?: boolean
}

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'error'
  text: string
}

export type ModalKind = null | 'subtitle' | 'settings' | 'mediaInfo'
export type SettingsTab = 'general' | 'play' | 'subtitle' | 'hotkeys' | 'about'
export type MenuKind = null | 'speed' | 'audio' | 'subtitle' | 'playmode' | 'tools'

export interface UiState {
  playlistOpen: boolean
  modal: ModalKind
  settingsTab: SettingsTab
  menu: MenuKind
  contextMenu: { x: number; y: number } | null
  toasts: Toast[]
  osd: { id: number; icon: string; text?: string } | null
  subHint: string | null
  shotHint: { path: string; text: string } | null
  dragging: boolean
}

export interface SubState {
  providers: SubtitleProviderInfo[]
  locals: LocalSubtitleFile[]
  candidates: SubtitleCandidate[]
  errors: { provider: string; providerName: string; message: string }[]
  unconfigured: { provider: string; providerName: string }[]
  searching: boolean
  searched: boolean
  searchedFor: string | null
  query: string
  downloadingId: string | null
}

export interface AppStore {
  booted: boolean
  settings: Settings
  progress: Record<string, ProgressEntry>
  info: AppInfo | null
  windowState: WindowState

  playlist: PlaylistItem[]
  currentIndex: number
  currentPath: string | null

  loaded: boolean
  loading: boolean
  ended: boolean
  mpvError: string | null

  pause: boolean
  timePos: number
  duration: number
  volume: number
  mute: boolean
  speed: number
  tracks: TrackInfo[]
  sid: number | null
  aid: number | null
  subVisibility: boolean
  subDelay: number
  mediaTitle: string
  videoParams: Record<string, unknown> | null
  audioParams: Record<string, unknown> | null
  fileFormat: string
  hwdecCurrent: string

  sub: SubState
  ui: UiState

  // actions
  boot(): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>
  refreshProviders(): Promise<void>
  applySubtitleStyle(): Promise<void>

  openFilesDialog(): Promise<void>
  openFolderDialog(): Promise<void>
  openPaths(paths: string[], mode: 'open' | 'add' | 'drop'): Promise<void>
  addFilesDialog(): Promise<void>

  playItemAt(index: number, opts?: { startPaused?: boolean; resume?: boolean; position?: number }): Promise<void>
  togglePlay(): void
  stop(): void
  seekTo(t: number): void
  seekBy(delta: number): void
  frameStep(forward: boolean): void
  setVolume(v: number): void
  changeVolume(delta: number): void
  toggleMute(): void
  setSpeed(v: number): void
  changeSpeed(delta: number): void
  setAudioTrack(id: number): void
  setSubtitleTrack(id: number | null): void
  toggleSubtitleVisibility(): void
  setSubDelay(delta: number): void
  resetSubDelay(): void

  loadLocalSubtitle(file: LocalSubtitleFile, silent?: boolean): Promise<void>
  addSubtitleFileDialog(): Promise<void>
  addExternalSubtitle(d: DownloadedSubtitle, label?: string, silent?: boolean): Promise<void>
  searchOnline(opts?: { title?: string; manual?: boolean }): Promise<void>
  loadOnlineCandidate(c: SubtitleCandidate): Promise<void>

  takeScreenshot(): Promise<void>
  toggleFullscreen(): void
  exitFullscreen(): void
  toggleMaximize(): void
  minimizeWindow(): void
  closeWindow(): void
  toggleMini(): void
  toggleAlwaysOnTop(): void

  togglePlaylist(): void
  openModal(modal: ModalKind, tab?: SettingsTab): void
  closeModal(): void
  setSettingsTab(tab: SettingsTab): void
  setMenu(menu: MenuKind): void
  openContextMenu(x: number, y: number): void
  closeContextMenu(): void
  setDragging(dragging: boolean): void
  dismissSubHint(): void
  dismissShotHint(): void
  pushToast(kind: Toast['kind'], text: string): void
  dismissToast(id: number): void
  showOsd(icon: string, text?: string): void

  cyclePlayMode(): void
  setPlayMode(mode: PlayMode): void
  playNext(manual?: boolean): void
  playPrev(): void
  removeFromPlaylist(index: number): void
  clearPlaylist(): void
  clearProgressFor(path: string): void

  handleMpvEvent(ev: MpvEvent): void
  handleTick(tick: MpvTick): void
  handleWindowState(ws: WindowState): void
}

const api = window.api

let bootStarted = false
let openedExternally = false
let pendingLoad: { path: string; position: number; paused: boolean } | null = null
let lastProgressSave = 0
let sessionTimer: ReturnType<typeof setTimeout> | null = null
let osdSeq = 0
let osdTimer: ReturnType<typeof setTimeout> | null = null
let toastSeq = 0
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>()
let shotHintTimer: ReturnType<typeof setTimeout> | null = null
let restoreTimer: ReturnType<typeof setTimeout> | null = null
let seekInFlight = false

const defaultWindowState: WindowState = { maximized: false, fullscreen: false, mini: false, alwaysOnTop: false }

const initialSub: SubState = {
  providers: [],
  locals: [],
  candidates: [],
  errors: [],
  unconfigured: [],
  searching: false,
  searched: false,
  searchedFor: null,
  query: '',
  downloadingId: null
}

const initialUi: UiState = {
  playlistOpen: true,
  modal: null,
  settingsTab: 'general',
  menu: null,
  contextMenu: null,
  toasts: [],
  osd: null,
  subHint: null,
  shotHint: null,
  dragging: false
}

function parseTracks(raw: unknown): TrackInfo[] {
  if (!Array.isArray(raw)) return []
  const out: TrackInfo[] = []
  for (const item of raw as Array<Record<string, any>>) {
    const type = item?.type
    if (type !== 'video' && type !== 'audio' && type !== 'sub') continue
    if (item?.image) continue
    const id = Number(item.id)
    if (!Number.isFinite(id)) continue
    out.push({
      id,
      type,
      title: typeof item.title === 'string' && item.title ? item.title : undefined,
      lang: typeof item.lang === 'string' && item.lang ? item.lang : undefined,
      codec: typeof item.codec === 'string' && item.codec ? item.codec : undefined,
      selected: !!item.selected,
      external: !!item.external,
      externalFilename: typeof item['external-filename'] === 'string' ? item['external-filename'] : undefined,
      channels: typeof item['audio-channels'] === 'number' ? item['audio-channels'] : undefined,
      default: !!item.default,
      forced: !!item.forced
    })
  }
  return out
}

function currentItem(s: Pick<AppStore, 'playlist' | 'currentIndex' | 'currentPath'>): PlaylistItem | null {
  if (s.currentPath) {
    const found = s.playlist.find((i) => i.path === s.currentPath)
    if (found) return found
  }
  return s.playlist[s.currentIndex] ?? null
}

export const useAppStore = create<AppStore>()((set, get) => {
  // ---------- internal helpers ----------
  const scheduleSessionSave = (): void => {
    if (sessionTimer) return
    sessionTimer = setTimeout(() => {
      sessionTimer = null
      const s = get()
      void api.store
        .saveSession({ playlist: s.playlist, currentPath: s.currentPath, currentIndex: s.currentIndex })
        .catch(() => undefined)
    }, 300)
  }

  const saveProgress = (position: number, duration: number, _allowClear = true): void => {
    const s = get()
    const item = currentItem(s)
    if (!item || !s.settings.rememberProgress || !s.settings.resumePlayback) return
    if (!Number.isFinite(position) || position < 1) return
    // Near the end the video counts as watched: clear saved progress instead of resuming at ~100%.
    if (duration > 0 && position >= duration - 5) {
      get().clearProgressFor(item.path)
      return
    }
    const entry: ProgressEntry = {
      path: item.path,
      position,
      duration: duration > 0 ? duration : 0,
      size: item.size,
      mtimeMs: 0,
      updatedAt: Date.now()
    }
    lastProgressSave = Date.now()
    set((st) => ({ progress: { ...st.progress, [item.path]: entry } }))
    void api.store
      .setProgress({ path: item.path, position: entry.position, duration: entry.duration, size: entry.size, mtimeMs: entry.mtimeMs })
      .catch(() => undefined)
  }

  const setPlaylistWithDuration = (path: string, duration: number): void => {
    const s = get()
    const idx = s.playlist.findIndex((i) => i.path === path)
    if (idx < 0) return
    const it = s.playlist[idx]
    if (it.duration != null && Math.abs(it.duration - duration) < 0.5) return
    const playlist = s.playlist.slice()
    playlist[idx] = { ...it, duration }
    set({ playlist })
    scheduleSessionSave()
  }

  const resetPlaybackState = (): void => {
    pendingLoad = null
    set({
      loaded: false,
      loading: false,
      ended: false,
      pause: true,
      timePos: 0,
      duration: 0,
      tracks: [],
      sid: null,
      aid: null,
      mediaTitle: '',
      videoParams: null,
      audioParams: null,
      fileFormat: '',
      hwdecCurrent: '',
      subDelay: get().settings.subtitleDelay,
      subVisibility: true,
      sub: { ...initialSub, providers: get().sub.providers, query: '' },
      ui: { ...get().ui, subHint: null, shotHint: null }
    })
  }

  const playIndexInternal = (index: number, opts?: { startPaused?: boolean; resume?: boolean; position?: number }): void => {
    const s = get()
    const item = s.playlist[index]
    if (!item) return
    // Persist progress of the outgoing file
    if (s.loaded && s.currentPath && s.duration > 0 && !s.ended) saveProgress(s.timePos, s.duration, false)

    const resumeEnabled = opts?.resume !== false && s.settings.resumePlayback && s.settings.rememberProgress
    const prog = resumeEnabled ? s.progress[item.path] : undefined
    let pos = opts?.position ?? 0
    if (pos === 0 && prog && prog.position > 1) {
      const sizeOk = !prog.size || !item.size || prog.size === item.size
      const dur = prog.duration || item.duration || 0
      if (sizeOk && (dur <= 0 || prog.position < dur - 5)) pos = prog.position
    }
    pendingLoad = { path: item.path, position: pos, paused: !!opts?.startPaused }
    lastProgressSave = 0
    seekInFlight = false
    const freshSub: SubState = {
      ...initialSub,
      providers: s.sub.providers,
      query: item.baseTitle || item.title
    }
    set({
      currentIndex: index,
      currentPath: item.path,
      loaded: false,
      loading: true,
      ended: false,
      mpvError: null,
      pause: !!opts?.startPaused,
      timePos: pos,
      duration: item.duration ?? 0,
      tracks: [],
      sid: null,
      aid: null,
      mediaTitle: item.name,
      videoParams: null,
      audioParams: null,
      fileFormat: '',
      hwdecCurrent: '',
      subDelay: s.settings.subtitleDelay,
      subVisibility: true,
      sub: freshSub,
      ui: { ...s.ui, subHint: null, shotHint: null, menu: null, contextMenu: null }
    })
    scheduleSessionSave()
    void api.mpv.command(['loadfile', item.path, 'replace']).catch((err: Error) => {
      set({ loading: false, loaded: false, pause: true })
      get().pushToast('error', `播放失败：${err.message}`)
    })
  }

  const handleFileLoaded = (): void => {
    const s = get()
    const item = currentItem(s)
    const pending = pendingLoad
    pendingLoad = null
    set({ loaded: true, loading: false, ended: false })
    if (!item) return

    void (async () => {
      try {
        if (pending && pending.path === item.path && pending.position > 0.5) {
          await api.mpv.setProperty('time-pos', pending.position)
        }
        const shouldPause = pending?.path === item.path ? pending.paused : false
        await api.mpv.setProperty('pause', shouldPause)
      } catch {
        // ignore
      }
      await get().applySubtitleStyle()
      if (pending && pending.path === item.path && pending.position > 0.5) {
        saveProgress(pending.position, get().duration || item.duration || 0, false)
      }
    })()

    // Local subtitles + online subtitle auto matching
    void (async () => {
      let loadedLocal = false
      try {
        const locals = await api.subtitles.locals(item.path)
        if (get().currentPath !== item.path) return
        set((st) => ({ sub: { ...st.sub, locals } }))
        if (get().settings.autoLoadLocalSubtitle && locals.length > 0) {
          await get().loadLocalSubtitle(locals[0], true)
          loadedLocal = true
        }
      } catch {
        // ignore local subtitle errors
      }
      const st = get()
      if (!st.settings.subtitleAutoMatch || loadedLocal || st.currentPath !== item.path) return
      await get().searchOnline({ manual: false })
    })()
  }

  const searchOnlineInternal = async (opts?: { title?: string; manual?: boolean }): Promise<void> => {
    const s = get()
    const item = currentItem(s)
    if (!item) return
    const manual = !!opts?.manual
    const title = (opts?.title ?? '').trim() || item.baseTitle || item.title
    const yearMatch = item.name.match(/(?:19|20)\d{2}/)
    const query: SubtitleSearchQuery = {
      title,
      season: item.episode != null ? item.season ?? 1 : null,
      episode: item.episode,
      year: yearMatch ? parseInt(yearMatch[0], 10) : null,
      type: item.episode != null ? 'episode' : 'movie',
      languages: s.settings.subtitleLanguages
    }
    set((st) => ({
      sub: {
        ...st.sub,
        searching: true,
        searched: true,
        searchedFor: item.path,
        errors: [],
        unconfigured: [],
        ...(manual ? { candidates: [] } : {})
      }
    }))
    try {
      const res = await api.subtitles.search(query)
      if (get().currentPath !== item.path) return
      const seen = new Set<string>()
      const candidates = res.candidates.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)))
      set((st) => ({
        sub: {
          ...st.sub,
          searching: false,
          candidates,
          errors: res.errors,
          unconfigured: res.unconfigured
        }
      }))
      if (!manual && candidates.length > 0) {
        set((st) => ({
          ui: {
            ...st.ui,
            subHint: `已成功查询到匹配的在线字幕（${candidates.length} 条），点击选择`
          }
        }))
      }
    } catch (err) {
      set((st) => ({
        sub: {
          ...st.sub,
          searching: false,
          errors: [{ provider: 'all', providerName: '字幕搜索', message: (err as Error).message }],
          unconfigured: []
        }
      }))
    }
  }

  const openPathsInternal = async (paths: string[], mode: 'open' | 'add' | 'drop'): Promise<void> => {
    const cleaned = paths.filter((p): p is string => typeof p === 'string' && p.length > 0)
    if (!cleaned.length) return

    const subtitlePaths = cleaned.filter((p) => SUBTITLE_EXTS.includes(fileExt(p)))
    const mediaPaths = cleaned.filter((p) => !SUBTITLE_EXTS.includes(fileExt(p)))

    if (subtitlePaths.length) {
      for (const p of subtitlePaths) {
        try {
          const d = await api.subtitles.loadLocal(p)
          if (get().currentPath) await get().addExternalSubtitle(d, d.name, false)
          else get().pushToast('info', '请先播放视频，再加载字幕文件')
        } catch (err) {
          get().pushToast('error', `加载字幕失败：${(err as Error).message}`)
        }
      }
    }
    if (!mediaPaths.length) return

    const st = get()
    const buildForPath = async (p: string): Promise<{ items: PlaylistItem[]; scanIndex: number | null }> => {
      const item = await api.media.toItem(p).catch(() => null)
      if (item) return { items: [item], scanIndex: null }
      const folderItems = await api.media.scanFolder(p).catch(() => [])
      return { items: folderItems, scanIndex: null }
    }

    // Resolve all inputs to playlist items
    type Group = { items: PlaylistItem[]; scanIndex: number | null; sourcePath: string; isSingleVideo: boolean; fromFolder: boolean }
    const groups: Group[] = []
    for (const p of mediaPaths) {
      const basic = await buildForPath(p)
      if (!basic.items.length) continue
      const isSingleVideo = basic.items.length === 1 && basic.scanIndex === null && !(await isDirectoryLike(p))
      if (isSingleVideo && (mode === 'open' || (mode === 'drop' && get().playlist.length === 0) || st.settings.autoAddSimilar)) {
        const scan = await api.media.scanSiblings(p).catch(() => null)
        if (scan && scan.items.length) {
          groups.push({ items: scan.items, scanIndex: scan.currentIndex, sourcePath: p, isSingleVideo: true, fromFolder: false })
          continue
        }
      }
      groups.push({
        items: basic.items,
        scanIndex: basic.scanIndex,
        sourcePath: p,
        isSingleVideo,
        fromFolder: !isSingleVideo
      })
    }
    if (!groups.length) {
      get().pushToast('info', '没有找到可播放的视频文件')
      return
    }

    if (mode === 'open') {
      const merged: PlaylistItem[] = []
      let startIndex = 0
      const seen = new Set<string>()
      for (const g of groups) {
        let groupStart = -1
        for (let i = 0; i < g.items.length; i++) {
          const it = g.items[i]
          if (seen.has(it.path)) {
            if (it.path === g.sourcePath && g.scanIndex != null) groupStart = merged.findIndex((m) => m.path === it.path)
            continue
          }
          seen.add(it.path)
          if (it.path === g.sourcePath && g.scanIndex != null) groupStart = merged.length
          merged.push(it)
        }
        if (groupStart >= 0) startIndex = groupStart
        else if (startIndex === 0 && g.scanIndex != null) startIndex = g.scanIndex
      }
      if (!merged.length) return
      set({ playlist: merged, currentIndex: startIndex })
      const sourcePath = groups[0].sourcePath
      const idx = merged.findIndex((m) => m.path === sourcePath)
      playIndexInternal(idx >= 0 ? idx : 0, { resume: true })
      return
    }

    // add / drop: append to existing playlist (dedupe by path)
    const existing = get().playlist
    if (mode === 'drop' && existing.length === 0) {
      // behaves like open
      await openPathsInternal(mediaPaths, 'open')
      return
    }
    const playlist = existing.slice()
    const indexByPath = new Map(playlist.map((it, i) => [it.path, i]))
    let firstAddedIndex = -1
    let droppedIndex = -1
    for (const g of groups) {
      let groupFirst = -1
      for (const it of g.items) {
        let idx = indexByPath.get(it.path)
        if (idx == null) {
          idx = playlist.length
          playlist.push(it)
          indexByPath.set(it.path, idx)
          scheduleSessionSave()
        }
        if (groupFirst < 0) groupFirst = idx
        if (it.path === g.sourcePath) droppedIndex = idx
      }
      if (firstAddedIndex < 0 && groupFirst >= 0) firstAddedIndex = groupFirst
    }
    set({ playlist })
    scheduleSessionSave()
    const wasIdle = !get().currentPath || (!get().loaded && !get().loading)
    if (mode === 'drop') {
      const target = droppedIndex >= 0 ? droppedIndex : firstAddedIndex
      if (target >= 0) playIndexInternal(target, { resume: true })
    } else if (wasIdle && firstAddedIndex >= 0) {
      playIndexInternal(firstAddedIndex, { resume: true })
    }
  }

  const isDirectoryLike = async (p: string): Promise<boolean> => {
    // toItem returns null for directories and nonexistent paths; probe via scanFolder as fallback
    const item = await api.media.toItem(p).catch(() => null)
    if (item) return false
    const folder = await api.media.scanFolder(p).catch(() => [])
    return folder.length >= 0
  }

  // ---------- store ----------
  return {
    booted: false,
    settings: null as unknown as Settings,
    progress: {},
    info: null,
    windowState: defaultWindowState,

    playlist: [],
    currentIndex: 0,
    currentPath: null,

    loaded: false,
    loading: false,
    ended: false,
    mpvError: null,

    pause: true,
    timePos: 0,
    duration: 0,
    volume: 100,
    mute: false,
    speed: 1,
    tracks: [],
    sid: null,
    aid: null,
    subVisibility: true,
    subDelay: 0,
    mediaTitle: '',
    videoParams: null,
    audioParams: null,
    fileFormat: '',
    hwdecCurrent: '',

    sub: initialSub,
    ui: initialUi,

    async boot() {
      if (bootStarted) return
      bootStarted = true
      api.mpv.onEvent((ev) => get().handleMpvEvent(ev))
      api.mpv.onTick((tick) => get().handleTick(tick))
      api.window.onState((ws) => get().handleWindowState(ws))
      api.app.onExternalFiles((paths) => {
        openedExternally = true
        if (restoreTimer) {
          clearTimeout(restoreTimer)
          restoreTimer = null
        }
        void get().openPaths(paths, 'open')
      })
      const persisted = await api.store.getState()
      const [info, ws, providers] = await Promise.all([
        api.app.info().catch(() => null),
        api.window.getState().catch(() => defaultWindowState),
        api.subtitles.providers().catch(() => [] as SubtitleProviderInfo[])
      ])
      const session = persisted.session
      let currentIndex = session.currentIndex
      if (session.currentPath) {
        const found = session.playlist.findIndex((i) => i.path === session.currentPath)
        if (found >= 0) currentIndex = found
      }
      set({
        booted: true,
        settings: persisted.settings,
        progress: persisted.progress,
        info,
        windowState: ws,
        playlist: session.playlist,
        currentIndex,
        currentPath: session.currentPath,
        sub: { ...initialSub, providers }
      })
      api.app.ready()
      restoreTimer = setTimeout(() => {
        restoreTimer = null
        if (openedExternally) return
        const s = get()
        if (s.playlist.length > 0 && s.currentPath) {
          const idx = Math.max(0, s.playlist.findIndex((i) => i.path === s.currentPath))
          playIndexInternal(idx, { startPaused: true, resume: true })
        }
      }, 250)
    },

    async updateSettings(patch) {
      const prev = get().settings
      const optimistic = { ...prev, ...patch }
      set({ settings: optimistic })
      try {
        const normalized = await api.store.setSettings(patch)
        set({ settings: normalized })
        const styleKeys: (keyof Settings)[] = ['subtitleFontSize', 'subtitleColor', 'subtitleOutline', 'subtitlePos', 'subtitleLanguages']
        if (styleKeys.some((k) => k in patch)) await get().applySubtitleStyle()
        if ('subtitleDelay' in patch && get().loaded) {
          set({ subDelay: normalized.subtitleDelay })
          void api.mpv.setProperty('sub-delay', normalized.subtitleDelay).catch(() => undefined)
        }
        if ('opensubtitlesApiKey' in patch || 'assrtToken' in patch || 'opensubtitlesUsername' in patch || 'opensubtitlesPassword' in patch) {
          await get().refreshProviders()
          // Provider credentials changed: previous search results / errors no longer apply.
          set((st) => ({
            sub: { ...st.sub, searched: false, searchedFor: null, candidates: [], errors: [], unconfigured: [] }
          }))
        }
        if ('alwaysOnTop' in patch) {
          set((st) => ({ windowState: { ...st.windowState, alwaysOnTop: normalized.alwaysOnTop } }))
        }
        if ('rememberProgress' in patch && !normalized.rememberProgress) {
          void api.store.clearAllProgress().catch(() => undefined)
          set({ progress: {} })
        }
      } catch (err) {
        set({ settings: prev })
        get().pushToast('error', `保存设置失败：${(err as Error).message}`)
      }
    },

    async refreshProviders() {
      try {
        const providers = await api.subtitles.providers()
        set((st) => ({ sub: { ...st.sub, providers } }))
      } catch {
        // ignore
      }
    },

    async applySubtitleStyle() {
      const s = get()
      if (!s.loaded) return
      const props: Array<[string, unknown]> = [
        ['sub-font-size', s.settings.subtitleFontSize],
        ['sub-color', s.settings.subtitleColor],
        ['sub-pos', s.settings.subtitlePos],
        ['sub-visibility', s.subVisibility]
      ]
      for (const [k, v] of props) {
        try {
          await api.mpv.setProperty(k, v)
        } catch {
          // ignore
        }
      }
      // Outline option is named sub-outline-size since mpv 0.36 and sub-border-size in older versions.
      const ver = s.info?.mpvVersion ?? ''
      const m = ver.match(/^(\d+)\.(\d+)/)
      const outlineProp = !m || Number(m[1]) > 0 || Number(m[2]) >= 36 ? 'sub-outline-size' : 'sub-border-size'
      try {
        await api.mpv.setProperty(outlineProp, s.settings.subtitleOutline)
      } catch {
        try {
          await api.mpv.setProperty(outlineProp === 'sub-outline-size' ? 'sub-border-size' : 'sub-outline-size', s.settings.subtitleOutline)
        } catch {
          // ignore
        }
      }
    },

    async openFilesDialog() {
      const files = await api.dialog.openFiles().catch(() => [])
      if (files.length) await get().openPaths(files, 'open')
    },

    async openFolderDialog() {
      const folder = await api.dialog.openFolder().catch(() => null)
      if (folder) await get().openPaths([folder], 'open')
    },

    async addFilesDialog() {
      const files = await api.dialog.openFiles().catch(() => [])
      if (files.length) await get().openPaths(files, 'add')
    },

    async openPaths(paths, mode) {
      await openPathsInternal(paths, mode)
    },

    async playItemAt(index, opts) {
      const s = get()
      const item = s.playlist[index]
      if (!item) return
      if (index === s.currentIndex && s.currentPath === item.path && s.loaded && !s.ended) {
        // clicking the currently playing item does nothing
        return
      }
      playIndexInternal(index, opts)
    },

    togglePlay() {
      const s = get()
      if (!s.currentPath) {
        const first = s.playlist[s.currentIndex] ?? s.playlist[0]
        if (first) playIndexInternal(s.playlist.indexOf(first), { resume: true })
        else void get().openFilesDialog()
        return
      }
      if (s.ended) {
        playIndexInternal(s.currentIndex, { resume: false, position: 0 })
        return
      }
      if (!s.loaded) {
        if (s.loading) return
        playIndexInternal(s.currentIndex, { resume: true })
        return
      }
      const next = !s.pause
      set({ pause: next })
      void api.mpv.setProperty('pause', next).catch(() => undefined)
      get().showOsd(next ? 'pause' : 'play')
      if (next && s.duration > 0) saveProgress(s.timePos, s.duration, false)
    },

    stop() {
      const s = get()
      if (s.loaded && s.duration > 0) saveProgress(s.timePos, s.duration, false)
      pendingLoad = null
      void api.mpv.command(['stop']).catch(() => undefined)
      resetPlaybackState()
      get().showOsd('stop')
    },

    seekTo(t) {
      const s = get()
      if (!s.loaded || s.ended || !Number.isFinite(t)) return
      const max = s.duration > 0 ? s.duration : t
      const target = clamp(t, 0, max)
      seekInFlight = true
      set({ timePos: target })
      void api.mpv.setProperty('time-pos', target)
        .catch(() => undefined)
        .finally(() => {
          seekInFlight = false
        })
    },

    seekBy(delta) {
      const s = get()
      if (!s.loaded || s.ended) return
      const max = s.duration > 0 ? s.duration : Number.MAX_SAFE_INTEGER
      const target = clamp(s.timePos + delta, 0, max)
      seekInFlight = true
      set({ timePos: target })
      void api.mpv
        .command(['seek', delta, 'relative+exact'])
        .catch(() => undefined)
        .finally(() => {
          seekInFlight = false
        })
      get().showOsd(delta > 0 ? 'forward' : 'rewind', `${delta > 0 ? '+' : ''}${Math.round(delta)} 秒`)
    },

    frameStep(forward) {
      const s = get()
      if (!s.loaded) return
      void api.mpv.setProperty('pause', true).catch(() => undefined)
      void api.mpv.command([forward ? 'frame-step' : 'frame-back-step']).catch(() => undefined)
      set({ pause: true })
    },

    setVolume(v) {
      const vol = clamp(Math.round(v), 0, 100)
      set({ volume: vol })
      void api.mpv.setProperty('volume', vol).catch(() => undefined)
      const s = get()
      if (vol > 0 && s.mute) {
        set({ mute: false })
        void api.mpv.setProperty('mute', false).catch(() => undefined)
      }
    },

    changeVolume(delta) {
      const s = get()
      const v = clamp(Math.round(s.volume + delta), 0, 100)
      get().setVolume(v)
      get().showOsd(v === 0 ? 'volume-mute' : delta > 0 ? 'volume-up' : 'volume-down', `${v}%`)
    },

    toggleMute() {
      const s = get()
      const next = !s.mute
      set({ mute: next })
      void api.mpv.setProperty('mute', next).catch(() => undefined)
      get().showOsd(next ? 'volume-mute' : 'volume-up', next ? '静音' : `${Math.round(s.volume)}%`)
    },

    setSpeed(v) {
      const sp = clamp(Math.round(v * 100) / 100, 0.25, 4)
      set({ speed: sp })
      void api.mpv.setProperty('speed', sp).catch(() => undefined)
      get().showOsd('speed', `${sp}x`)
    },

    changeSpeed(delta) {
      const s = get()
      get().setSpeed(s.speed + delta)
    },

    setAudioTrack(id) {
      set((st) => ({
        aid: id,
        tracks: st.tracks.map((t) => (t.type === 'audio' ? { ...t, selected: t.id === id } : t)),
        ui: { ...st.ui, menu: null }
      }))
      void api.mpv.setProperty('aid', id).catch(() => undefined)
      get().showOsd('audio', `音轨 ${id}`)
    },

    setSubtitleTrack(id) {
      const s = get()
      set((st) => ({
        sid: id,
        subVisibility: id != null ? true : st.subVisibility,
        tracks: st.tracks.map((t) => (t.type === 'sub' ? { ...t, selected: t.id === id } : t)),
        ui: { ...st.ui, menu: null }
      }))
      void api.mpv.setProperty('sid', id == null ? 'no' : id).catch(() => undefined)
      if (id != null) void api.mpv.setProperty('sub-visibility', true).catch(() => undefined)
    },

    toggleSubtitleVisibility() {
      const s = get()
      const next = !s.subVisibility
      set({ subVisibility: next })
      void api.mpv.setProperty('sub-visibility', next).catch(() => undefined)
      get().showOsd('subtitle', next ? '字幕：显示' : '字幕：隐藏')
    },

    setSubDelay(delta) {
      const s = get()
      const next = clamp(Math.round((s.subDelay + delta) * 10) / 10, -60, 60)
      set({ subDelay: next })
      void api.mpv.setProperty('sub-delay', next).catch(() => undefined)
      get().showOsd('subtitle', `字幕延迟 ${next > 0 ? '+' : ''}${next}s`)
    },

    resetSubDelay() {
      const s = get()
      if (s.subDelay === 0) return
      set({ subDelay: 0 })
      void api.mpv.setProperty('sub-delay', 0).catch(() => undefined)
      get().showOsd('subtitle', '字幕延迟 0s')
    },

    async loadLocalSubtitle(file, silent) {
      try {
        const d = await api.subtitles.loadLocal(file.path)
        await get().addExternalSubtitle(d, `${file.label} · ${file.format.toUpperCase()}`, silent)
      } catch (err) {
        if (!silent) get().pushToast('error', `加载字幕失败：${(err as Error).message}`)
      }
    },

    async addSubtitleFileDialog() {
      const file = await api.dialog.openSubtitleFile().catch(() => null)
      if (!file) return
      try {
        const d = await api.subtitles.loadLocal(file)
        await get().addExternalSubtitle(d, d.name, false)
      } catch (err) {
        get().pushToast('error', `加载字幕失败：${(err as Error).message}`)
      }
    },

    async addExternalSubtitle(d, label, silent) {
      if (!get().currentPath) {
        get().pushToast('info', '请先播放视频，再加载字幕')
        return
      }
      const title = label || d.name
      try {
        await api.mpv.command(['sub-add', d.path, 'select', title])
        void api.mpv.setProperty('sub-visibility', true).catch(() => undefined)
        set((st) => ({ subVisibility: true, ui: { ...st.ui, subHint: null } }))
        if (!silent) get().pushToast('success', `已加载字幕：${title}`)
      } catch (err) {
        get().pushToast('error', `加载字幕失败：${(err as Error).message}`)
      }
    },

    async searchOnline(opts) {
      await searchOnlineInternal(opts)
    },

    async loadOnlineCandidate(c) {
      if (get().sub.downloadingId) return
      set((st) => ({ sub: { ...st.sub, downloadingId: c.id } }))
      try {
        const d = await api.subtitles.download(c)
        await get().addExternalSubtitle(d, `${c.languageLabel}字幕（${c.providerName}）`, false)
        set((st) => ({ ui: { ...st.ui, subHint: null } }))
      } catch (err) {
        get().pushToast('error', `字幕下载/加载失败：${(err as Error).message}`)
      } finally {
        set((st) => ({ sub: { ...st.sub, downloadingId: null } }))
      }
    },

    async takeScreenshot() {
      const s = get()
      if (!s.currentPath || !s.loaded) {
        get().pushToast('info', '当前没有正在播放的视频')
        return
      }
      try {
        const res = await api.screenshot.capture(s.currentPath, s.settings.screenshotWithSub)
        if (shotHintTimer) clearTimeout(shotHintTimer)
        set((st) => ({
          ui: {
            ...st.ui,
            shotHint: { path: res.path, text: `截图成功，已保存至：${res.path}（点击打开所在目录）` }
          }
        }))
        shotHintTimer = setTimeout(() => {
          shotHintTimer = null
          set((st) => ({ ui: { ...st.ui, shotHint: null } }))
        }, 10000)
        get().showOsd('screenshot')
      } catch (err) {
        get().pushToast('error', `截图失败：${(err as Error).message}`)
      }
    },

    toggleFullscreen() {
      const s = get()
      const target = !s.windowState.fullscreen
      set((st) => ({ windowState: { ...st.windowState, fullscreen: target }, ui: { ...st.ui, menu: null, contextMenu: null } }))
      void api.window
        .toggleFullscreen(target)
        .then((ws) => set((st) => ({ windowState: { ...st.windowState, ...ws, fullscreen: target && !ws.fullscreen ? true : ws.fullscreen } })))
        .catch(() => undefined)
      get().showOsd(target ? 'fullscreen' : 'fullscreen-exit')
    },

    exitFullscreen() {
      const s = get()
      if (!s.windowState.fullscreen) return
      set((st) => ({ windowState: { ...st.windowState, fullscreen: false }, ui: { ...st.ui, menu: null, contextMenu: null } }))
      void api.window
        .toggleFullscreen(false)
        .then(() => undefined)
        .catch(() => undefined)
      get().showOsd('fullscreen-exit')
    },

    toggleMaximize() {
      void api.window
        .toggleMaximize()
        .then((ws) => get().handleWindowState(ws))
        .catch(() => undefined)
    },

    minimizeWindow() {
      api.window.minimize()
    },

    closeWindow() {
      api.window.close()
    },

    toggleMini() {
      const s = get()
      const target = !s.windowState.mini
      if (target) set((st) => ({ ui: { ...st.ui, modal: null, menu: null, contextMenu: null } }))
      void api.window
        .setMini(target)
        .then((ws) => get().handleWindowState(ws))
        .catch(() => undefined)
    },

    toggleAlwaysOnTop() {
      const s = get()
      const next = !s.settings.alwaysOnTop
      set((st) => ({ windowState: { ...st.windowState, alwaysOnTop: next } }))
      void get().updateSettings({ alwaysOnTop: next })
      get().showOsd('pin', next ? '窗口置顶：开' : '窗口置顶：关')
    },

    togglePlaylist() {
      set((st) => ({ ui: { ...st.ui, playlistOpen: !st.ui.playlistOpen } }))
    },

    openModal(modal, tab) {
      set((st) => ({
        ui: {
          ...st.ui,
          modal,
          settingsTab: tab ?? st.ui.settingsTab,
          menu: null,
          contextMenu: null
        }
      }))
    },

    closeModal() {
      set((st) => ({ ui: { ...st.ui, modal: null } }))
    },

    setSettingsTab(tab) {
      set((st) => ({ ui: { ...st.ui, settingsTab: tab } }))
    },

    setMenu(menu) {
      set((st) => ({ ui: { ...st.ui, menu: st.ui.menu === menu ? null : menu, contextMenu: null } }))
    },

    openContextMenu(x, y) {
      set((st) => ({ ui: { ...st.ui, contextMenu: { x, y }, menu: null } }))
    },

    closeContextMenu() {
      if (get().ui.contextMenu) set((st) => ({ ui: { ...st.ui, contextMenu: null } }))
    },

    setDragging(dragging) {
      if (get().ui.dragging !== dragging) set((st) => ({ ui: { ...st.ui, dragging } }))
    },

    dismissSubHint() {
      set((st) => ({ ui: { ...st.ui, subHint: null } }))
    },

    dismissShotHint() {
      if (shotHintTimer) {
        clearTimeout(shotHintTimer)
        shotHintTimer = null
      }
      set((st) => ({ ui: { ...st.ui, shotHint: null } }))
    },

    pushToast(kind, text) {
      const id = ++toastSeq
      set((st) => ({ ui: { ...st.ui, toasts: [...st.ui.toasts.slice(-4), { id, kind, text }] } }))
      const timer = setTimeout(() => {
        toastTimers.delete(id)
        get().dismissToast(id)
      }, kind === 'error' ? 6000 : 3500)
      toastTimers.set(id, timer)
    },

    dismissToast(id) {
      const t = toastTimers.get(id)
      if (t) {
        clearTimeout(t)
        toastTimers.delete(id)
      }
      set((st) => ({ ui: { ...st.ui, toasts: st.ui.toasts.filter((x) => x.id !== id) } }))
    },

    showOsd(icon, text) {
      if (osdTimer) clearTimeout(osdTimer)
      const id = ++osdSeq
      set((st) => ({ ui: { ...st.ui, osd: { id, icon, text } } }))
      osdTimer = setTimeout(() => {
        osdTimer = null
        set((st) => ({ ui: { ...st.ui, osd: st.ui.osd?.id === id ? null : st.ui.osd } }))
      }, 900)
    },

    setPlayMode(mode) {
      void get().updateSettings({ playMode: mode })
      set((st) => ({ ui: { ...st.ui, menu: null, contextMenu: null } }))
      const labels: Record<PlayMode, string> = { order: '顺序播放', loop: '列表循环', single: '单个循环' }
      get().showOsd('playmode', labels[mode])
    },

    cyclePlayMode() {
      const cur = get().settings.playMode
      const next: PlayMode = cur === 'order' ? 'loop' : cur === 'loop' ? 'single' : 'order'
      get().setPlayMode(next)
    },

    playNext(manual) {
      const s = get()
      if (!s.playlist.length) return
      const cur = s.currentIndex
      const mode = s.settings.playMode
      if (mode === 'single' && !manual) {
        playIndexInternal(cur, { resume: false, position: 0 })
        return
      }
      if (cur + 1 < s.playlist.length) {
        playIndexInternal(cur + 1, { resume: true })
      } else if (mode === 'loop' || (manual && s.playlist.length > 1)) {
        playIndexInternal(0, { resume: true })
      } else {
        get().showOsd('next', '已是最后一集')
      }
    },

    playPrev() {
      const s = get()
      if (!s.playlist.length) return
      const cur = s.currentIndex
      if (cur > 0) playIndexInternal(cur - 1, { resume: true })
      else if (s.settings.playMode === 'loop' || s.playlist.length > 1) playIndexInternal(s.playlist.length - 1, { resume: true })
      else get().showOsd('prev', '已是第一集')
    },

    removeFromPlaylist(index) {
      const s = get()
      const item = s.playlist[index]
      if (!item) return
      const playlist = s.playlist.filter((_, i) => i !== index)
      if (!playlist.length) {
        void api.mpv.command(['stop']).catch(() => undefined)
        pendingLoad = null
        set({ playlist: [], currentIndex: 0, currentPath: null, ended: false })
        resetPlaybackState()
        set({ playlist: [] })
        scheduleSessionSave()
        return
      }
      if (index < s.currentIndex) {
        set({ playlist, currentIndex: s.currentIndex - 1 })
        scheduleSessionSave()
      } else if (index === s.currentIndex) {
        const newIndex = Math.min(index, playlist.length - 1)
        set({ playlist, currentIndex: newIndex })
        scheduleSessionSave()
        playIndexInternal(newIndex, { resume: true })
      } else {
        set({ playlist })
        scheduleSessionSave()
      }
    },

    clearPlaylist() {
      const s = get()
      if (s.loaded && s.currentPath && s.duration > 0 && !s.ended) saveProgress(s.timePos, s.duration, false)
      void api.mpv.command(['stop']).catch(() => undefined)
      pendingLoad = null
      set({ playlist: [], currentIndex: 0, currentPath: null })
      resetPlaybackState()
      set({ playlist: [] })
      scheduleSessionSave()
    },

    clearProgressFor(path) {
      set((st) => {
        if (!(path in st.progress)) return {}
        const progress = { ...st.progress }
        delete progress[path]
        return { progress }
      })
      void api.store.clearProgress(path).catch(() => undefined)
    },

    handleMpvEvent(ev) {
      const s = get()
      switch (ev.type) {
        case 'property': {
          const { name, value } = ev
          switch (name) {
            case 'pause':
              if (typeof value === 'boolean') {
                set({ pause: value })
                if (value && get().loaded && get().duration > 0) saveProgress(get().timePos, get().duration, false)
              }
              break
            case 'volume':
              if (typeof value === 'number') set({ volume: clamp(Math.round(value), 0, 100) })
              break
            case 'mute':
              if (typeof value === 'boolean') set({ mute: value })
              break
            case 'duration':
              if (typeof value === 'number' && value > 0) {
                set({ duration: value })
                const item = currentItem(get())
                if (item) setPlaylistWithDuration(item.path, value)
              }
              break
            case 'speed':
              if (typeof value === 'number' && value > 0) set({ speed: value })
              break
            case 'track-list':
              set({ tracks: parseTracks(value) })
              break
            case 'sid':
              set({ sid: typeof value === 'number' && value > 0 ? value : null })
              break
            case 'aid':
              set({ aid: typeof value === 'number' && value > 0 ? value : null })
              break
            case 'media-title':
              if (typeof value === 'string') set({ mediaTitle: value })
              break
            case 'video-params':
              if (value && typeof value === 'object') set({ videoParams: value as Record<string, unknown> })
              break
            case 'audio-params':
              if (value && typeof value === 'object') set({ audioParams: value as Record<string, unknown> })
              break
            case 'file-format':
              if (typeof value === 'string') set({ fileFormat: value })
              break
            case 'hwdec-current':
              set({ hwdecCurrent: typeof value === 'string' ? value : '' })
              break
            case 'sub-visibility':
              if (typeof value === 'boolean') set({ subVisibility: value })
              break
            case 'sub-delay':
              if (typeof value === 'number') set({ subDelay: Math.round(value * 10) / 10 })
              break
            default:
              break
          }
          break
        }
        case 'file-loaded':
          handleFileLoaded()
          break
        case 'end-file': {
          if (ev.reason === 'eof') {
            const item = currentItem(s)
            if (item) get().clearProgressFor(item.path)
            const st = get()
            const mode = st.settings.playMode
            const hasNext = st.currentIndex + 1 < st.playlist.length
            if (mode === 'single' && st.playlist.length) {
              playIndexInternal(st.currentIndex, { resume: false, position: 0 })
            } else if (st.settings.autoPlayNext && (hasNext || (mode === 'loop' && st.playlist.length > 1))) {
              const nextIndex = hasNext ? st.currentIndex + 1 : 0
              playIndexInternal(nextIndex, { resume: true })
            } else {
              set({ ended: true, pause: true, loaded: true, timePos: st.duration })
            }
          } else if (ev.reason === 'error') {
            const st = get()
            const item = currentItem(st)
            set({ loading: false, loaded: false, pause: true, ended: false })
            get().pushToast('error', `无法播放 ${item?.name ?? '视频'}：${ev.error || '文件损坏或格式不受支持'}`)
          }
          break
        }
        case 'process-error':
          set({ mpvError: ev.message, loaded: false, loading: false, pause: true })
          get().pushToast('error', ev.message)
          break
        case 'process-exit': {
          const err = `播放内核 mpv 意外退出（退出码 ${ev.code ?? '未知'}）`
          set({ mpvError: err, loaded: false, loading: false, pause: true })
          break
        }
        default:
          break
      }
    },

    handleTick(tick) {
      const s = get()
      if (!s.loaded) return
      if (!seekInFlight && typeof tick.timePos === 'number' && Math.abs(tick.timePos - s.timePos) > 0.01) {
        set({ timePos: tick.timePos })
      }
      if (typeof tick.duration === 'number' && tick.duration > 0 && Math.abs(tick.duration - s.duration) > 0.01) {
        set({ duration: tick.duration })
        const item = currentItem(get())
        if (item) setPlaylistWithDuration(item.path, tick.duration)
      }
      const st = get()
      if (st.loaded && !st.pause && !st.ended && st.duration > 0 && st.settings.rememberProgress && st.settings.resumePlayback) {
        if (Date.now() - lastProgressSave > 3000) {
          saveProgress(st.timePos, st.duration, true)
        }
      }
    },

    handleWindowState(ws) {
      set({ windowState: ws })
    }
  }
})

export function getCurrentItem(s: AppStore): PlaylistItem | null {
  return currentItem(s)
}

export function getHistoryEntries(progress: Record<string, ProgressEntry>): ProgressEntry[] {
  return Object.values(progress)
    .filter((p) => p.updatedAt > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function isVideoPath(p: string): boolean {
  return VIDEO_EXTS.includes(fileExt(p))
}

export { basenameNoExt, uid }
