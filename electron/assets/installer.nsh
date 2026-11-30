; Ajouts à l'installateur de TennoPath (inclus automatiquement par electron-builder).
; La langue choisie au début de l'installation (français ou anglais) devient la langue de
; l'application : elle est écrite dans language.txt, que l'application lit à son démarrage.
!macro customInstall
  FileOpen $0 "$INSTDIR\language.txt" w
  ${If} $LANGUAGE == 1036
    FileWrite $0 "fr"
  ${Else}
    FileWrite $0 "en"
  ${EndIf}
  FileClose $0
!macroend
