# Starts the packaged meter and checks it stays up and keeps answering.
#
#   ./scripts/start-check.ps1                 the newest dist/<name>-v<version>-windows-x64
#   ./scripts/start-check.ps1 -Exe <path>     that glass-cannon.exe
#   ./scripts/start-check.ps1 -Seconds 30     watch for longer (20 by default)
#
# Every window's page loads when the meter starts and asks the app for what it shows, on
# the main thread. A command that takes a lock it already holds, or panics, stops the whole
# app there: v0.48.0 froze three seconds after starting, and no test ran that code. This
# runs it: the meter starts on empty data and browser folders of its own (never the real
# ones), and fails the check if it exits, shows no window, or its window stops answering.

param([string]$Exe, [int]$Seconds = 20)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

if (-not $Exe) {
  $newest = Get-ChildItem (Join-Path $Root 'dist') -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path (Join-Path $_.FullName 'glass-cannon.exe') } |
    Sort-Object LastWriteTime | Select-Object -Last 1
  if (-not $newest) { throw 'nothing packaged in dist: run ./scripts/package.ps1 first, or pass -Exe' }
  $Exe = Join-Path $newest.FullName 'glass-cannon.exe'
}
$Exe = (Resolve-Path $Exe).Path

$scratch = Join-Path ([System.IO.Path]::GetTempPath()) "glass-cannon-start-check-$PID"
if (Test-Path $scratch) { Remove-Item -Recurse -Force $scratch }
New-Item -ItemType Directory -Force "$scratch\appdata", "$scratch\webview" | Out-Null
$errors = Join-Path $scratch 'stderr.txt'

# The meter's data folder is %APPDATA%\io.github.xinjalin.glass-cannon, and WebView2 takes
# its own from this variable when it's set.
$env:APPDATA = "$scratch\appdata"
$env:WEBVIEW2_USER_DATA_FOLDER = "$scratch\webview"

Write-Host "starting $Exe"
$app = Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe) -PassThru -RedirectStandardError $errors
$failed = $null
$window = $false
try {
  for ($s = 1; $s -le $Seconds; $s++) {
    Start-Sleep -Seconds 1
    $app.Refresh()
    if ($app.HasExited) {
      $said = (Get-Content $errors -Raw -ErrorAction SilentlyContinue)
      $failed = "it exited after $s s with code $($app.ExitCode)" + $(if ($said) { ":`n$said" })
      break
    }
    if ($app.MainWindowHandle -ne [IntPtr]::Zero) {
      $window = $true
      # False once the window has left a message unanswered for 5 seconds.
      if (-not $app.Responding) {
        $failed = "its window stopped answering $s s after it started (a command on the main thread that never returns?)"
        break
      }
    }
  }
  if (-not $failed -and -not $window) { $failed = "it showed no window in $Seconds s" }
} finally {
  if (-not $app.HasExited) {
    Stop-Process -Id $app.Id -Force
    $app.WaitForExit()
  }
  # Its browser processes go with it; any that don't are named by the scratch folder.
  Start-Sleep -Seconds 2
  Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" |
    Where-Object { $_.CommandLine -like "*$scratch*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Remove-Item -Recurse -Force $scratch -ErrorAction SilentlyContinue
}

if ($failed) { throw "start check failed: $failed" }
Write-Host "start check passed: up and answering for $Seconds s"
