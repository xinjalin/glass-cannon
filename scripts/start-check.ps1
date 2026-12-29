# Starts the packaged meter, opens every page of its launcher, and checks it stays up and
# keeps answering.
#
#   ./scripts/start-check.ps1                 the newest dist/<name>-v<version>-windows-x64
#   ./scripts/start-check.ps1 -Exe <path>     that glass-cannon.exe
#   ./scripts/start-check.ps1 -Seconds 30     watch for longer (20 by default); the page walk
#                                             is waited for whatever this says
#
# Each page asks the app for what it shows as it loads, on the main thread. A command that
# takes a lock it already holds, or panics, stops the whole app there: v0.48.0 froze three
# seconds after starting, and no test ran that code. This runs it: the meter starts on empty
# data and browser folders of its own (never the real ones) with --walk-pages, which opens
# every page twice, with everything that goes online off, and writes down which reported ready
# (src/walk.rs). The check fails if a page didn't, or had an error as it loaded; and if the
# meter exits, shows no window, or its window stops answering and doesn't start again.
#
# A window that misses once isn't a freeze: on a slow machine the meter spends its first
# seconds making its windows (each one's browser part, on the main thread), and a single
# one of those can take longer than the five seconds a window gets to answer in. Two
# release builds of v0.52.0 failed on that. So a miss is reported, with every thread's
# stack if the machine has a debugger (cdb, as the CI machines do), and the check fails
# only when the window has gone 20 seconds without answering, or isn't answering when the
# watch ends.

param([string]$Exe, [int]$Seconds = 20)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
# The walk takes about 40 seconds; no longer than this, however slow the machine.
$WalkSeconds = 300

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
$walkLog = "$scratch\appdata\io.github.xinjalin.glass-cannon\page-walk.log"

# The meter's data folder is %APPDATA%\io.github.xinjalin.glass-cannon, and WebView2 takes
# its own from this variable when it's set.
$env:APPDATA = "$scratch\appdata"
$env:WEBVIEW2_USER_DATA_FOLDER = "$scratch\webview"

Write-Host "starting $Exe"
$app = Start-Process -FilePath $Exe -ArgumentList '--walk-pages' -WorkingDirectory (Split-Path $Exe) -PassThru -RedirectStandardError $errors
$failed = $null
$window = $false
# How many times in a row the window hasn't answered (each wait is 5 seconds), when that
# began, and the misses it came back from.
$misses = 0
$since = 0
$slow = @()
# How the page walk ended ('done: ...' or 'failed: ...'), once it has.
$walk = $null
$clock = [System.Diagnostics.Stopwatch]::StartNew()
$at = { [int][Math]::Round($clock.Elapsed.TotalSeconds) }

# Every thread's stack, where there's a debugger to ask: what the meter was doing.
function Write-Stacks($process) {
  $cdb = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe', 'C:\Program Files\Windows Kits\10\Debuggers\x64\cdb.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $cdb) { Write-Host '(no cdb here to say what it was doing)'; return }
  Write-Host '---- every thread, as it was:'
  & $cdb.FullName -pv -p $process.Id -y (Join-Path $Root 'target/release') -lines -c '~*kn 40; qd' 2>&1 |
    Select-Object -Last 700 | ForEach-Object { Write-Host $_ }
  Write-Host '---- end of threads'
}

# The walk's lines so far (the meter may be writing one: then the next look has it).
function Read-Walk {
  try { @(Get-Content $walkLog -Encoding UTF8 -ErrorAction Stop) } catch { @() }
}

try {
  while ($clock.Elapsed.TotalSeconds -lt $Seconds -or $misses -or -not $walk) {
    Start-Sleep -Seconds 1
    $app.Refresh()
    if ($app.HasExited) {
      $said = (Get-Content $errors -Raw -ErrorAction SilentlyContinue)
      $failed = "it exited after $(& $at) s with code $($app.ExitCode)" + $(if ($said) { ":`n$said" })
      break
    }
    if (-not $walk) {
      $walk = Read-Walk | Where-Object { $_ -match '^(done|failed): ' } | Select-Object -Last 1
      if (-not $walk -and $clock.Elapsed.TotalSeconds -gt $WalkSeconds) {
        $failed = "it hadn't been through its pages in $WalkSeconds s"
        Write-Stacks $app
        break
      }
    }
    if ($app.MainWindowHandle -eq [IntPtr]::Zero) { continue }
    $window = $true
    # False once the window has left a message unanswered for 5 seconds.
    if ($app.Responding) {
      if ($misses) {
        $slow += "from $since s to $(& $at) s"
        Write-Host "its window answered again $(& $at) s after it started"
        $misses = 0
      }
      continue
    }
    $misses++
    if ($misses -eq 1) {
      $since = [Math]::Max(0, (& $at) - 5)
      Write-Host "its window didn't answer for 5 s, from about $since s after it started"
      Write-Stacks $app
    }
    if ($misses -ge 4) {
      $failed = "its window stopped answering about $since s after it started and hadn't answered again by $(& $at) s (a command on the main thread that never returns?)"
      break
    }
  }
  $lines = Read-Walk
  $lines | ForEach-Object { Write-Host "  $_" }
  if (-not $failed -and -not $window) { $failed = "it showed no window in $Seconds s" }
  if (-not $failed -and $walk -notmatch '^done: ') { $failed = "not every page came up: $(@($lines | Where-Object { $_ -match '^FAILED ' }) -join '; ')" }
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
Write-Host ("start check passed: every page opened, up and answering for $(& $at) s" + $(if ($slow) { " (slow to answer $($slow -join ', '): a slow start, not a freeze)" }))
