; The app writes its opt-in "Start with Windows" entry through
; app.setLoginItemSettings(), which NSIS knows nothing about.
;
; An in-place upgrade runs the previous uninstaller first. Older builds delete
; this entry while uninstalling, so save it before the upgrade and restore it
; after the new files are in place. The guard below also keeps future upgrades
; (whose uninstaller already has this script) from deleting it. A real
; uninstall still removes the entry.

!ifndef BUILD_UNINSTALLER
  Var /GLOBAL startupEntryBackup
  Var /GLOBAL startupUninstallKey
!endif

!macro customInit
  StrCpy $startupEntryBackup ""

  ; Preserve the value only when an existing installation is being replaced.
  ReadRegStr $startupUninstallKey HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  ${if} $startupUninstallKey == ""
    ReadRegStr $startupUninstallKey HKLM "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  ${endIf}

  ${if} $startupUninstallKey != ""
    ReadRegStr $startupEntryBackup HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.dolfijn.soundboard"
  ${endIf}
!macroend

!macro customInstall
  ${if} $startupEntryBackup != ""
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.dolfijn.soundboard" "$startupEntryBackup"
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.dolfijn.soundboard"
  ${endIf}
!macroend
