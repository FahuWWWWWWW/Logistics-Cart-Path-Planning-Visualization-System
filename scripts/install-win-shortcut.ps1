#Requires -Version 5.1
<#
.SYNOPSIS
  在 Windows 桌面创建「GC-2027 物流底盘工作台」无黑框一键启动快捷方式
  双击后自动在后台启动本地服务（含远程 WS 串口桥），并以 Edge/Chrome --app 独立窗口打开
#>

$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $DesktopDir "GC-2027 物流底盘工作台.lnk"

$NodePath = (Get-Command node -ErrorAction Stop).Source
$ServerScript = Join-Path $ProjectDir "server\index.mjs"

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = "powershell.exe"
$Shortcut.Arguments = "-WindowStyle Hidden -NoProfile -Command `"Set-Location '$ProjectDir'; Start-Process -WindowStyle Hidden -FilePath '$NodePath' -ArgumentList '\`"$ServerScript\`" --app'`""
$Shortcut.WorkingDirectory = $ProjectDir
$Shortcut.Description = "2027 工创赛物流小车路径规划与遥测 HUD 工作台"
$Shortcut.Save()

Write-Host "✅ 已在桌面创建快捷方式: $ShortcutPath" -ForegroundColor Green
Write-Host "   双击即可静默拉起服务（含 WS 串口桥）并以独立应用窗口打开。" -ForegroundColor Cyan
