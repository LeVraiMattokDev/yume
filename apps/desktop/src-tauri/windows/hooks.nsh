; Updates copy over the old files without removing any. better-sqlite3 12 kept its
; module in build\Release, and version 13 still loads that one first if it is there.
!macro NSIS_HOOK_POSTINSTALL
  RMDir /r "$INSTDIR\daemon\node_modules\better-sqlite3\build"
!macroend
