# Installs the Setup exe from release/ in silence on a clean Windows runner,
# starts the app and reads its version over the debug port. Run from the repo root.
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force tests-out | Out-Null
$version = (node -p "require('./package.json').version").Trim()
$setup = Get-ChildItem 'release/Sidetone-Setup-*.exe' | Select-Object -First 1 -ExpandProperty FullName
if (-not $setup) { Write-Host '=== FAIL no Setup exe in release/'; exit 1 }
# The silent per-user install lands here; the guard below proves it is empty.
$installed = Join-Path $env:LOCALAPPDATA 'Programs\Sidetone'
if (Test-Path $installed) { Write-Host "=== FAIL already installed: $installed"; exit 1 }

Write-Host "=== install $setup"
$installer = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
if ($installer.ExitCode -ne 0) { Write-Host "=== FAIL installer exit $($installer.ExitCode)"; exit 1 }

# The uninstall entry proves the installer registered itself.
$entry = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall' |
  Get-ItemProperty -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -like 'Sidetone*' } | Select-Object -First 1
if (-not $entry) { Write-Host '=== FAIL no uninstall entry after the install'; exit 1 }
$exe = Join-Path $installed 'Sidetone.exe'
if (-not (Test-Path $exe)) { Write-Host "=== FAIL no app in $installed"; exit 1 }
Write-Host "=== installed $exe"

Get-Process Sidetone -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
$app = Start-Process -FilePath $exe -ArgumentList '--remote-debugging-port=9222' -PassThru
Write-Host "=== start $exe (pid $($app.Id))"
$ready = $false
for ($i = 0; $i -lt 45; $i++) {
  try {
    Invoke-RestMethod 'http://127.0.0.1:9222/json/list' -TimeoutSec 2 | Out-Null
    $ready = $true
    break
  } catch { Start-Sleep -Seconds 2 }
}
if (-not $ready) { Write-Host '=== FAIL the app did not open its debug port'; exit 1 }
Start-Sleep -Seconds 6

node tests/containers/package-check.mjs version 9222 | Set-Content 'tests-out/win-run.jsonl' -Encoding utf8NoBOM
node tests/containers/package-check.mjs verify 'tests-out/win-run.jsonl' $version
if ($LASTEXITCODE -ne 0) { Write-Host '=== FAIL the app did not pass its start check'; exit 1 }
Write-Host '=== done'
