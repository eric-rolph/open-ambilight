# Build the optional Windows desktop helper with the VS C++ tools and Windows SDK 26100.
param([string]$BuildDir = (Join-Path ([IO.Path]::GetTempPath()) 'OpenAmbilight\spotify-meter'))
$ErrorActionPreference = 'Stop'
$finder = Join-Path "${env:ProgramFiles(x86)}" 'Microsoft Visual Studio\Installer\vswhere.exe'
if (!(Test-Path -LiteralPath $finder)) { throw 'Install Visual Studio 2022 C++ build tools and the Windows SDK.' }
$vs = & $finder -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'The Visual Studio x64 C++ toolchain was not found.' }
Import-Module (Join-Path $vs 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll')
Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64 -winsdk=10.0.26100.0 -no_logo'
$build = New-Item -ItemType Directory -Path $BuildDir -Force
$source = Join-Path $PSScriptRoot 'spotify_meter.cpp'
$target = Join-Path $PSScriptRoot 'spotify_meter.exe'
Push-Location -LiteralPath $build.FullName
try {
    & cl.exe /nologo /std:c++17 /W4 /O2 /EHsc /MT /utf-8 /DUNICODE /D_UNICODE "/Fe:$target" $source /link /INCREMENTAL:NO ole32.lib mmdevapi.lib
    if ($LASTEXITCODE -ne 0) { throw "Spotify meter build failed (cl.exe exit $LASTEXITCODE)." }
} finally {
    Pop-Location
}
