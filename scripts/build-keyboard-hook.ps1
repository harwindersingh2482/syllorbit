$OutputPath = $null
if ($args.Count -gt 0) { $OutputPath = $args[0] }
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $compiler)) { throw "C# compiler not found: $compiler" }
$projectRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $projectRoot 'native\KeyboardHook.cs'
$gateSource = Join-Path $projectRoot 'native\CapsLockHoldGate.cs'
$audioMuteSource = Join-Path $projectRoot 'native\AudioMuteLease.cs'
$audioDuckerSource = Join-Path $projectRoot 'native\AudioDucker.cs'
$contextSource = Join-Path $projectRoot 'native\FocusedContext.cs'
$mouseSource = Join-Path $projectRoot 'native\MouseHook.cs'
$clipboardSource = Join-Path $projectRoot 'native\ClipboardKeeper.cs'
$wpf = Join-Path (Split-Path -Parent $compiler) 'WPF'
$uiaRefs = @('UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll') | ForEach-Object { '/r:' + (Join-Path $wpf $_) }
$output = if ($OutputPath) { [System.IO.Path]::GetFullPath($OutputPath) } else { Join-Path $projectRoot 'native\HarvionyxKeyboardHook.exe' }
& $compiler /nologo /target:exe /platform:x64 /optimize+ "/out:$output" /codepage:65001 @uiaRefs $source $gateSource $audioMuteSource $audioDuckerSource $contextSource $mouseSource $clipboardSource
if ($LASTEXITCODE -ne 0) { throw "Keyboard hook compilation failed with code $LASTEXITCODE" }
Write-Output "Built $output"
