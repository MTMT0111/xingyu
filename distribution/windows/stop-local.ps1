param([switch]$All)
$ErrorActionPreference = 'Stop'
$statePath = Join-Path $PSScriptRoot 'runtime\server.json'
if (Test-Path -LiteralPath $statePath) {
    $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
    $running = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$state.processId)" -ErrorAction SilentlyContinue
    $serverPath = Join-Path $PSScriptRoot 'server.mjs'
    if ($running -and $running.Name -eq 'node.exe' -and $running.CommandLine.Contains($serverPath)) { Stop-Process -Id $running.ProcessId -Force }
    Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
}
if ($All) {
    $disableScript = Join-Path $PSScriptRoot 'disable-wechat.ps1'
    if (Test-Path -LiteralPath $disableScript) { & $disableScript }
}
Write-Host 'This package server has stopped.'
