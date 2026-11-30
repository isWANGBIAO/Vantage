from pathlib import Path
import os
import re
import shutil
import subprocess
import sys

import pytest


def _assert_fragments_in_order(content, fragments):
    missing = [fragment for fragment in fragments if fragment not in content]
    assert not missing, f"Missing ordered fragments: {missing}"
    positions = [content.index(fragment) for fragment in fragments]
    assert positions == sorted(positions)


def test_run_bat_release_flow_keeps_source_cleanup_scoped():
    content = Path("RUN.bat").read_text(encoding="utf-8")

    assert 'taskkill /F /IM electron.exe' not in content
    assert 'find ":5173"' not in content
    assert 'find ":8000"' not in content
    assert 'cleanup_vantage_python_processes.py' in content
    assert 'taskkill /IM Vantage.exe /F' not in content
    assert 'taskkill /IM VantageBackend.exe /F' not in content
    _assert_fragments_in_order(
        content,
        [
            'stop-vantage-for-upgrade.ps1" -InstallDirectory "%INSTALL_ROOT%"',
            'Could not close the existing Vantage installation. Setup was not started.',
            'Installing and launching Vantage...',
        ],
    )


def test_run_bat_uses_verified_desktop_launch_instead_of_inheriting_the_build_shell():
    content = Path('RUN.bat').read_text(encoding='utf-8')
    assert '--launch-desktop-app "%INSTALLED_EXE%"' in content
    assert 'start "" "%INSTALLED_EXE%"' not in content
    assert 'Independent desktop launch failed' in content


def test_development_launchers_do_not_wrap_server_in_cmd_windows():
    run_dev_bat = Path("RUN_DEV.bat").read_text(encoding="utf-8")
    start_webapp = Path("START_WEBAPP.bat").read_text(encoding="utf-8")

    assert 'cmd /c "cd /d %PROJECT_ROOT% && python src/server.py' not in run_dev_bat
    assert 'launch_locked_backend_background.py' in run_dev_bat

    assert 'cmd /k "python src/server.py"' not in start_webapp
    assert 'call "%~dp0RUN_DEV.bat" %*' in start_webapp


def test_windows_development_launchers_use_shared_dependency_and_runtime_contracts():
    run_dev = Path("RUN_DEV.bat").read_text(encoding="utf-8")
    start_webapp = Path("START_WEBAPP.bat").read_text(encoding="utf-8")

    assert "sync-dependencies.cjs" in run_dev
    assert "sync_backend_runtime_environment.py" in run_dev
    assert "requirements-core.txt" in run_dev
    assert "requirements-backend-runtime-gpu.txt" in run_dev
    assert "normalize_opencv_installation.py" in run_dev
    assert ".venv-backend-runtime-gpu" in run_dev
    assert "run_with_backend_runtime_lock.py" in run_dev
    assert "launch_locked_backend_background.py" in run_dev
    assert "%BACKEND_RUNTIME_PYTHON%" in run_dev
    assert "VANTAGE_FORCE_BACKEND_DEPS" in run_dev
    assert "npm install" not in run_dev.lower()
    assert "node_modules" not in run_dev.lower()
    assert "Start-Process -FilePath python" not in run_dev
    assert "python src\\scripts\\run_frontend_background.py" not in run_dev

    assert 'call "%~dp0RUN_DEV.bat" %*' in start_webapp
    assert "run_server_background.py" not in start_webapp
    assert "npm install" not in start_webapp.lower()
    assert "node_modules" not in start_webapp.lower()
    assert "Start-Process" not in start_webapp


@pytest.mark.skipif(shutil.which("cmd") is None, reason="Windows cmd is required to execute batch launchers")
def test_start_webapp_delegates_arguments_and_exit_status(tmp_path):
    start_webapp = tmp_path / "START_WEBAPP.bat"
    start_webapp.write_text(
        Path("START_WEBAPP.bat").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    delegated = tmp_path / "delegated.txt"
    (tmp_path / "RUN_DEV.bat").write_text(
        "@echo off\r\n"
        f">\"{delegated}\" echo %*\r\n"
        "exit /b 23\r\n",
        encoding="utf-8",
    )

    result = subprocess.run(
        ["cmd", "/d", "/c", str(start_webapp), "alpha", "two words"],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )

    assert result.returncode == 23
    assert delegated.read_text(encoding="utf-8").strip() == 'alpha "two words"'


def test_run_dev_bat_launches_frontend_via_background_runner():
    run_dev_bat = Path("RUN_DEV.bat").read_text(encoding="utf-8")

    assert "call npm run electron:start" not in run_dev_bat
    assert "call npm run electron:dev" not in run_dev_bat
    assert "run_frontend_background.py production" in run_dev_bat
    assert "run_frontend_background.py development" in run_dev_bat


def test_run_dev_bat_does_not_block_launch_on_camera_readiness():
    run_dev_bat = Path("RUN_DEV.bat").read_text(encoding="utf-8")

    assert "Backend ready (camera offline)" in run_dev_bat
    assert "Waiting for backend/camera..." not in run_dev_bat
    assert "Backend did not become camera-ready" not in run_dev_bat


def test_run_dev_sh_detaches_backend_from_terminal_session():
    run_dev_sh = Path("RUN_DEV.sh").read_text(encoding="utf-8")

    assert "start_new_session=True" in run_dev_sh
    assert "nohup \"$PYTHON_BIN\" src/scripts/run_server_background.py" not in run_dev_sh


def test_run_bat_builds_and_silently_installs_latest_package():
    run_bat = Path("RUN.bat").read_text(encoding="utf-8")

    assert ".venv-backend-runtime-gpu" in run_bat
    assert "requirements-backend-runtime-gpu.txt" in run_bat
    assert "run_packaging_builds.py" in run_bat
    assert "run_with_backend_runtime_lock.py" in run_bat
    assert '"%BACKEND_RUNTIME_PYTHON%" src\\scripts\\verify_backend_runtime.py --timeout-seconds 60' in run_bat
    assert "call :RunElectronPackageWithFallback" in run_bat
    assert "npm run electron:package" in run_bat
    assert "npm run electron:build" not in run_bat
    assert "ArgumentList = '/S'" in run_bat
    # 安装器需要提权：不显式请求 RunAs 时它会一直等一个不会出现的许可提示。
    assert "RunAs" in run_bat
    assert "IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)" in run_bat
    # 卡住时必须失败而不是无限等待。
    assert "WaitForExit(600000)" in run_bat
    assert 'Filter \'Vantage Setup *.exe\'' in run_bat
    # 旧安装包每个约 174 MB，必须自动清理，否则输出目录无限增长。
    assert "stale installer artifact" in run_bat


def test_run_bat_retries_electron_downloads_with_mirror_fallback():
    run_bat = Path("RUN.bat").read_text(encoding="utf-8")

    assert "VANTAGE_ELECTRON_MIRROR_FALLBACK" in run_bat
    assert "scripts\\sync-dependencies.cjs" in run_bat
    assert "call :EnsureElectronBinary" in run_bat
    assert "call :RunElectronPackageWithFallback" in run_bat
    assert "Retrying Electron download with mirror fallback" in run_bat


def test_persistent_launchers_share_validated_frontend_dependency_sync():
    run_bat = Path("RUN.bat").read_text(encoding="utf-8")
    run_sh = Path("RUN.sh").read_text(encoding="utf-8")
    run_dev_sh = Path("RUN_DEV.sh").read_text(encoding="utf-8")
    release_script = Path("scripts/build-release-installer.ps1").read_text(
        encoding="utf-8"
    )

    sync_cli = "scripts\\sync-dependencies.cjs"
    assert f"src\\webapp\\{sync_cli}" in run_bat
    assert "scripts/sync-dependencies.cjs" in run_sh
    assert "scripts/sync-dependencies.cjs" in run_dev_sh
    assert sync_cli in release_script

    assert 'if not exist "%PROJECT_ROOT%src\\webapp\\node_modules"' not in run_bat
    assert 'npm --prefix "${FRONTEND_ROOT}" install' not in run_sh
    assert 'npm --prefix "${FRONTEND_ROOT}" install' not in run_dev_sh
    assert 'Join-Path $WebappRoot "node_modules"' not in release_script

    assert "call npm install" not in run_bat
    assert '@("install")' not in release_script

    assert run_bat.index(sync_cli) < run_bat.index("call :EnsureElectronBinary")
    assert release_script.index(sync_cli) < release_script.index(
        'Invoke-WithElectronMirrorFallback -Description "Electron binary preparation"'
    )


def test_shared_frontend_sync_cli_owns_the_complete_cross_process_lock_scope():
    sync_script = Path("src/webapp/scripts/sync-dependencies.cjs").read_text(
        encoding="utf-8"
    )

    _assert_fragments_in_order(
        sync_script[
            sync_script.index("function synchronizeDependencies(options)") :
        ],
        (
            "acquireDependencySyncLock({",
            "lock.assertOwned();",
            "const result = synchronizeDependenciesUnlocked({",
            "assertLockOwned: () => lock.assertOwned(),",
            "return result;",
            "finally {",
            "lock.release();",
        ),
    )
    assert "--dependency-sync-lock-helper" in sync_script
    assert "--lock-timeout-seconds" in sync_script
    assert "fs.renameSync(quarantinePath, lockPath)" not in sync_script
    assert "lock.assertOwned();" in sync_script
    assert "CHOOSING_LEASE_PATTERN" in sync_script
    assert "TICKET_LEASE_PATTERN" in sync_script
    assert "removeUniqueLeaseFile" in sync_script
    state_writer = sync_script[
        sync_script.index("function writeStateAtomically(") :
    ]
    publish_hook_index = state_writer.index("publishRaceHook();")
    rename_index = state_writer.index("fileSystem.renameSync(tempPath, statePath);")
    assert state_writer.rfind("beforeRename();", 0, publish_hook_index) >= 0
    assert state_writer.find("beforeRename();", publish_hook_index) < rename_index

    for launcher_path in (
        Path("RUN.bat"),
        Path("RUN.sh"),
        Path("RUN_DEV.bat"),
        Path("RUN_DEV.sh"),
        Path("scripts/build-release-installer.ps1"),
    ):
        launcher = launcher_path.read_text(encoding="utf-8")
        assert "sync-dependencies.cjs" in launcher


def test_macos_frontend_sync_invalidates_native_stamp_before_resigning():
    for launcher_path in (Path("RUN.sh"), Path("RUN_DEV.sh")):
        launcher = launcher_path.read_text(encoding="utf-8")
        sync_call = 'node "${FRONTEND_ROOT}/scripts/sync-dependencies.cjs"'
        invalidate_argument = (
            '--invalidate-stamp "$FRONTEND_NATIVE_CODESIGN_STAMP"'
        )
        codesign_call = "codesign_macos_frontend_binaries"

        sync_index = launcher.index(sync_call)
        invalidate_index = launcher.index(invalidate_argument, sync_index)
        codesign_index = launcher.index(codesign_call, invalidate_index)
        assert sync_index < invalidate_index < codesign_index


def test_run_bat_primes_custom_nsis_archive_cache():
    run_bat = Path("RUN.bat").read_text(encoding="utf-8")

    assert "CUSTOM_NSIS_BINARY_URL" in run_bat
    assert "CUSTOM_NSIS_BINARY_SHA256=374cfc092fd1bd1898472df627549ecc165b0d6ba88e82deba085673aec95336" in run_bat
    assert "call :EnsureCustomNsisArchiveCache" in run_bat
    assert "Custom NSIS archive cache ready" in run_bat


def test_run_bat_loads_windows_file_hash_command_despite_module_path_pollution(tmp_path):
    run_bat = Path("RUN.bat").read_text(encoding="utf-8")
    import_match = re.search(
        r"(?P<statement>Import-Module .*? -ErrorAction Stop); \$override",
        run_bat,
    )
    assert import_match is not None

    powershell = Path(os.environ.get("SystemRoot", "C:\\Windows")) / (
        "System32/WindowsPowerShell/v1.0/powershell.exe"
    )
    if not powershell.exists():
        pytest.skip("Windows PowerShell is required for the RUN.bat module-path regression")

    fake_module_dir = tmp_path / "Microsoft.PowerShell.Utility"
    fake_module_dir.mkdir()
    (fake_module_dir / "Microsoft.PowerShell.Utility.psd1").write_text(
        "@{\n"
        "RootModule = 'Microsoft.PowerShell.Utility.psm1'\n"
        "ModuleVersion = '99.0.0.0'\n"
        "GUID = '4ae9c35e-4f62-4bb4-90c1-cff44bf10cb4'\n"
        "FunctionsToExport = @()\n"
        "CmdletsToExport = @()\n"
        "AliasesToExport = @()\n"
        "}\n",
        encoding="utf-8",
    )
    (fake_module_dir / "Microsoft.PowerShell.Utility.psm1").write_text(
        "",
        encoding="utf-8",
    )
    environment = os.environ.copy()
    environment["PSModulePath"] = os.pathsep.join(
        [str(tmp_path), environment.get("PSModulePath", "")]
    )
    command = (
        "$ErrorActionPreference = 'Stop'; "
        f"{import_match.group('statement')}; "
        "$hashCommand = Get-Command Get-FileHash -ErrorAction SilentlyContinue; "
        "if (-not $hashCommand) { exit 17 }"
    )
    result = subprocess.run(
        [
            str(powershell),
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            command,
        ],
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
        env=environment,
    )

    assert result.returncode == 0, result.stdout + result.stderr


def test_persistent_launchers_share_backend_environment_sync_cli():
    launchers = {
        Path("RUN.bat"): Path("RUN.bat").read_text(encoding="utf-8"),
        Path("RUN.sh"): Path("RUN.sh").read_text(encoding="utf-8"),
        Path("RUN_DEV.sh"): Path("RUN_DEV.sh").read_text(encoding="utf-8"),
        Path("scripts/build-release-installer.ps1"): Path(
            "scripts/build-release-installer.ps1"
        ).read_text(encoding="utf-8"),
    }

    for path, launcher in launchers.items():
        assert "sync_backend_runtime_environment.py" in launcher, path
        assert "requirements-core.txt" in launcher, path
        assert "requirements-backend-runtime-gpu.txt" in launcher, path
        assert "normalize_opencv_installation.py" in launcher, path
        assert "VANTAGE_FORCE_BACKEND_DEPS" in launcher, path
        assert ".requirements-backend-runtime-gpu.sha256" not in launcher, path
        assert "pip install -r" not in launcher, path
        assert '"pip", "install", "-r"' not in launcher, path

    assert "BACKEND_RUNTIME_DEPS_NEED_SYNC" not in launchers[Path("RUN.bat")]
    assert "BACKEND_RUNTIME_CORE_REQUIREMENTS_HASH" not in launchers[Path("RUN.bat")]
    assert "BACKEND_RUNTIME_OVERLAY_REQUIREMENTS_HASH" not in launchers[Path("RUN.bat")]
    assert "Set-Content -LiteralPath $BackendRuntimeRequirementsStamp" not in launchers[
        Path("scripts/build-release-installer.ps1")
    ]


def test_target_backend_runtime_consumers_use_the_shared_lock_supervisor():
    run_bat = Path("RUN.bat").read_text(encoding="utf-8")
    run_sh = Path("RUN.sh").read_text(encoding="utf-8")
    run_dev_sh = Path("RUN_DEV.sh").read_text(encoding="utf-8")
    release_script = Path("scripts/build-release-installer.ps1").read_text(
        encoding="utf-8"
    )

    supervisor = "run_with_backend_runtime_lock.py"
    for path, content in (
        (Path("RUN.bat"), run_bat),
        (Path("RUN.sh"), run_sh),
        (Path("RUN_DEV.sh"), run_dev_sh),
        (Path("scripts/build-release-installer.ps1"), release_script),
    ):
        assert supervisor in content, path

    for command in ("run_packaging_builds.py", "verify_backend_runtime.py"):
        bat_command = run_bat[run_bat.index(command) - 240 : run_bat.index(command) + 240]
        shell_command = run_sh[run_sh.index(command) - 240 : run_sh.index(command) + 240]
        release_command = release_script[
            release_script.index(command) - 320 : release_script.index(command) + 320
        ]
        assert "BACKEND_RUNTIME_LOCK_RUNNER" in bat_command, command
        assert "BACKEND_RUNTIME_LOCK_RUNNER" in shell_command, command
        assert "BackendRuntimeLockRunner" in release_command, command

    server_command_index = run_dev_sh.index("run_server_background.py")
    assert "BACKEND_RUNTIME_LOCK_RUNNER" in run_dev_sh[
        server_command_index - 500 : server_command_index
    ]
    assert '"$PYTHON_BIN" - <<\'PY\'' not in run_dev_sh
    assert '"$PYTHON_BIN" src/scripts/run_frontend_background.py' not in run_dev_sh


def test_launcher_cleanup_and_target_runtime_commands_own_shared_leases():
    run_dev_bat = Path("RUN_DEV.bat").read_text(encoding="utf-8")
    run_sh = Path("RUN.sh").read_text(encoding="utf-8")
    run_dev_sh = Path("RUN_DEV.sh").read_text(encoding="utf-8")

    assert (
        '"%BOOTSTRAP_PYTHON%" "%BACKEND_RUNTIME_LOCK_RUNNER%" '
        '--project-root "%PROJECT_ROOT_ARG%" -- "%CLEANUP_PYTHON%" '
        'src\\scripts\\cleanup_vantage_python_processes.py --include-desktop'
        in run_dev_bat
    )
    assert (
        '"%BACKEND_RUNTIME_PYTHON%" src\\scripts\\run_frontend_background.py'
        not in run_dev_bat
    )
    assert (
        '"%BOOTSTRAP_PYTHON%" src\\scripts\\run_frontend_background.py'
        in run_dev_bat
    )

    for launcher in (run_sh, run_dev_sh):
        cleanup_command = (
            '"$BACKEND_CLEANUP_PYTHON" '
            'src/scripts/cleanup_vantage_python_processes.py --include-desktop'
        )
        assert launcher.count(cleanup_command) == 1
        assert (
            '"$BOOTSTRAP_PYTHON" "$BACKEND_RUNTIME_LOCK_RUNNER" '
            '--project-root "$PROJECT_ROOT" -- \\\n'
            '    "$BACKEND_CLEANUP_PYTHON" '
            'src/scripts/cleanup_vantage_python_processes.py --include-desktop'
            in launcher
        )


def test_windows_launchers_strip_trailing_separator_from_project_root_arguments():
    for launcher_path in (Path("RUN.bat"), Path("RUN_DEV.bat")):
        launcher = launcher_path.read_text(encoding="utf-8")
        assert 'set "PROJECT_ROOT_ARG=%PROJECT_ROOT:~0,-1%"' in launcher
        assert '--project-root "%PROJECT_ROOT_ARG%"' in launcher
        assert '--project-root "%PROJECT_ROOT%"' not in launcher


def test_windows_launchers_check_python311_before_cleanup_or_build():
    for path, first_step in (
        ("RUN.bat", "Cleaning residual source processes"),
        ("RUN_DEV.bat", "Cleaning residual processes"),
        ("scripts/build-release-installer.ps1", "Installing frontend dependencies"),
    ):
        source = Path(path).read_text(encoding="utf-8")
        _assert_fragments_in_order(
            source,
            ("sys.version_info[:2]", "(3, 11)", "Vantage requires Python 3.11", first_step),
        )


@pytest.mark.skipif(sys.platform != "win32", reason="requires Windows cmd.exe")
@pytest.mark.parametrize(
    ("version_override", "expected_exit"),
    [(None, 0), ((3, 10), 1), ((3, 13), 1)],
)
def test_run_bat_python_guard_under_cmd(tmp_path, version_override, expected_exit):
    source = Path("RUN.bat").read_text(encoding="utf-8")
    preflight = source[: source.index('set "INSTALL_ROOT=')]
    # Run the actual header, including its setlocal flags, without installing.
    launcher = tmp_path / "preflight.bat"
    launcher.write_text(
        preflight + "echo PYTHON_CHECK_PASSED\nexit /b 0\n",
        encoding="utf-8",
        newline="\r\n",
    )
    cmd = Path(os.environ["COMSPEC"])
    env = {
        **os.environ,
        "PATH": os.pathsep.join((str(Path(sys.executable).parent), str(cmd.parent))),
    }
    env.pop("PYTHONPATH", None)
    if version_override is not None:
        (tmp_path / "sitecustomize.py").write_text(
            f"import sys\nsys.version_info = {version_override!r}\n",
            encoding="utf-8",
        )
        env["PYTHONPATH"] = str(tmp_path)

    result = subprocess.run(
        [str(cmd), "/d", "/c", launcher.name],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )
    assert result.returncode == expected_exit, result.stdout + result.stderr
    assert ("PYTHON_CHECK_PASSED" in result.stdout) == (expected_exit == 0)
    assert ("Vantage requires Python 3.11" in result.stdout) == (expected_exit != 0)


def test_macos_development_server_cannot_override_the_fixed_runtime_python():
    run_dev_sh = Path("RUN_DEV.sh").read_text(encoding="utf-8")

    assert "PYTHON_BIN" not in run_dev_sh
    assert (
        '"$BOOTSTRAP_PYTHON" - "$BACKEND_RUNTIME_LOCK_RUNNER" '
        '"$PROJECT_ROOT" "$BACKEND_RUNTIME_PYTHON"'
        in run_dev_sh
    )


def test_direct_backend_runtime_consumers_own_a_real_shared_os_lock():
    for source_path in (
        Path("src/scripts/build_backend_runtime.py"),
        Path("src/scripts/verify_backend_runtime.py"),
        Path("src/scripts/run_server_background.py"),
        Path("src/scripts/run_packaging_builds.py"),
    ):
        source = source_path.read_text(encoding="utf-8")
        assert "backend_runtime_lock" in source, source_path
        assert 'mode="shared"' in source, source_path
        assert "backend_runtime_lock_is_inherited" not in source, source_path


def test_macos_backend_environment_sync_precedes_state_based_resigning():
    for launcher_path in (Path("RUN.sh"), Path("RUN_DEV.sh")):
        launcher = launcher_path.read_text(encoding="utf-8")
        sync_call = 'sync_backend_runtime_environment.py"'
        codesign_call = 'sign_macos_backend_runtime.py"'

        sync_index = launcher.index(sync_call)
        codesign_index = launcher.index(codesign_call, sync_index)
        assert sync_index < codesign_index
        assert "BACKEND_RUNTIME_STATE" in launcher
        assert "BACKEND_RUNTIME_CODESIGN_STAMP" in launcher
        assert '"$BOOTSTRAP_PYTHON" "$BACKEND_RUNTIME_SIGNER"' in launcher
        assert "requirements_hash" not in launcher


def test_macos_backend_signing_is_owned_only_by_the_shared_python_cli():
    for launcher_path in (Path("RUN.sh"), Path("RUN_DEV.sh")):
        launcher = launcher_path.read_text(encoding="utf-8")

        assert "sign_macos_backend_runtime.py" in launcher
        assert "codesign_macos_native_libraries()" not in launcher
        assert 'codesign --force --sign - "$native_library"' not in launcher
        assert 'shasum -a 256 "$BACKEND_RUNTIME_STATE"' not in launcher


def test_final_macos_backend_bundle_signing_is_strict_and_verified():
    launcher = Path("RUN.sh").read_text(encoding="utf-8")
    start = launcher.index("codesign_macos_backend_runtime_bundle()")
    end = launcher.index("\n}\n", start)
    signing_function = launcher[start:end]

    assert '"$BOOTSTRAP_PYTHON" "$MACOS_ARTIFACT_SIGNER"' in signing_function
    assert '--profile "backend-bundle"' in signing_function
    assert '--root "$backend_runtime_dir"' in signing_function
    assert "codesign --" not in signing_function
    assert "xattr " not in signing_function


def test_macos_frontend_signing_uses_bounded_shared_artifact_signer():
    for launcher_path in (Path("RUN.sh"), Path("RUN_DEV.sh")):
        launcher = launcher_path.read_text(encoding="utf-8")
        start = launcher.index("codesign_macos_frontend_binaries()")
        end = launcher.index("\n}\n", start)
        signing_function = launcher[start:end]

        assert '"$BOOTSTRAP_PYTHON" "$MACOS_ARTIFACT_SIGNER"' in signing_function
        assert '--profile "frontend"' in signing_function
        assert '--root "${FRONTEND_ROOT}/node_modules"' in signing_function
        assert '--stamp "$FRONTEND_NATIVE_CODESIGN_STAMP"' in signing_function
        assert "codesign --" not in signing_function
        assert "xattr " not in signing_function
        assert "|| true" not in signing_function


def test_macos_launchers_do_not_execute_codesign_directly():
    for launcher_path in (Path("RUN.sh"), Path("RUN_DEV.sh")):
        launcher = launcher_path.read_text(encoding="utf-8")
        assert "codesign --force" not in launcher
        assert "codesign --verify" not in launcher
        assert 'export VANTAGE_BOOTSTRAP_PYTHON="$BOOTSTRAP_PYTHON"' in launcher


def test_macos_backend_signing_finishes_before_target_venv_consumers_start():
    run_sh = Path("RUN.sh").read_text(encoding="utf-8")
    run_dev_sh = Path("RUN_DEV.sh").read_text(encoding="utf-8")

    run_sign_index = run_sh.index('"$BOOTSTRAP_PYTHON" "$BACKEND_RUNTIME_SIGNER"')
    run_consumer_index = run_sh.index(
        '"$BOOTSTRAP_PYTHON" "$BACKEND_RUNTIME_LOCK_RUNNER"',
        run_sign_index,
    )
    dev_sign_index = run_dev_sh.index(
        '"$BOOTSTRAP_PYTHON" "$BACKEND_RUNTIME_SIGNER"'
    )
    dev_consumer_index = run_dev_sh.index(
        '"$BOOTSTRAP_PYTHON" - "$BACKEND_RUNTIME_LOCK_RUNNER"',
        dev_sign_index,
    )

    assert run_sign_index < run_consumer_index
    assert dev_sign_index < dev_consumer_index


def test_run_bat_restores_source_build_info_after_packaging():
    run_bat = Path("RUN.bat").read_text(encoding="utf-8")

    assert "WEBAPP_BUILD_INFO" in run_bat
    assert "RUN_BUILD_INFO_BACKUP" in run_bat
    assert "BUILD_INFO_BACKUP_CREATED" in run_bat
    assert "call :RestoreBuildInfo" in run_bat
    assert "Source build-info restored" in run_bat
    package_call = "call :RunElectronPackageWithFallback"
    assert run_bat.index("call node scripts\\prepare-build-version.mjs --mode auto") < run_bat.index(package_call)
    assert run_bat.index(package_call) < run_bat.rindex("call :RestoreBuildInfo")
    assert "npm run electron:package" in run_bat


def test_run_bat_prints_step_timings():
    run_bat = Path("RUN.bat").read_text(encoding="utf-8")

    assert ":StepStart" in run_bat
    assert ":StepDone" in run_bat
    assert "Total elapsed" in run_bat


def test_packaging_build_orchestrator_runs_frontend_and_backend_builds_in_parallel():
    source = Path("src/scripts/run_packaging_builds.py").read_text(encoding="utf-8")

    assert "ThreadPoolExecutor" in source
    assert "reconfigure(encoding=\"utf-8\", errors=\"replace\")" in source
    assert "build_backend_runtime.py" in source
    assert "--reuse-if-unchanged" in source
    assert "npm" in source
    assert "run" in source
    assert "build" in source


def test_run_bat_exposes_parallel_build_worker_control():
    run_bat = Path("RUN.bat").read_text(encoding="utf-8")

    assert "VANTAGE_BUILD_WORKERS" in run_bat
    assert "--workers" in run_bat
    assert "Build workers requested" in run_bat
    assert "VANTAGE_INSTALLER_COMPRESSION" not in run_bat
    assert "--config.compression" not in run_bat
