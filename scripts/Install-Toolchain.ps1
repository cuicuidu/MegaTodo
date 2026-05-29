$ErrorActionPreference = "Stop"

$ToolchainRoot = if ($env:MEGATODO_TOOLCHAIN_ROOT) {
    $env:MEGATODO_TOOLCHAIN_ROOT
} else {
    "D:\Program Files\DevTools"
}
$DownloadDir = Join-Path $ToolchainRoot "Downloads"
$NodeDir = Join-Path $ToolchainRoot "NodeJS"
$NpmCache = Join-Path $ToolchainRoot "Caches\npm"
$CargoHome = Join-Path $ToolchainRoot "Rust\cargo"
$RustupHome = Join-Path $ToolchainRoot "Rust\rustup"
$VsInstall = "D:\Program Files\Microsoft Visual Studio\2019\Community"
$VsBuildToolsInstall = Join-Path $ToolchainRoot "VisualStudio\BuildTools2022"
$VsCache = Join-Path $ToolchainRoot "Caches\VisualStudio"
$VsShared = Join-Path $ToolchainRoot "VisualStudio\Shared"

function New-CleanDirectory {
    param([string]$Path)
    New-Item -ItemType Directory -Force -Path $Path | Out-Null
}

function Assert-UnderToolchainRoot {
    param([string]$Path)
    $root = [System.IO.Path]::GetFullPath($ToolchainRoot)
    $resolved = [System.IO.Path]::GetFullPath($Path)
    if (!$resolved.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to mutate path outside toolchain root: $resolved"
    }
}

New-CleanDirectory $ToolchainRoot
New-CleanDirectory $DownloadDir
New-CleanDirectory $NpmCache
New-CleanDirectory $CargoHome
New-CleanDirectory $RustupHome

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (!(Test-Path -LiteralPath (Join-Path $NodeDir "node.exe"))) {
    Write-Host "Installing Node.js LTS into $NodeDir"
    $index = Invoke-RestMethod -Uri "https://nodejs.org/dist/index.json" -UseBasicParsing
    $release = $index | Where-Object { $_.lts -ne $false -and $_.files -contains "win-x64-zip" } | Select-Object -First 1
    if ($null -eq $release) {
        throw "Could not find a Node.js LTS win-x64 zip release."
    }

    $nodeVersion = $release.version
    $zipPath = Join-Path $DownloadDir "node-$nodeVersion-win-x64.zip"
    $extractPath = Join-Path $ToolchainRoot "Temp\node-extract"
    $nodeUrl = "https://nodejs.org/dist/$nodeVersion/node-$nodeVersion-win-x64.zip"

    Invoke-WebRequest -Uri $nodeUrl -OutFile $zipPath -UseBasicParsing
    Assert-UnderToolchainRoot $extractPath
    if (Test-Path -LiteralPath $extractPath) {
        Remove-Item -LiteralPath $extractPath -Recurse -Force
    }
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractPath -Force

    $expandedRoot = Get-ChildItem -LiteralPath $extractPath -Directory | Select-Object -First 1
    if ($null -eq $expandedRoot) {
        throw "Node.js archive did not contain an extracted directory."
    }

    Assert-UnderToolchainRoot $NodeDir
    if (Test-Path -LiteralPath $NodeDir) {
        Remove-Item -LiteralPath $NodeDir -Recurse -Force
    }
    Move-Item -LiteralPath $expandedRoot.FullName -Destination $NodeDir
    Remove-Item -LiteralPath $extractPath -Recurse -Force
} else {
    Write-Host "Node.js already present at $NodeDir"
}

if (!(Test-Path -LiteralPath (Join-Path $CargoHome "bin\rustup.exe"))) {
    Write-Host "Installing Rust stable MSVC toolchain into $($CargoHome | Split-Path -Parent)"
    $rustupPath = Join-Path $DownloadDir "rustup-init.exe"
    Invoke-WebRequest -Uri "https://win.rustup.rs/x86_64" -OutFile $rustupPath -UseBasicParsing
    $env:CARGO_HOME = $CargoHome
    $env:RUSTUP_HOME = $RustupHome
    & $rustupPath -y --no-modify-path --default-host x86_64-pc-windows-msvc --default-toolchain stable --profile minimal
} else {
    Write-Host "Rust already present at $CargoHome"
}

$env:CARGO_HOME = $CargoHome
$env:RUSTUP_HOME = $RustupHome
$env:Path = "$NodeDir;$CargoHome\bin;$env:Path"

if (Test-Path -LiteralPath (Join-Path $CargoHome "bin\rustup.exe")) {
    & (Join-Path $CargoHome "bin\rustup.exe") default stable
    & (Join-Path $CargoHome "bin\rustup.exe") target add x86_64-pc-windows-msvc
}

$clPath = Get-ChildItem -Path $VsInstall -Recurse -Filter cl.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if ($null -eq $clPath) {
    Write-Host "Visual C++ compiler not found under $VsInstall. Installing VS Build Tools into $VsBuildToolsInstall"
    New-CleanDirectory $VsCache
    New-CleanDirectory $VsShared
    $vsInstaller = Join-Path $DownloadDir "vs_BuildTools.exe"
    Invoke-WebRequest -Uri "https://aka.ms/vs/17/release/vs_BuildTools.exe" -OutFile $vsInstaller -UseBasicParsing
    & $vsInstaller `
        --quiet --wait --norestart --nocache `
        --installPath $VsBuildToolsInstall `
        --path cache=$VsCache `
        --path shared=$VsShared `
        --add Microsoft.VisualStudio.Workload.VCTools `
        --add Microsoft.VisualStudio.Component.Windows10SDK.19041
} else {
    Write-Host "Using existing Visual C++ compiler at $($clPath.FullName)"
}

Write-Host ""
Write-Host "Toolchain summary:"
& (Join-Path $NodeDir "node.exe") --version
& (Join-Path $NodeDir "npm.cmd") --version
& (Join-Path $CargoHome "bin\rustc.exe") --version
& (Join-Path $CargoHome "bin\cargo.exe") --version
