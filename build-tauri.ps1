$ErrorActionPreference = "Stop"
. "$PSScriptRoot\scripts\Use-Toolchain.ps1"
npm run tauri:build
