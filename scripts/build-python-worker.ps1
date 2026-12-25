$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$python = if ($env:HARVIONYX_PYTHON) { $env:HARVIONYX_PYTHON } else { 'python' }
$spec = & $python -c "import struct,sys; print('{}|{}'.format('{}.{}'.format(sys.version_info.major,sys.version_info.minor),struct.calcsize('P')*8))"
if ($LASTEXITCODE -ne 0 -or $spec -ne '3.11|64') { throw "Worker packaging requires the verified Python 3.11 x64 build interpreter; found '$spec'. Set HARVIONYX_PYTHON to the build interpreter." }
& $python -m PyInstaller --version
if ($LASTEXITCODE -ne 0) { throw 'PyInstaller is not installed in the build interpreter. Install the worker build requirements in an authorized build environment first.' }
$versions = & $python -c "import av, ctranslate2, faster_whisper, PyInstaller, platform, struct, sys; print('{}|{}|{}|{}|{}|{}'.format(platform.machine(), struct.calcsize('P')*8, faster_whisper.__version__, ctranslate2.__version__, av.__version__, PyInstaller.__version__))"
if ($LASTEXITCODE -ne 0) { throw 'Could not import the locked faster-whisper, CTranslate2, AV and PyInstaller build dependencies.' }
$expected = 'AMD64|64|1.2.1|4.9.0|18.1.1+syllorbit.lgpl|6.22.3'
if ($versions -ne $expected) { throw "Worker build dependency mismatch. Expected '$expected', found '$versions'. Install python\requirements-build.txt in the verified Python 3.11 x64 environment." }
$source = Join-Path $root 'python\transcribe.py'
$dist = Join-Path $root 'python\dist'
$work = Join-Path $root 'python\build'
$avLibDir = & $python -c "import av; from pathlib import Path; print(Path(av.__file__).parent.parent / 'av.libs')"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $avLibDir -PathType Container)) { throw "PyAV wheel's bundled FFmpeg DLL directory was not found: $avLibDir" }
$avDlls = Get-ChildItem -LiteralPath $avLibDir -Filter '*.dll' -File
if (-not $avDlls) { throw "PyAV's FFmpeg DLL directory is empty: $avLibDir" }
$pyInstallerArgs = @('--noconfirm', '--clean', '--onedir', '--name', 'HarvionyxWhisperWorker', '--distpath', $dist, '--workpath', $work, '--collect-all', 'faster_whisper', '--collect-all', 'ctranslate2', '--collect-all', 'av', '--collect-all', 'huggingface_hub', '--collect-all', 'tokenizers', '--copy-metadata', 'faster-whisper')
foreach ($dll in $avDlls) { $pyInstallerArgs += @('--add-binary', "$($dll.FullName);av.libs") }
$pyInstallerArgs += $source
& $python -m PyInstaller @pyInstallerArgs
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed with exit code $LASTEXITCODE" }
$worker = Join-Path $dist 'HarvionyxWhisperWorker\HarvionyxWhisperWorker.exe'
if (-not (Test-Path -LiteralPath $worker -PathType Leaf)) { throw "Expected bundled worker was not produced: $worker" }
$workerDir = Split-Path -Parent $worker
# An NVIDIA file the wheel carries but nothing loads; its terms do not suit this app.
Remove-Item -LiteralPath (Join-Path $workerDir '_internal\ctranslate2\cudnn64_9.dll') -ErrorAction SilentlyContinue
# Intel's OpenMP file makes way for LLVM's; scripts\openmp\replace.py says why and how.
$tools = Join-Path $work 'openmp-tools'
& $python -m pip install --quiet --disable-pip-version-check --target $tools --only-binary :all: --require-hashes -r (Join-Path $PSScriptRoot 'openmp\tools.txt')
if ($LASTEXITCODE -ne 0) { throw 'Could not install the tools that build the OpenMP adapter.' }
$pythonPath = $env:PYTHONPATH
try {
  $env:PYTHONPATH = $tools
  & $python (Join-Path $PSScriptRoot 'openmp\replace.py') (Join-Path $workerDir '_internal\ctranslate2')
  if ($LASTEXITCODE -ne 0) { throw 'The OpenMP runtime was not replaced.' }
} finally { $env:PYTHONPATH = $pythonPath }
$bundleFiles = Get-ChildItem -LiteralPath $workerDir -File -Recurse
$requiredPatterns = @('*python311.dll', '*ctranslate2\ctranslate2.dll', '*ctranslate2\libiomp5md.dll', '*ctranslate2\libomp.dll', '*ctranslate2\_ext*.pyd', '*av\_core*.pyd', '*av\audio\*.pyd', '*av.libs\avcodec-*.dll', '*av.libs\avformat-*.dll')
foreach ($pattern in $requiredPatterns) {
  $found = $bundleFiles | Where-Object { $_.FullName.Substring($workerDir.Length + 1) -like $pattern }
  if (-not $found) { throw "Packaged worker is missing required standalone runtime component '$pattern'." }
}
Write-Output "Built bundled Whisper worker: $worker"
Write-Output "Verified $($bundleFiles.Count) worker files including Python 3.11, CTranslate2/OpenMP, PyAV modules, and PyAV-bundled FFmpeg DLLs."
