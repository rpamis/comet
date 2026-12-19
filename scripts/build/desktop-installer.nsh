!ifndef BUILD_UNINSTALLER
; NSIS uses the last InstallDir component when browsing, even for a drive root.
; The assisted installer still selects the actual per-user or machine default.
InstallDir "$LOCALAPPDATA\Programs\${APP_FILENAME}"

; Defer shortcut creation until Finish. Keep the normal uninstaller cleanup.
!define DO_NOT_CREATE_DESKTOP_SHORTCUT
!define MUI_FINISHPAGE_SHOWREADME
Var desktopShortcutLabel
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$desktopShortcutLabel"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION "CreateDesktopShortcut"

!macro customInit
  StrCpy $desktopShortcutLabel "Create a desktop shortcut"
  ${If} $LANGUAGE == ${LANG_SIMPCHINESE}
    StrCpy $desktopShortcutLabel "创建桌面快捷方式"
  ${ElseIf} $LANGUAGE == ${LANG_TRADCHINESE}
    StrCpy $desktopShortcutLabel "建立桌面捷徑"
  ${EndIf}
!macroend

!macro customHeader
  Function CreateDesktopShortcut
    ${IfNot} ${isNoDesktopShortcut}
      SetOutPath "$INSTDIR"
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${EndIf}
  FunctionEnd
!macroend

!macro customInstall
  ; Silent installs never display the finish page.
  !undef DO_NOT_CREATE_DESKTOP_SHORTCUT
  ${If} ${Silent}
    !insertmacro addDesktopLink $keepShortcuts
  ${EndIf}
!macroend
!endif
