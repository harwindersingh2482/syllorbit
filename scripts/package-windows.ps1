$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$builder = Join-Path $root 'node_modules\electron-builder\cli.js'
$python = if ($env:HARVIONYX_PYTHON) { $env:HARVIONYX_PYTHON } else { 'python' }
$pyInstaller = & $python -c "import importlib.util; print('yes' if importlib.util.find_spec('PyInstaller') else 'no')"
if (-not (Test-Path -LiteralPath $builder -PathType Leaf) -or $pyInstaller -ne 'yes') {
  $missing = @()
  if (-not (Test-Path -LiteralPath $builder -PathType Leaf)) { $missing += 'electron-builder 26.18.1 is not installed in node_modules or locked in package-lock.json; resolve it with npm install --save-dev --save-exact electron-builder@26.18.1.' }
  if ($pyInstaller -ne 'yes') { $missing += 'PyInstaller 6.22.3 is not installed in the Python 3.11 x64 build interpreter; install python\requirements-build.txt.' }
  throw "Windows packaging prerequisites are missing: $($missing -join ' ') Dependency installation was not attempted by this script."
}
Push-Location $root
try {
  powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts\generate-installer-art.ps1
  if ($LASTEXITCODE -ne 0) { throw "Installer artwork generation failed ($LASTEXITCODE)" }
  node scripts/update-release.cjs check
  if ($LASTEXITCODE -ne 0) { throw "Run node scripts/update-release.cjs init on the release machine first." }
  npm run verify:acceptance-build
  if ($LASTEXITCODE -ne 0) { throw "Acceptance build failed ($LASTEXITCODE)" }
  powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts\build-python-worker.ps1
  if ($LASTEXITCODE -ne 0) { throw "Python worker packaging failed ($LASTEXITCODE)" }
  node $builder --win nsis --x64
  if ($LASTEXITCODE -ne 0) { throw "electron-builder failed ($LASTEXITCODE)" }
  $version = node -p "require('./package.json').version"
  node scripts/check-parts.cjs release/win-unpacked/resources "release/Syllorbit-$version-x64-Setup.exe"
  if ($LASTEXITCODE -ne 0) { throw "The build holds a part that may not ship ($LASTEXITCODE)" }
  powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts\build-branded-setup.ps1
  if ($LASTEXITCODE -ne 0) { throw "Branded setup packaging failed ($LASTEXITCODE)" }
} finally { Pop-Location }
