# Bare interactive agent commands in a local Herdr terminal open native chat.
# Leave aliases, existing functions, and invocations with flags alone.
if ($env:HC_TERMINAL_ID -notmatch '^t[0-9a-z]+$' -or [Console]::IsInputRedirected) { return }
$herdrChatApp = Get-Command herdr-app -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $herdrChatApp) { return }
$herdrChatHome = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME }
    elseif ($env:XDG_CONFIG_HOME) { Join-Path $env:XDG_CONFIG_HOME 'herdr-app' }
    else { Join-Path $HOME '.config/herdr-app' }

foreach ($herdrChatAgent in 'pi', 'claude', 'codex', 'agy', 'omp', 'devin') {
    $herdrChatNative = Get-Command $herdrChatAgent -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $herdrChatNative -or $herdrChatNative.CommandType -notin 'Application', 'ExternalScript') { continue }
    $herdrChatWrapper = {
        if ($args.Count -eq 0 -and -not $MyInvocation.ScriptName -and ([string]$MyInvocation.Line).Trim() -ieq $herdrChatAgent) {
            # GetNewClosure captures $PWD at definition time; query the shell instead.
            $location = Microsoft.PowerShell.Management\Get-Location
            if ($location.Provider.Name -eq 'FileSystem') {
                # Read Herdr's persisted choice at launch, not when the profile is sourced.
                $preference = Get-Content -LiteralPath (Join-Path $herdrChatHome 'shared.json') -Raw -ErrorAction SilentlyContinue |
                    ConvertFrom-Json -ErrorAction SilentlyContinue
                if ($preference.'herdr-chat.launch-mode' -cne 'terminal') {
                    $here = & $herdrChatApp.Source status 2>$null | ConvertFrom-Json -ErrorAction SilentlyContinue
                    if ($LASTEXITCODE -eq 0 -and $null -ne $here.floats.'new-chat-commands') {
                        $path = [Uri]::EscapeDataString($location.ProviderPath)
                        # The app may hide this terminal before its CLI prints a reply.
                        # Once sent, don't also launch the TUI in the original shell.
                        & $herdrChatApp.Source do "new-chat.shell-live:${herdrChatAgent}:$($env:HC_TERMINAL_ID):$path" | Out-Null
                        return
                    }
                }
            }
        }
        & $herdrChatNative.Source @args
    }.GetNewClosure()
    Set-Item -Path "Function:global:$herdrChatAgent" -Value $herdrChatWrapper
}
