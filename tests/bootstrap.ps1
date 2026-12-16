#requires -Version 7.2
[CmdletBinding()]
param([switch]$AllowDisposableCommit)
$ErrorActionPreference = 'Stop'
$setup = Join-Path $PSScriptRoot '../scripts/setup-swamp-beads.ps1'
$temp = Join-Path ([IO.Path]::GetTempPath()) ('starter-' + [guid]::NewGuid().ToString('N').Substring(0,10))
$target = Join-Path $temp 'sample'
$null = New-Item -ItemType Directory -Path $target
Write-Host "Disposable fixtures retained: $temp"
Set-Content (Join-Path $target AGENTS.md) 'Keep my contract.'
Set-Content (Join-Path $target .gitignore) 'keep.local'
function Snapshot {
    Get-ChildItem -Force -File -LiteralPath $target | Sort-Object Name |
        Get-FileHash | Select-Object Path,Hash | ConvertTo-Json -Compress
}
function ExpectFailure([string]$Path, [string]$Reason) {
    $failed = $false
    $messages = [Collections.Generic.List[string]]::new()
    try { & $setup -Target $Path -Apply 2>&1 | ForEach-Object { $messages.Add([string]$_) } }
    catch { $failed = $true }
    if (!$failed -or $LASTEXITCODE -ne 1 -or !($messages -match $Reason)) { throw "Expected rejection: $Reason" }
}
$before = Snapshot
$preview = & $setup -Target $target | Out-String
if ($preview -notmatch 'may commit') { throw 'Missing commit warning.' }
ExpectFailure $target '--allow-commit'
if ((Snapshot) -ne $before -or (Get-ChildItem $target -Force).Count -ne 2) {
    throw 'Planning or denied setup changed the target.'
}
$clone = Join-Path $temp 'fresh clone'
$store = Join-Path $clone '.beads'
$null = New-Item -ItemType Directory -Path $store
Set-Content (Join-Path $store metadata.json) '{}'
ExpectFailure $clone 'missing local database'
if ((Get-ChildItem $store -Force).Count -ne 1 -or (Test-Path (Join-Path $clone .git))) {
    throw 'Preflight initialized a fresh clone.'
}
Set-Content (Join-Path $store config.yaml) "sync:`n    remote: git+https://example.invalid/template.git"
ExpectFailure $clone 'sync.remote differs'
Write-Host 'Read-only and refusal checks passed.'
if (!$AllowDisposableCommit) { return }
foreach ($pass in 1,2) {
    & $setup -Target $target -Apply -AllowCommit:($pass -eq 1)
    if (!(Select-String -SimpleMatch 'Keep my contract.' -Quiet -Path (Join-Path $target AGENTS.md)) -or
        (Get-Content (Join-Path $target .gitignore)) -notcontains 'keep.local') { throw 'Lost existing content.' }
    $state = (Snapshot) + (git -C $target --no-optional-locks status --porcelain=v2 --branch | Out-String)
    if ($LASTEXITCODE) { throw 'Git status failed.' }
    if ($pass -eq 2 -and $first -ne $state) { Write-Host "$first`n$state"; throw 'Repeat changed project state.' }
    $first = $state
}
Write-Host 'Repeat setup passed.'
