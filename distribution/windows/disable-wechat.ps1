param([switch]$RemoveCert, [switch]$Elevated)
$ErrorActionPreference = 'Stop'
$connectorDir = Join-Path $PSScriptRoot 'connector'
$exe = Join-Path $connectorDir 'wx_channel-local.exe'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if ($RemoveCert -and -not $isAdmin -and -not $Elevated) {
    Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-RemoveCert', '-Elevated')
    exit 0
}

function Stop-Connector {
    $statePath = Join-Path $connectorDir 'process.json'
    $stopped = $false
    if (Test-Path -LiteralPath $statePath) {
        try {
            $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
            $process = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$state.processId)" -ErrorAction SilentlyContinue
            if ($process -and $process.Name -eq 'wx_channel-local.exe') {
                Stop-Process -Id $process.ProcessId -Force
                $stopped = $true
            }
        } catch {
            Write-Host 'process.json could not be read; falling back to process scan.'
        }
        Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
    }
    # Also cover connectors started outside this script or with a stale process.json.
    foreach ($process in (Get-CimInstance Win32_Process -Filter "Name='wx_channel-local.exe'" -ErrorAction SilentlyContinue)) {
        $path = $process.ExecutablePath
        if (-not $path -or [IO.Path]::GetFullPath($path) -ieq [IO.Path]::GetFullPath($exe)) {
            try {
                Stop-Process -Id $process.ProcessId -Force
                $stopped = $true
            } catch {
                Write-Host ('Could not stop wx_channel-local.exe (PID ' + $process.ProcessId + '); run this script as administrator if it was elevated.')
            }
        }
    }
    if ($stopped) { Write-Host 'WeChat connector stopped.' } else { Write-Host 'No running WeChat connector was found.' }
}

function Reset-LoopbackProxy {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    $settings = Get-ItemProperty -Path $key -ErrorAction SilentlyContinue
    if (-not $settings -or $settings.ProxyEnable -ne 1) {
        Write-Host 'System proxy is not enabled; nothing to reset.'
        return
    }
    $server = [string]$settings.ProxyServer
    $loopback = @('127.0.0.1:2025', 'localhost:2025', 'http://127.0.0.1:2025', 'http://localhost:2025')
    if ($loopback -notcontains $server.Trim()) {
        Write-Host ('System proxy points to "' + $server + '"; left unchanged.')
        return
    }
    Set-ItemProperty -Path $key -Name ProxyEnable -Value 0
    # Notify WinINET/WinHTTP consumers so WeChat and browsers pick up the change.
    if (-not ('ZhiyiWinInet' -as [type])) {
        Add-Type -Namespace '' -Name 'ZhiyiWinInet' -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("wininet.dll", SetLastError = true)]
public static extern bool InternetSetOption(System.IntPtr hInternet, int dwOption, System.IntPtr lpBuffer, int dwBufferLength);
'@
    }
    [void][ZhiyiWinInet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) # INTERNET_OPTION_SETTINGS_CHANGED
    [void][ZhiyiWinInet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) # INTERNET_OPTION_REFRESH
    Write-Host 'Reset the loopback system proxy that pointed at the connector.'
}

function Remove-SunnyRoot {
    if (-not $RemoveCert) {
        Write-Host 'Root certificate left in place. Re-run with -RemoveCert only if nothing else depends on SunnyRoot.'
        return
    }
    $stores = @('Cert:\LocalMachine\Root', 'Cert:\CurrentUser\Root')
    $found = @()
    foreach ($store in $stores) {
        $found += @(Get-ChildItem -Path $store -ErrorAction SilentlyContinue | Where-Object { $_.Subject -eq 'CN=SunnyRoot' })
    }
    if ($found.Count -eq 0) {
        Write-Host 'No CN=SunnyRoot certificate was found.'
        return
    }
    $found | ForEach-Object { Write-Host ('Found ' + $_.Subject + ' · ' + $_.Thumbprint + ' · ' + $_.PSParentPath) }
    if ((Read-Host 'Type REMOVE to delete only these CN=SunnyRoot certificates; anything else cancels') -cne 'REMOVE') {
        Write-Host 'Certificate removal cancelled.'
        return
    }
    foreach ($cert in $found) {
        try {
            Remove-Item -LiteralPath $cert.PSPath -Force
            Write-Host ('Removed ' + $cert.Thumbprint)
        } catch {
            Write-Host ('Could not remove ' + $cert.Thumbprint + '; run as administrator.')
        }
    }
}

Stop-Connector
Reset-LoopbackProxy
Remove-SunnyRoot
Write-Host 'WeChat connector disabled. Your .env and connector config were left in place.'
