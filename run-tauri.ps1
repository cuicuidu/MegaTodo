$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $root "release\MegaTodo.exe"

if (!(Test-Path -LiteralPath $exe)) {
    & (Join-Path $root "build-tauri.ps1")
    Copy-Item -LiteralPath (Join-Path $root "src-tauri\target\release\mega-todo.exe") -Destination $exe -Force
}

Start-Process -FilePath $exe
