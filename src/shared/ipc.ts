export const IPC = {
  // window
  WIN_MINIMIZE: 'win:minimize',
  WIN_CLOSE: 'win:close',
  WIN_TOGGLE_MAXIMIZE: 'win:toggle-maximize',
  WIN_TOGGLE_FULLSCREEN: 'win:toggle-fullscreen',
  WIN_SET_FULLSCREEN: 'win:set-fullscreen',
  WIN_SET_ALWAYS_ON_TOP: 'win:set-always-on-top',
  WIN_SET_MINI: 'win:set-mini',
  WIN_DRAG_START: 'win:drag-start',
  WIN_DRAG_END: 'win:drag-end',
  WIN_RESIZE_START: 'win:resize-start',
  WIN_RESIZE_END: 'win:resize-end',
  WIN_GET_STATE: 'win:get-state',
  WIN_STATE: 'win:state',

  // dialogs
  DIALOG_OPEN_FILES: 'dialog:open-files',
  DIALOG_OPEN_FOLDER: 'dialog:open-folder',
  DIALOG_OPEN_SUBTITLE: 'dialog:open-subtitle',
  DIALOG_PICK_DIRECTORY: 'dialog:pick-directory',

  // media / playlist
  MEDIA_SCAN_SIBLINGS: 'media:scan-siblings',
  MEDIA_SCAN_FOLDER: 'media:scan-folder',
  MEDIA_TO_ITEM: 'media:to-item',

  // subtitles
  SUB_PROVIDERS: 'sub:providers',
  SUB_SEARCH: 'sub:search',
  SUB_DOWNLOAD: 'sub:download',
  SUB_LOCALS: 'sub:locals',
  SUB_LOAD_LOCAL: 'sub:load-local',
  SUB_PREPARE_EXTERNAL: 'sub:prepare-external',

  // store
  STORE_GET_STATE: 'store:get-state',
  STORE_SET_SETTINGS: 'store:set-settings',
  STORE_SAVE_SESSION: 'store:save-session',
  STORE_SET_PROGRESS: 'store:set-progress',
  STORE_CLEAR_PROGRESS: 'store:clear-progress',
  STORE_CLEAR_ALL_PROGRESS: 'store:clear-all-progress',

  // mpv
  MPV_COMMAND: 'mpv:command',
  MPV_SET_PROPERTY: 'mpv:set-property',
  MPV_GET_PROPERTY: 'mpv:get-property',
  MPV_EVENT: 'mpv:event',
  MPV_TICK: 'mpv:tick',

  // app
  APP_INFO: 'app:info',
  APP_RENDERER_READY: 'app:renderer-ready',
  APP_OPEN_FILES_EXTERNAL: 'app:open-files-external',
  APP_SET_SCREENSHOT_DIR: 'app:set-screenshot-dir',

  // screenshots & shell
  SHOT_CAPTURE: 'shot:capture',
  SHELL_SHOW_ITEM: 'shell:show-item',
  SHELL_OPEN_PATH: 'shell:open-path',
  SHELL_OPEN_EXTERNAL: 'shell:open-external',

  // renderer -> main: update known duration of playlist item
  PLAYLIST_SET_DURATION: 'playlist:set-duration'
} as const
