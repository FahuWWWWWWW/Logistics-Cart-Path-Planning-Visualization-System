#Requires -Version 5.1
<#
.SYNOPSIS
  在 Windows 桌面创建「GC-2027 物流底盘工作台」无黑框一键启动快捷方式
  使用独立 scripts\launch-win.ps1 与自定义 public\icon.ico 图标，双击秒开独立桌面窗口
#>

$ErrorActionPreference = 'Stop'
$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$StartMenuDir = [Environment]::GetFolderPath("Programs")
$ShortcutPath = Join-Path $DesktopDir "GC-2027 物流底盘工作台.lnk"
$StartMenuPath = Join-Path $StartMenuDir "GC-2027 物流底盘工作台.lnk"
$ElectronExe = Join-Path $ProjectDir "release\win-unpacked\GC2027-Workbench.exe"
$ElectronWorkDir = Join-Path $ProjectDir "release\win-unpacked"
$LaunchScript = Join-Path $ProjectDir "scripts\launch-win.ps1"
$IconPath = if (Test-Path (Join-Path $ProjectDir "build-assets\icon.ico")) {
  Join-Path $ProjectDir "build-assets\icon.ico"
} else {
  Join-Path $ProjectDir "public\icon.ico"
}

$WshShell = New-Object -ComObject WScript.Shell
$useElectron = Test-Path $ElectronExe

if (-not $useElectron -and -not (Test-Path (Join-Path $ProjectDir "dist\index.html"))) {
  Write-Host "⏳ 未检测到 dist/，正在自动执行 npm run build..." -ForegroundColor Yellow
  Push-Location $ProjectDir
  try {
    & npm.cmd run build
  } finally {
    Pop-Location
  }
}

foreach ($dest in @($ShortcutPath, $StartMenuPath)) {
  $Shortcut = $WshShell.CreateShortcut($dest)
  if ($useElectron) {
    $Shortcut.TargetPath = $ElectronExe
    $Shortcut.Arguments = ""
    $Shortcut.WorkingDirectory = $ElectronWorkDir
    $Shortcut.Description = "GC-2027 自主物流底盘独立桌面地面站 (Electron)"
  } else {
    $Shortcut.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $Shortcut.Arguments = "-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File `"$LaunchScript`""
    $Shortcut.WorkingDirectory = $ProjectDir
    $Shortcut.Description = "2027 工创赛物流小车路径规划与遥测 HUD 工作台"
  }
  if (Test-Path $IconPath) {
    $Shortcut.IconLocation = "$IconPath,0"
  }
  $Shortcut.Save()
}

Write-Host "✅ 已安装快捷方式到桌面与开始菜单: $ShortcutPath" -ForegroundColor Green
if ($useElectron) {
  Write-Host "   模式: 独立 Electron 桌面应用 ($ElectronExe)" -ForegroundColor Cyan
} else {
  Write-Host "   模式: 本地服务独立窗口（运行 npm run dist:win 后重跑本脚本即可切换为独立 Electron 应用）" -ForegroundColor Cyan
}
