@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

echo ========================================
echo    Vantage - Build and Install
echo ========================================
echo.

set "PROJECT_ROOT=%~dp0"
set "PROJECT_ROOT_ARG=%PROJECT_ROOT:~0,-1%"
cd /d "%PROJECT_ROOT%"
rem Avoid ! in the Python expression: cmd.exe strips it under delayed expansion.
python -c "import sys; sys.exit(sys.version_info[:2] not in [(3, 11)])" >nul 2>&1
if errorlevel 1 (
    echo       Vantage requires Python 3.11 on PATH. Activate its environment and retry.
    exit /b 1
)
set "INSTALL_ROOT=%LOCALAPPDATA%\Programs\Vantage"
set "INSTALLED_EXE=%INSTALL_ROOT%\Vantage.exe"
set "STARTUP_FOLDER=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "BACKEND_RUNTIME_VENV=%PROJECT_ROOT%.venv-backend-runtime-gpu"
set "BACKEND_RUNTIME_PYTHON=%BACKEND_RUNTIME_VENV%\Scripts\python.exe"
set "BACKEND_RUNTIME_CORE_REQUIREMENTS=%PROJECT_ROOT%requirements-core.txt"
set "BACKEND_RUNTIME_REQUIREMENTS=%PROJECT_ROOT%requirements-backend-runtime-gpu.txt"
set "OPENCV_NORMALIZER=%PROJECT_ROOT%src\scripts\normalize_opencv_installation.py"
set "BACKEND_RUNTIME_SYNC=%PROJECT_ROOT%src\scripts\sync_backend_runtime_environment.py"
set "BACKEND_RUNTIME_LOCK_RUNNER=%PROJECT_ROOT%src\scripts\run_with_backend_runtime_lock.py"
set "WEBAPP_BUILD_INFO=%PROJECT_ROOT%src\webapp\build-info.json"
set "RUN_BUILD_INFO_BACKUP=%TEMP%\vantage-build-info-%RANDOM%-%RANDOM%.json"
set "BUILD_INFO_BACKUP_CREATED=0"
set "CUSTOM_NSIS_BINARY_RELEASE=1.0.0"
set "CUSTOM_NSIS_BINARY_FILE=nsisbi-electronbuilder-3.10.3.7z"
set "CUSTOM_NSIS_BINARY_URL=https://github.com/SoundSafari/NSISBI-ElectronBuilder/releases/download/%CUSTOM_NSIS_BINARY_RELEASE%/%CUSTOM_NSIS_BINARY_FILE%"
set "CUSTOM_NSIS_BINARY_SHA256=374cfc092fd1bd1898472df627549ecc165b0d6ba88e82deba085673aec95336"
if not defined VANTAGE_BUILD_WORKERS set "VANTAGE_BUILD_WORKERS=%NUMBER_OF_PROCESSORS%"
if not defined VANTAGE_ELECTRON_MIRROR_FALLBACK set "VANTAGE_ELECTRON_MIRROR_FALLBACK=https://npmmirror.com/mirrors/electron/"

call :CaptureSeconds RUN_START_SECONDS

call :StepStart "[0/7] Cleaning residual source processes..."
python src\scripts\cleanup_vantage_python_processes.py --include-desktop >nul 2>&1
call :StepDone "Source cleanup complete"

call :StepStart "[1/7] Checking frontend dependencies..."
call node "%PROJECT_ROOT%src\webapp\scripts\sync-dependencies.cjs" --webapp-root "%PROJECT_ROOT%src\webapp"
if errorlevel 1 (
    echo       Frontend dependency synchronization failed
    exit /b 1
)
pushd "%PROJECT_ROOT%src\webapp"
call :EnsureElectronBinary
if errorlevel 1 (
    popd
    echo       Electron binary preparation failed
    exit /b 1
)
popd
call :StepDone "Frontend dependency check complete"

call :StepStart "[2/7] Preparing backend packaging environment..."
set "BACKEND_RUNTIME_SYNC_FORCE_ARG="
if "%VANTAGE_FORCE_BACKEND_DEPS%"=="1" set "BACKEND_RUNTIME_SYNC_FORCE_ARG=--force"
python "%BACKEND_RUNTIME_SYNC%" --project-root "%PROJECT_ROOT_ARG%" --venv "%BACKEND_RUNTIME_VENV%" --core-requirements "%BACKEND_RUNTIME_CORE_REQUIREMENTS%" --requirements "%BACKEND_RUNTIME_REQUIREMENTS%" --opencv-normalizer "%OPENCV_NORMALIZER%" %BACKEND_RUNTIME_SYNC_FORCE_ARG%
if errorlevel 1 (
    echo       Backend runtime environment synchronization failed
    exit /b 1
)
call :StepDone "Backend packaging environment ready"

call :StepStart "[3/8] Preparing build version..."
if exist "%WEBAPP_BUILD_INFO%" (
    copy /Y "%WEBAPP_BUILD_INFO%" "%RUN_BUILD_INFO_BACKUP%" >nul
    if errorlevel 1 (
        echo       Build version backup failed
        exit /b 1
    )
    set "BUILD_INFO_BACKUP_CREATED=1"
)
pushd "%PROJECT_ROOT%src\webapp"
call node scripts\prepare-build-version.mjs --mode auto
if errorlevel 1 (
    popd
    call :RestoreBuildInfo
    echo       Build version preparation failed
    exit /b 1
)
popd
call :StepDone "Build version prepared"

call :StepStart "[4/8] Building frontend and backend runtime in parallel..."
echo       Build workers requested: %VANTAGE_BUILD_WORKERS%
python "%BACKEND_RUNTIME_LOCK_RUNNER%" --project-root "%PROJECT_ROOT_ARG%" -- "%BACKEND_RUNTIME_PYTHON%" src\scripts\run_packaging_builds.py --backend-python "%BACKEND_RUNTIME_PYTHON%" --workers "%VANTAGE_BUILD_WORKERS%"
if errorlevel 1 (
    call :RestoreBuildInfo
    echo       Parallel packaging build failed
    exit /b 1
)
call :StepDone "Frontend and backend build step complete"

call :StepStart "[5/8] Verifying backend runtime, CLI and MCP..."
python "%BACKEND_RUNTIME_LOCK_RUNNER%" --project-root "%PROJECT_ROOT_ARG%" -- "%BACKEND_RUNTIME_PYTHON%" src\scripts\verify_backend_runtime.py --timeout-seconds 60
if errorlevel 1 (
    call :RestoreBuildInfo
    echo       Backend runtime, CLI or MCP verification failed
    exit /b 1
)
call :StepDone "Backend runtime, CLI and MCP verification complete"

call :StepStart "[6/8] Building Windows installer..."
call :EnsureCustomNsisArchiveCache
if errorlevel 1 (
    call :RestoreBuildInfo
    echo       Custom NSIS archive cache preparation failed
    exit /b 1
)
pushd "%PROJECT_ROOT%src\webapp"
call :RunElectronPackageWithFallback
if errorlevel 1 (
    popd
    call :RestoreBuildInfo
    echo       Installer build failed
    exit /b 1
)
popd
call :RestoreBuildInfo
call :StepDone "Windows installer build complete"

call :StepStart "[7/8] Preparing silent install..."
powershell -NoProfile -ExecutionPolicy Bypass -Command "$targets = Get-ChildItem -Path '%STARTUP_FOLDER%' -Filter 'RUN.bat*.lnk' -ErrorAction SilentlyContinue; if ($targets) { $targets | Remove-Item -Force; Write-Host '      Removed startup shortcut residue' } else { Write-Host '      No startup shortcut residue found' }"

rem -File keeps this from walking win-unpacked, which holds the whole unpacked
rem Electron runtime and thousands of files.
for /f "usebackq delims=" %%I in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "$installer = Get-ChildItem -Path '%PROJECT_ROOT%src\\webapp\\electron-dist' -File -Filter 'Vantage Setup *.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1; if ($installer) { $installer.FullName }"`) do set "INSTALLER_PATH=%%I"

if not defined INSTALLER_PATH (
    echo       Installer package not found in src\webapp\electron-dist
    exit /b 1
)

echo       Latest installer: %INSTALLER_PATH%

rem Every build leaves a ~174 MB installer behind, so an uncleaned output
rem directory grows without bound. Keep the newest installer together with its
rem blockmap and drop the rest. Both are matched by full file name, because the
rem blockmap's own name ends in ".exe.blockmap".
powershell -NoProfile -ExecutionPolicy Bypass -Command "$dir = '%PROJECT_ROOT%src\\webapp\\electron-dist'; $keepName = [System.IO.Path]::GetFileName('%INSTALLER_PATH%'); $keepBlockmap = $keepName + '.blockmap'; $stale = Get-ChildItem -Path $dir -File | Where-Object { ($_.Name -like 'Vantage Setup *.exe' -and $_.Name -ne $keepName) -or ($_.Name -like '*.blockmap' -and $_.Name -ne $keepBlockmap) -or $_.Name -like '*.nsis.7z' }; if ($stale) { $freed = ($stale | Measure-Object Length -Sum).Sum; $count = ($stale | Measure-Object).Count; $stale | Remove-Item -Force; Write-Host ('      Removed ' + $count + ' stale installer artifact(s), freed ' + [math]::Round($freed / 1GB, 2) + ' GB') } else { Write-Host '      No stale installer artifacts to remove' }"

powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%PROJECT_ROOT%src\webapp\scripts\stop-vantage-for-upgrade.ps1" -InstallDirectory "%INSTALL_ROOT%"
if errorlevel 1 (
    echo       Could not close the existing Vantage installation. Setup was not started.
    exit /b 1
)
call :StepDone "Silent install prepared"

call :StepStart "[8/8] Installing and launching Vantage..."
rem The installer needs elevation. Start-Process without -Verb RunAs never asks
rem for it, so the installer sits waiting for a consent prompt that cannot
rem appear: zero bytes written, no CPU, forever. Request elevation explicitly
rem when this shell is not already elevated, and bound the wait so a wedged
rem installer fails the step instead of hanging the whole build.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$identity = [Security.Principal.WindowsIdentity]::GetCurrent(); $elevated = (New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator); $arguments = @{ FilePath = '%INSTALLER_PATH%'; ArgumentList = '/S'; PassThru = $true }; if (-not $elevated) { Write-Host '      Requesting elevation for the installer'; $arguments.Verb = 'RunAs' }; try { $process = Start-Process @arguments } catch { Write-Host ('      Could not start the installer: ' + $_.Exception.Message); exit 1 }; if (-not $process.WaitForExit(600000)) { Write-Host '      Installer still running after 600s; terminating'; $process.Kill(); exit 1 }; exit $process.ExitCode"
if errorlevel 1 (
    echo       Silent installer failed
    exit /b 1
)

if not exist "%INSTALLED_EXE%" (
    echo       Installed executable not found: %INSTALLED_EXE%
    exit /b 1
)

"%INSTALL_ROOT%\resources\backend-runtime\VantageBackend\VantageBackend.exe" --launch-desktop-app "%INSTALLED_EXE%"
if errorlevel 1 (
    echo       Independent desktop launch failed
    exit /b 1
)
call :StepDone "Install and launch command complete"

call :CaptureSeconds RUN_END_SECONDS
set /a TOTAL_DURATION_SECONDS=RUN_END_SECONDS-RUN_START_SECONDS

echo.
echo ========================================
echo    Build, install, and launch complete
echo    Total elapsed: !TOTAL_DURATION_SECONDS!s
echo ========================================

exit /b 0

:CaptureSeconds
for /f "usebackq delims=" %%T in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "[DateTimeOffset]::Now.ToUnixTimeSeconds()"`) do set "%~1=%%T"
exit /b 0

:StepStart
call :CaptureSeconds STEP_START_SECONDS
echo %~1
exit /b 0

:StepDone
call :CaptureSeconds STEP_END_SECONDS
set /a STEP_DURATION_SECONDS=STEP_END_SECONDS-STEP_START_SECONDS
echo       %~1 (!STEP_DURATION_SECONDS!s)
exit /b 0

:UseElectronMirrorFallback
if defined ELECTRON_MIRROR (
    echo       ELECTRON_MIRROR already set: !ELECTRON_MIRROR!
) else (
    set "ELECTRON_MIRROR=%VANTAGE_ELECTRON_MIRROR_FALLBACK%"
    echo       Retrying Electron download with mirror fallback: !ELECTRON_MIRROR!
)
exit /b 0

:EnsureElectronBinary
call node node_modules\electron\install.js
if not errorlevel 1 goto VerifyElectronBinary
if defined ELECTRON_MIRROR exit /b 1
call :UseElectronMirrorFallback
call node node_modules\electron\install.js
if errorlevel 1 exit /b 1
:VerifyElectronBinary
call npm exec -- electron --version
exit /b %ERRORLEVEL%

:RunElectronPackageWithFallback
call npm run electron:package
if not errorlevel 1 exit /b 0
if defined ELECTRON_MIRROR exit /b 1
call :UseElectronMirrorFallback
call npm run electron:package
exit /b %ERRORLEVEL%

:EnsureCustomNsisArchiveCache
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop; $override = $env:ELECTRON_BUILDER_CACHE; if ($override -and [System.IO.Path]::IsPathRooted($override)) { $cacheRoot = $override } elseif ($env:LOCALAPPDATA) { $cacheRoot = Join-Path $env:LOCALAPPDATA 'electron-builder\Cache' } else { $cacheRoot = Join-Path $env:TEMP 'electron-builder-cache' }; $archiveDir = Join-Path $cacheRoot '%CUSTOM_NSIS_BINARY_RELEASE%'; $archive = Join-Path $archiveDir '%CUSTOM_NSIS_BINARY_FILE%'; $expected = '%CUSTOM_NSIS_BINARY_SHA256%'; if (Test-Path -LiteralPath $archive) { $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash.ToLowerInvariant(); if ($actual -eq $expected) { Write-Host '      Custom NSIS archive cache ready'; exit 0 }; Write-Host '      Custom NSIS archive checksum mismatch; refreshing'; Remove-Item -LiteralPath $archive -Force }; New-Item -ItemType Directory -Force -Path $archiveDir | Out-Null; $tmp = $archive + '.tmp'; if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }; & curl.exe --silent --show-error --location --retry 3 --retry-delay 2 --fail --output $tmp '%CUSTOM_NSIS_BINARY_URL%'; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $tmp).Hash.ToLowerInvariant(); if ($actual -ne $expected) { Remove-Item -LiteralPath $tmp -Force; throw 'Custom NSIS archive checksum mismatch' }; Move-Item -LiteralPath $tmp -Destination $archive -Force; Write-Host '      Custom NSIS archive cache ready'"
exit /b %ERRORLEVEL%

:RestoreBuildInfo
if "%BUILD_INFO_BACKUP_CREATED%"=="1" if exist "%RUN_BUILD_INFO_BACKUP%" (
    copy /Y "%RUN_BUILD_INFO_BACKUP%" "%WEBAPP_BUILD_INFO%" >nul
    del "%RUN_BUILD_INFO_BACKUP%" >nul 2>&1
    set "BUILD_INFO_BACKUP_CREATED=0"
    echo       Source build-info restored
)
exit /b 0
