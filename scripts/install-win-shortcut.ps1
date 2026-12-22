#Requires -Version 5.1
<#
.SYNOPSIS
  在 Windows 桌面创建「GC-2027 物流底盘工作台」无黑框一键启动快捷方式
  使用独立 scripts\launch-win.ps1 与自定义 public\icon.ico 图标，双击秒开独立桌面窗口
#>

$ErrorActionPreference = 'Stop'
$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $DesktopDir "GC-2027 物流底盘工作台.lnk"
$LaunchScript = Join-Path $ProjectDir "scripts\launch-win.ps1"
$IconPath = Join-Path $ProjectDir "public\icon.ico"

# 若尚无 dist/ 构建产物，安装快捷方式时顺手自动构建好，确保首次双击秒开
if (-not (Test-Path (Join-Path $ProjectDir "dist\index.html"))) {
  Write-Host "⏳ 首次安装未检测到 dist/，正在自动执行 npm run build..." -ForegroundColor Yellow
  Push-Location $ProjectDir
  try {
    & npm.cmd run build
  } finally {
    Pop-Location
  }
}

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$Shortcut.Arguments = "-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File `"$LaunchScript`""
$Shortcut.WorkingDirectory = $ProjectDir
$Shortcut.Description = "2027 工创赛物流小车路径规划与遥测 HUD 工作台"
if (Test-Path $IconPath) {
  $Shortcut.IconLocation = "$IconPath,0"
}
$Shortcut.Save()

Write-Host "✅ 已在桌面创建快捷方式: $ShortcutPath" -ForegroundColor Green
Write-Host "   双击桌面图标即可静默拉起后台服务（含远程 WS 串口桥），并以独立无地址栏应用窗口打开。" -ForegroundColor Cyan
