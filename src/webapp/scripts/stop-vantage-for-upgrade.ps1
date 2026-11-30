param(
    [Parameter(Mandatory = $true)]
    [string]$InstallDirectory,
    [ValidateRange(1, 60)]
    [int]$GraceSeconds = 20
)

$ErrorActionPreference = 'Stop'

$installRoot = [IO.Path]::GetFullPath($InstallDirectory)
$desktopPath = Join-Path $installRoot 'Vantage.exe'
$backendPath = Join-Path $installRoot 'resources\backend-runtime\VantageBackend\VantageBackend.exe'
# This same helper is bundled as a capability marker. Older executables do not
# understand the command, and invoking one would just reopen its window.
$quitCapability = Join-Path $installRoot 'resources\stop-vantage-for-upgrade.ps1'
$sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
$user = [Security.Principal.WindowsIdentity]::GetCurrent()
$userSid = $user.User.Value
$isElevated = [Security.Principal.WindowsPrincipal]::new($user).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)

function Get-VantageTargets {
    foreach ($process in @(Get-Process -Name Vantage,VantageBackend -ErrorAction SilentlyContinue)) {
        try {
            $path = $process.MainModule.FileName
        } catch {
            if ($process.HasExited) { continue }
            throw "Could not verify the path of running process $($process.Id). Close Vantage and retry."
        }
        if ($path -ieq $desktopPath -or $path -ieq $backendPath) {
            [pscustomobject]@{ Process = $process; Path = $path }
        }
    }
}

function Assert-CurrentDesktop($Target) {
    $process = $Target.Process
    if ($process.HasExited) { return }
    $instance = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $($process.Id)"
    if (-not $instance -and $process.HasExited) { return }
    if ($process.SessionId -ne $sessionId -or -not $instance) {
        throw "This installation is running in another desktop session. Close Vantage there and retry."
    }
    try {
        $owner = Invoke-CimMethod -InputObject $instance -MethodName GetOwnerSid
    } catch {
        if ($process.HasExited) { return }
        throw
    }
    if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $userSid) {
        if ($process.HasExited) { return }
        throw "This installation is running under another Windows account. Close Vantage there and retry."
    }
}

function Wait-ForVantage([int]$Seconds, [switch]$DesktopOnly) {
    $elapsed = [Diagnostics.Stopwatch]::StartNew()
    do {
        $targets = @(Get-VantageTargets)
        if ($DesktopOnly) {
            $targets = @($targets | Where-Object { $_.Path -ieq $desktopPath })
        }
        if ($targets.Count -eq 0) { return $true }
        Start-Sleep -Milliseconds 250
    } while ($elapsed.Elapsed.TotalSeconds -lt $Seconds)
    return $false
}

function Stop-VantageTarget($Target) {
    $process = $Target.Process
    try {
        if ($process.HasExited) { return }
        # Hold a handle to the verified process so a recycled ID is never the
        # basis for termination. Recheck the path before invoking Kill().
        [void]$process.Handle
        if ($process.MainModule.FileName -ine $Target.Path) {
            throw "Process identity changed before upgrade shutdown."
        }
        Assert-CurrentDesktop $Target
        if (-not $process.HasExited) { $process.Kill() }
    } catch {
        if (-not $process.HasExited) { throw }
    } finally {
        $process.Dispose()
    }
}

try {
    if (-not (Test-Path -LiteralPath $installRoot -PathType Container)) { exit 0 }
    $targets = @(Get-VantageTargets)
    if ($targets.Count -eq 0) { exit 0 }
    foreach ($target in $targets) { Assert-CurrentDesktop $target }

    if (@($targets | Where-Object { $_.Path -ieq $desktopPath }).Count -gt 0) {
        if ($isElevated) {
            # The old installation may be user-writable: only a non-elevated
            # helper may execute it. RUN.bat calls us before elevating Setup.
            Write-Output 'Setup is elevated. Waiting for Vantage to exit (tray > Quit)...'
        } elseif (Test-Path -LiteralPath $quitCapability -PathType Leaf) {
            Write-Output 'Requesting a normal Vantage exit before installing...'
            try {
                Start-Process -FilePath $desktopPath -ArgumentList '--quit-for-update' -WindowStyle Hidden
            } catch {
                Write-Output 'Could not deliver the quit request. Waiting for Vantage to exit...'
            }
        } else {
            Write-Output 'Installed Vantage has no update quit command. Waiting for it to exit (tray > Quit)...'
        }
    } else {
        Write-Output 'Waiting for remaining Vantage background processes to exit...'
    }

    if (Wait-ForVantage $GraceSeconds) {
        Write-Output 'Vantage is no longer running.'
        exit 0
    }

    Write-Output 'Normal exit timed out. Stopping remaining processes from this Vantage installation only.'
    foreach ($target in @(Get-VantageTargets | Where-Object { $_.Path -ieq $desktopPath })) {
        Stop-VantageTarget $target
    }
    if (-not (Wait-ForVantage 5 -DesktopOnly)) {
        throw 'Vantage did not close. Installation was not started.'
    }
    # The exit observer is a backend executable. Let it record the forced
    # desktop exit before considering any leftover backend processes.
    if (-not (Wait-ForVantage 2)) {
        foreach ($target in @(Get-VantageTargets | Where-Object { $_.Path -ieq $backendPath })) {
            Stop-VantageTarget $target
        }
        if (-not (Wait-ForVantage 5)) {
            throw 'A Vantage background process did not close. Installation was not started.'
        }
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
