; NSIS 安装 / 卸载钩子
;
; 背景：
; - v1.2.0 及更早版本 productName 是 mccash，安装目录 %LOCALAPPDATA%\mccash，
;   卸载注册表键是 ...\Uninstall\mccash；v1.2.1 起产品名改成「开发者收益平台」，
;   安装目录变成 %LOCALAPPDATA%\开发者收益平台，因此新安装器不会自动清理旧的那套。
; - 旧版本程序带 requireAdministrator 清单（以管理员权限运行），普通权限的安装器
;   关不掉它（哪怕窗口关了，还可能缩在托盘里），于是会卡在「旧版本运行中，装不了」。

!macro NSIS_HOOK_PREINSTALL
  ; 1) 结束可能还在运行的旧进程（含托盘里的）
  ExecWait 'taskkill /F /IM ${MAINBINARYNAME}.exe'
  ExecWait 'taskkill /F /IM "开发者收益平台.exe"'

  ; 2) 清理旧产品名 mccash 的安装（v1.2.0 及更早）
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mccash"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\mccash"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\mccash.exe"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\mccash.exe"
  ${If} $INSTDIR != "$LOCALAPPDATA\mccash"
    RMDir /r "$LOCALAPPDATA\mccash"
  ${EndIf}
  Delete "$DESKTOP\mccash.lnk"
  Delete "$SMPROGRAMS\mccash.lnk"
  RMDir /r "$SMPROGRAMS\mccash"

  ; 注：用户数据目录 %LOCALAPPDATA%\io.github.lebedevski.mccash 保留，登录态不会丢
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; 桌面快捷方式默认要用户在完成页勾选才会创建，没勾的话就只剩旧版留下的 mccash 快捷方式。
  ; 这里补一个中文名的（除非显式传了 /NS）。
  ${If} $NoShortcutMode != 1
    CreateShortcut "$DESKTOP\开发者收益平台.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
  ${EndIf}
!macroend
