!include "${__FILEDIR__}\core-hashes.nsh"

!macro NSIS_HOOK_POSTINSTALL
  nsExec::ExecToLog '"$INSTDIR\resources\super-clash-service-install.exe" --install-core "$INSTDIR\super-clash-mihomo.exe" --sha256 "${MIHOMO_SHA256}"'
  Pop $0
  ${If} $0 != 0
    Abort "Could not register the Super Clash core."
  ${EndIf}
  nsExec::ExecToLog '"$INSTDIR\resources\super-clash-service-install.exe" --install-core "$INSTDIR\super-clash-mihomo-alpha.exe" --sha256 "${MIHOMO_ALPHA_SHA256}"'
  Pop $0
  ${If} $0 != 0
    Abort "Could not register the bundled alternate core."
  ${EndIf}
  ; Windows can reuse icons cached for executables replaced in place.
  !insertmacro UPDATEFILEASSOC
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} ${FileExists} "$INSTDIR\resources\super-clash-service-uninstall.exe"
    nsExec::ExecToLog '"$INSTDIR\resources\super-clash-service-uninstall.exe"'
    Pop $0
    ${If} $0 != 0
      Abort "Could not stop and remove the Super Clash service."
    ${EndIf}
  ${EndIf}
!macroend
