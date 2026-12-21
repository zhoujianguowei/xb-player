import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IPC } from '../shared/ipc'
import type { AppApi } from '../shared/api'

function on<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: AppApi = {
  window: {
    minimize: () => ipcRenderer.send(IPC.WIN_MINIMIZE),
    close: () => ipcRenderer.send(IPC.WIN_CLOSE),
    toggleMaximize: () => ipcRenderer.invoke(IPC.WIN_TOGGLE_MAXIMIZE),
    toggleFullscreen: (force?: boolean) => ipcRenderer.invoke(IPC.WIN_SET_FULLSCREEN, force),
    setAlwaysOnTop: (onFlag: boolean) => ipcRenderer.invoke(IPC.WIN_SET_ALWAYS_ON_TOP, onFlag),
    setMini: (onFlag: boolean) => ipcRenderer.invoke(IPC.WIN_SET_MINI, onFlag),
    dragStart: () => ipcRenderer.send(IPC.WIN_DRAG_START),
    dragEnd: () => ipcRenderer.send(IPC.WIN_DRAG_END),
    resizeStart: (dir) => ipcRenderer.send(IPC.WIN_RESIZE_START, dir),
    resizeEnd: () => ipcRenderer.send(IPC.WIN_RESIZE_END),
    getState: () => ipcRenderer.invoke(IPC.WIN_GET_STATE),
    onState: (cb) => on(IPC.WIN_STATE, cb)
  },
  dialog: {
    openFiles: () => ipcRenderer.invoke(IPC.DIALOG_OPEN_FILES),
    openFolder: () => ipcRenderer.invoke(IPC.DIALOG_OPEN_FOLDER),
    openSubtitleFile: () => ipcRenderer.invoke(IPC.DIALOG_OPEN_SUBTITLE),
    pickDirectory: () => ipcRenderer.invoke(IPC.DIALOG_PICK_DIRECTORY)
  },
  media: {
    scanSiblings: (filePath) => ipcRenderer.invoke(IPC.MEDIA_SCAN_SIBLINGS, filePath),
    scanFolder: (folder) => ipcRenderer.invoke(IPC.MEDIA_SCAN_FOLDER, folder),
    toItem: (filePath) => ipcRenderer.invoke(IPC.MEDIA_TO_ITEM, filePath)
  },
  subtitles: {
    providers: () => ipcRenderer.invoke(IPC.SUB_PROVIDERS),
    search: (query) => ipcRenderer.invoke(IPC.SUB_SEARCH, query),
    download: (candidate) => ipcRenderer.invoke(IPC.SUB_DOWNLOAD, candidate),
    locals: (videoPath) => ipcRenderer.invoke(IPC.SUB_LOCALS, videoPath),
    loadLocal: (filePath) => ipcRenderer.invoke(IPC.SUB_LOAD_LOCAL, filePath)
  },
  store: {
    getState: () => ipcRenderer.invoke(IPC.STORE_GET_STATE),
    setSettings: (patch) => ipcRenderer.invoke(IPC.STORE_SET_SETTINGS, patch),
    saveSession: (session) => ipcRenderer.invoke(IPC.STORE_SAVE_SESSION, session),
    setProgress: (entry) => ipcRenderer.invoke(IPC.STORE_SET_PROGRESS, entry),
    clearProgress: (p) => ipcRenderer.invoke(IPC.STORE_CLEAR_PROGRESS, p),
    clearAllProgress: () => ipcRenderer.invoke(IPC.STORE_CLEAR_ALL_PROGRESS)
  },
  mpv: {
    command: (cmd) => ipcRenderer.invoke(IPC.MPV_COMMAND, cmd),
    setProperty: (name, value) => ipcRenderer.invoke(IPC.MPV_SET_PROPERTY, name, value),
    getProperty: (name) => ipcRenderer.invoke(IPC.MPV_GET_PROPERTY, name),
    onEvent: (cb) => on(IPC.MPV_EVENT, cb),
    onTick: (cb) => on(IPC.MPV_TICK, cb)
  },
  app: {
    info: () => ipcRenderer.invoke(IPC.APP_INFO),
    ready: () => ipcRenderer.send(IPC.APP_RENDERER_READY),
    onExternalFiles: (cb) => on(IPC.APP_OPEN_FILES_EXTERNAL, cb)
  },
  screenshot: {
    capture: (videoPath, withSub) => ipcRenderer.invoke(IPC.SHOT_CAPTURE, videoPath, withSub)
  },
  shell: {
    showItemInFolder: (p) => ipcRenderer.send(IPC.SHELL_SHOW_ITEM, p),
    openPath: (p) => ipcRenderer.invoke(IPC.SHELL_OPEN_PATH, p),
    openExternal: (url) => ipcRenderer.send(IPC.SHELL_OPEN_EXTERNAL, url)
  },
  playlist: {
    setDuration: () => undefined
  },
  files: {
    getPathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
