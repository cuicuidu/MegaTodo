$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $root "src-tauri\tauri.conf.json"
$version = (Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json).version
$releaseRoot = Join-Path $root "release"
$packageName = "MegaTodo-v$version-portable"
$packageDir = Join-Path $releaseRoot $packageName
$exeSource = Join-Path $root "src-tauri\target\release\mega-todo.exe"
$readmeSource = Join-Path $root "README.md"
$zipPath = Join-Path $releaseRoot "$packageName.zip"

if (!(Test-Path -LiteralPath $exeSource)) {
    & (Join-Path $root "build-tauri.ps1")
}

New-Item -ItemType Directory -Force -Path $releaseRoot | Out-Null
if (Test-Path -LiteralPath $packageDir) {
    Remove-Item -LiteralPath $packageDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $packageDir | Out-Null

Copy-Item -LiteralPath $exeSource -Destination (Join-Path $packageDir "MegaTodo.exe") -Force
Copy-Item -LiteralPath $readmeSource -Destination (Join-Path $packageDir "README.md") -Force

$usageLines = @(
    "# MegaTodo Portable",
    "",
    "Double-click MegaTodo.exe to run.",
    "",
    "Notes:",
    "- No VS Code, Visual Studio, Vite, or PowerShell terminal is required.",
    "- Data is stored at %APPDATA%\MegaTodo\tasks.json.",
    "- If Windows warns about an unknown publisher, choose More info and run anyway.",
    "- If WebView2 Runtime is missing, install Microsoft Edge WebView2 Runtime."
)
$usageLines | Set-Content -Path (Join-Path $packageDir "README-PORTABLE.txt") -Encoding UTF8

if (Test-Path -LiteralPath $zipPath) {
    Remove-Item -LiteralPath $zipPath -Force
}
Compress-Archive -LiteralPath $packageDir -DestinationPath $zipPath -Force

Get-Item -LiteralPath $zipPath | Select-Object FullName, Length, LastWriteTime
