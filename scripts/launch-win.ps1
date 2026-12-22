#Requires -Version 5.1
param(
  [int]$Port = 8899
)

$ErrorActionPreference = 'SilentlyContinue'
$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Url = "http://localhost:$Port"
$HealthUrl = "http://127.0.0.1:$Port/api/health"
$ServerScript = Join-Path $ProjectDir "server\index.mjs"
$DistIndex = Join-Path $ProjectDir "dist\index.html"

function Test-WorkbenchHealth {
  try {
    $req = [System.Net.HttpWebRequest]::Create($HealthUrl)
    $req.Method = "GET"
    $req.Proxy = $null
    $req.Timeout = 600
    $req.ReadWriteTimeout = 600
    $resp = $req.GetResponse()
    $code = [int]$resp.StatusCode
    $resp.Close()
    return ($code -eq 200)
  } catch {
    return $false
  }
}

# 1. Start background server only if port is not already serving workbench
if (-not (Test-WorkbenchHealth)) {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show("Node.js not found. Please install Node.js >= 18.", "GC-2027 Workbench", 0, 16) | Out-Null
    exit 1
  }

  if (-not (Test-Path $DistIndex)) {
    Start-Process -FilePath "npm.cmd" -ArgumentList "run build" -WorkingDirectory $ProjectDir -WindowStyle Hidden -Wait
  }

  Start-Process `
    -FilePath $nodeCmd.Source `
    -ArgumentList @("`"$ServerScript`"", "--port", "$Port") `
    -WorkingDirectory $ProjectDir `
    -WindowStyle Hidden

  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 200
    if (Test-WorkbenchHealth) { break }
  }
}

# 2. Launch standalone frameless app window via Edge or Chrome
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
