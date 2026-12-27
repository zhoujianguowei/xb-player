; Custom NSIS installer script.
;
; electron-builder loads this file automatically (it is the default
; `nsis.include` resource under the buildResources directory, i.e. `build/`)
; and includes it *before* the generated installer script, so the macros
; defined here are visible to installer.nsi.

; ---------------------------------------------------------------------------
; Legacy install-directory redirect (thunder-player -> xiaobai-player)
;
; Builds before the package rename used the name `thunder-player`, so their
; default install directory was `%LocalAppData%\Programs\thunder-player` and
; that path was stored in `HKCU\Software\<APP_GUID>\InstallLocation`.
; electron-builder reuses that registry value as the default directory on
; upgrade, which would keep the installer pointing at the old folder; on top
; of that the app-name sanitising in `instFilesPre` would even nest the new
; install inside it (`...\thunder-player\xiaobai-player`).
;
; `customInit` runs inside `.onInit` right after `initMultiUser` has resolved
; `$INSTDIR` from the registry, so redirect the legacy default to the renamed
; directory here. Any other (user-chosen) install path is left untouched, and
; after the install the registry value is rewritten to the new directory.
; ---------------------------------------------------------------------------
!macro customInit
  StrCpy $0 "$LocalAppData\Programs\thunder-player"
  ${If} $INSTDIR == $0
    StrCpy $INSTDIR "$LocalAppData\Programs\xiaobai-player"
  ${EndIf}
!macroend