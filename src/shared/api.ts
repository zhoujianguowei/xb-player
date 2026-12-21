import type {
  AppInfo,
  DownloadedSubtitle,
  LocalSubtitleFile,
  MpvEvent,
  MpvTick,
  PersistedSession,
  PersistedState,
  PlaylistItem,
  ResizeDirection,
  Settings,
  SubtitleCandidate,
  SubtitleProviderInfo,
  SubtitleSearchQuery,
  SubtitleSearchResponse,
  WindowState
} from './types'

export interface SiblingScanResult {
  items: PlaylistItem[]
  currentIndex: number
}

export type Unsubscribe = () => void

export interface AppApi {
  window: {
    minimize(): void
    close(): void
    toggleMaximize(): Promise<WindowState>
    toggleFullscreen(force?: boolean): Promise<WindowState>
    setAlwaysOnTop(on: boolean): Promise<WindowState>
    setMini(on: boolean): Promise<WindowState>
    dragStart(): void
    dragEnd(): void
    resizeStart(dir: ResizeDirection): void
    resizeEnd(): void
    getState(): Promise<WindowState>
    onState(cb: (state: WindowState) => void): Unsubscribe
  }
  dialog: {
    openFiles(): Promise<string[]>
    openFolder(): Promise<string | null>
    openSubtitleFile(): Promise<string | null>
    pickDirectory(): Promise<string | null>
  }
  media: {
    scanSiblings(filePath: string): Promise<SiblingScanResult>
    scanFolder(folder: string): Promise<PlaylistItem[]>
    toItem(filePath: string): Promise<PlaylistItem | null>
  }
  subtitles: {
    providers(): Promise<SubtitleProviderInfo[]>
    search(query: SubtitleSearchQuery): Promise<SubtitleSearchResponse>
    download(candidate: SubtitleCandidate): Promise<DownloadedSubtitle>
    locals(videoPath: string): Promise<LocalSubtitleFile[]>
    /** Convert an arbitrary subtitle file to UTF-8 in the cache and return its path */
    loadLocal(path: string): Promise<DownloadedSubtitle>
  }
  store: {
    getState(): Promise<PersistedState>
    setSettings(patch: Partial<Settings>): Promise<Settings>
    saveSession(session: PersistedSession): Promise<void>
    setProgress(entry: {
      path: string
      position: number
      duration: number
      size: number
      mtimeMs: number
    }): Promise<void>
    clearProgress(path: string): Promise<void>
    clearAllProgress(): Promise<void>
  }
  mpv: {
    command(cmd: unknown[]): Promise<unknown>
    setProperty(name: string, value: unknown): Promise<void>
    getProperty(name: string): Promise<unknown>
    onEvent(cb: (ev: MpvEvent) => void): Unsubscribe
    onTick(cb: (tick: MpvTick) => void): Unsubscribe
  }
  app: {
    info(): Promise<AppInfo>
    ready(): void
    onExternalFiles(cb: (paths: string[]) => void): Unsubscribe
  }
  screenshot: {
    capture(videoPath: string, withSub: boolean): Promise<{ path: string }>
  }
  shell: {
    showItemInFolder(path: string): void
    openPath(path: string): Promise<string>
    openExternal(url: string): void
  }
  playlist: {
    setDuration(path: string, duration: number): void
  }
  files: {
    getPathForFile(file: File): string
  }
}
