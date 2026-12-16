#requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Target,
    [ValidateSet('conservative','minimal','team-maintainer')]
    [string]$ProfileName = 'conservative',
    [switch]$Apply,
    [switch]$AllowCommit,
    [string]$BashPath
)
$ErrorActionPreference = 'Stop'
if ($AllowCommit -and !$Apply) { throw 'AllowCommit requires Apply.' }
$dir = Get-Item -LiteralPath $Target -Force
if ($dir -isnot [IO.DirectoryInfo]) { throw 'Select an existing project folder.' }
if (!$BashPath) {
    if ($IsWindows) {
        $git = (Get-Command git.exe -CommandType Application).Source
        $BashPath = Join-Path (Split-Path (Split-Path $git)) 'bin/bash.exe'
        if (!(Test-Path -LiteralPath $BashPath) -and $env:GIT_INSTALL_ROOT) {
            $BashPath = Join-Path $env:GIT_INSTALL_ROOT 'bin/bash.exe'
        }
        if (!(Test-Path -LiteralPath $BashPath)) { throw 'Specify Git for Windows bin/bash.exe with -BashPath.' }
    } else {
        $BashPath = (Get-Command bash -CommandType Application).Source
    }
}
$bash = (Resolve-Path -LiteralPath $BashPath).ProviderPath
$scriptPath = (Join-Path $PSScriptRoot 'setup-swamp-beads.sh').Replace('\','/')
$options = @('--profile', $ProfileName)
if (!$Apply) { $options += '--dry-run' }
if ($AllowCommit) { $options += '--allow-commit' }
Push-Location -LiteralPath $dir.FullName
try {
    & $bash $scriptPath @options
    if ($LASTEXITCODE) { throw "Setup exited $LASTEXITCODE. Review the output before retrying." }
} finally { Pop-Location }
