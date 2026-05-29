$ToolchainRoot = if ($env:MEGATODO_TOOLCHAIN_ROOT) {
    $env:MEGATODO_TOOLCHAIN_ROOT
} else {
    "D:\Program Files\DevTools"
}
$NodeDir = Join-Path $ToolchainRoot "NodeJS"
$CargoHome = Join-Path $ToolchainRoot "Rust\cargo"
$RustupHome = Join-Path $ToolchainRoot "Rust\rustup"
$NpmCache = Join-Path $ToolchainRoot "Caches\npm"
$VsInstall = "D:\Program Files\Microsoft Visual Studio\2019\Community"
$VcVars = Join-Path $VsInstall "VC\Auxiliary\Build\vcvars64.bat"

$env:MEGATODO_TOOLCHAIN_ROOT = $ToolchainRoot
$env:CARGO_HOME = $CargoHome
$env:RUSTUP_HOME = $RustupHome
$env:npm_config_cache = $NpmCache
$env:npm_config_update_notifier = "false"
$env:Path = "$NodeDir;$CargoHome\bin;$env:Path"

function Import-VcVars {
    param([string]$Path)
    if (!(Test-Path -LiteralPath $Path)) {
        return
    }

    $command = "`"$Path`" >nul && set"
    cmd.exe /s /c $command | ForEach-Object {
        $line = $_
        $index = $line.IndexOf("=")
        if ($index -gt 0) {
            $name = $line.Substring(0, $index)
            $value = $line.Substring($index + 1)
            Set-Item -Path "Env:$name" -Value $value
        }
    }
}

Import-VcVars -Path $VcVars
