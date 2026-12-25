$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $compiler)) { throw "C# compiler not found: $compiler" }
$projectRoot = Split-Path -Parent $PSScriptRoot
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('harvionyx-hold-gate-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempRoot | Out-Null
try {
  $output = Join-Path $tempRoot 'CapsLockHoldGateTests.exe'
  & $compiler /nologo /target:exe /platform:x64 /optimize+ "/out:$output" `
    (Join-Path $projectRoot 'native\CapsLockHoldGate.cs') `
    (Join-Path $projectRoot 'tests\native\CapsLockHoldGate.test.cs')
  if ($LASTEXITCODE -ne 0) { throw "Caps Lock hold-gate test compilation failed with code $LASTEXITCODE" }
  & $output
  if ($LASTEXITCODE -ne 0) { throw "Caps Lock hold-gate tests failed with code $LASTEXITCODE" }
  $helper = Join-Path $tempRoot 'HarvionyxKeyboardHook.exe'
  $wpf = Join-Path (Split-Path $compiler) 'WPF'
  $uiaRefs = @('UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll') | ForEach-Object { '/r:' + (Join-Path $wpf $_) }
  & $compiler /nologo /target:exe /platform:x64 /optimize+ "/out:$helper" /codepage:65001 @uiaRefs `
    (Join-Path $projectRoot 'native\KeyboardHook.cs') `
    (Join-Path $projectRoot 'native\CapsLockHoldGate.cs') `
    (Join-Path $projectRoot 'native\AudioMuteLease.cs') `
    (Join-Path $projectRoot 'native\AudioDucker.cs') `
    (Join-Path $projectRoot 'native\FocusedContext.cs') `
    (Join-Path $projectRoot 'native\MouseHook.cs') `
    (Join-Path $projectRoot 'native\ClipboardKeeper.cs')
  if ($LASTEXITCODE -ne 0) { throw "Native keyboard helper compilation failed with code $LASTEXITCODE" }
  $stream = [System.IO.File]::OpenRead($helper)
  try {
    $reader = [System.IO.BinaryReader]::new($stream)
    $stream.Position = 0x3c
    $peOffset = $reader.ReadInt32()
    $stream.Position = $peOffset
    if ($reader.ReadUInt32() -ne 0x00004550 -or $reader.ReadUInt16() -ne 0x8664) { throw 'Compiled keyboard helper is not an x64 PE.' }
    Write-Output "PASS: Native keyboard helper compiles as x64 ($((Get-Item -LiteralPath $helper).Length) bytes)"
  } finally { $stream.Dispose() }
}
finally {
  Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
}
