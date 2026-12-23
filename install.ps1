# Windows entry point for the same release installer used by macOS and Linux.
# Requires Git for Windows (Git Bash), not WSL or the bash.exe Windows alias.
$ErrorActionPreference = 'Stop'
$forward = @($args)
$git = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$candidates = @()
if ($git) { $candidates += (Join-Path (Split-Path (Split-Path $git.Source)) 'bin/bash.exe') }
foreach ($dir in @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA)) {
    if ($dir) {
        $candidates += (Join-Path $dir 'Git/bin/bash.exe'), (Join-Path $dir 'Programs/Git/bin/bash.exe')
    }
}
$gitBash = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $gitBash) { throw 'Git Bash not found. Install Git for Windows, then run this again.' }

$local = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'install.sh' } else { $null }
if ($local -and (Test-Path -LiteralPath $local -PathType Leaf)) {
    & $gitBash ($local -replace '\\', '/') @forward
    if ($LASTEXITCODE -ne 0) { throw "Chat UI install failed (exit $LASTEXITCODE)." }
    return
}

$temp = Join-Path ([System.IO.Path]::GetTempPath()) ('herdr-chat-ui-' + [guid]::NewGuid())
try {
    New-Item -ItemType Directory -Path $temp | Out-Null
    $script = Join-Path $temp 'install.sh'
    Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/ChristoferMendes/herdr-chat-ui/refs/heads/main/install.sh' -OutFile $script
    & $gitBash ($script -replace '\\', '/') @forward
    if ($LASTEXITCODE -ne 0) { throw "Chat UI install failed (exit $LASTEXITCODE)." }
} finally {
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
