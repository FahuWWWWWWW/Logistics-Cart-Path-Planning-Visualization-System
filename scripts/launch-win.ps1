#Requires -Version 5.1
<#
.SYNOPSIS
  GC-2027 自主物流底盘工作台 - Windows 无黑框静默启动器
  1. 检测 localhost:8899 后台服务是否已运行（防重复启动进程）
  2. 若未运行则静默拉起 node server/index.mjs --port 8899 并等待健康检查就绪
  3. 自动以 Edge / Chrome --app 独立无地址栏应用窗口打开工作台
#>

param(
  [int]$Port = 8899
)

$ErrorActionPreference = 'SilentlyContinue'
$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Url = "http://localhost:$Port"
$HealthUrl = "$Url/api/health"
$ServerScript = Join-Path $ProjectDir "server\index.mjs"
$DistIndex = Join-Path $ProjectDir "dist\index.html"

function Test-WorkbenchHealth {
  try {
    $res = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 1
    return [bool]$res.ok
  } catch {
    return $false
  }
}

# 1. 如服务尚未运行，静默启动后端（含 PWA 静态托管与远程 WS 串口桥）
if (-not (Test-WorkbenchHealth)) {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show("未检测到 Node.js，请先安装 Node.js >= 18 后再启动。", "GC-2027 工作台启动失败", 0, 16) | Out-Null
    exit 1
  }

  # 若 dist 缺失则先自动构建一次
  if (-not (Test-Path $DistIndex)) {
    Start-Process -FilePath "npm.cmd" -ArgumentList "run build" -WorkingDirectory $ProjectDir -WindowStyle Hidden -Wait
  }

  Start-Process `
    -FilePath $nodeCmd.Source `
    -ArgumentList @("`"$ServerScript`"", "--port", "$Port") `
    -WorkingDirectory $ProjectDir `
    -WindowStyle Hidden

  # 等待服务健康检查通过（最多 8 秒）
  for ($i = 0; $i -lt 32; $i++) {
    Start-Sleep -Milliseconds 250
    if (Test-WorkbenchHealth) { break }
  }
}

# 2. 以 Edge / Chrome --app 独立无地址栏桌面窗口打开
$browserCandidates = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)

$launched = $false
foreach ($exe in $browserCandidates) {
  if ($exe -and (Test-Path $exe)) {
    Start-Process -FilePath $exe -ArgumentList @("--app=$Url", "--window-size=1440,900")
    $launched = $true
    break
  }
}

if (-not $launched) {
  Start-Process $Url
}
