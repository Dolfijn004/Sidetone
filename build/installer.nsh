; The app writes its opt-in "Start with Windows" entry through
; app.setLoginItemSettings(), which NSIS knows nothing about. Remove it during
; uninstall, or Windows keeps trying to launch a path that no longer exists.
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.dolfijn.soundboard"
!macroend
