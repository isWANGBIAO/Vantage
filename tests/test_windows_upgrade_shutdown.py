import ctypes
import json
from pathlib import Path
import shutil
import subprocess
import sys
import time

import pytest


ROOT = Path(__file__).resolve().parents[1]
WEBAPP = ROOT / "src" / "webapp"
HELPER = WEBAPP / "scripts" / "stop-vantage-for-upgrade.ps1"
POWERSHELL = shutil.which("powershell")
pytestmark = pytest.mark.skipif(
    sys.platform != "win32" or not POWERSHELL,
    reason="Windows PowerShell and process APIs are required",
)


def test_direct_setup_uses_same_wait_and_force_policy():
    installer = (WEBAPP / "build" / "installer.nsh").read_text(encoding="utf-8")
    package = json.loads((WEBAPP / "package.json").read_text(encoding="utf-8"))
    assert '!macro customCheckAppRunning' in installer
    assert '-InstallDirectory "$INSTDIR"' in installer
    assert 'SetErrorLevel 1' in installer
    assert 'stop-vantage-for-upgrade.ps1' in installer
    assert {
        "from": "scripts/stop-vantage-for-upgrade.ps1",
        "to": "stop-vantage-for-upgrade.ps1",
    } in package["build"]["win"]["extraResources"]


@pytest.fixture(scope="module")
def process_fixture(tmp_path_factory):
    directory = tmp_path_factory.mktemp("vantage-upgrade-process")
    source = directory / "fake-desktop.cs"
    executable = directory / "fixture.exe"
    source.write_text(
        """
using System;
using System.IO;
using System.Threading;
public class FakeDesktop {
    public static void Main(string[] args) {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string request = Path.Combine(root, "quit-request");
        if (args[0] == "--quit-for-update") {
            File.WriteAllText(request, "");
            return;
        }
        File.WriteAllText(Path.Combine(root, "running"), "");
        while (true) {
            if (args[0] == "graceful" && File.Exists(request)) {
                File.WriteAllText(Path.Combine(root, "clean-exit"), "");
                return;
            }
            Thread.Sleep(25);
        }
    }
}
""",
        encoding="utf-8",
    )
    ps_source = str(source).replace("'", "''")
    ps_executable = str(executable).replace("'", "''")
    subprocess.run(
        [
            POWERSHELL, "-NoProfile", "-NonInteractive", "-Command",
            f"Add-Type -Path '{ps_source}' -OutputType ConsoleApplication "
            f"-OutputAssembly '{ps_executable}' -ErrorAction Stop",
        ],
        check=True, capture_output=True, timeout=25,
    )
    return executable


def start_fixture(source, executable, behavior):
    executable.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, executable)
    process = subprocess.Popen(
        [executable, behavior],
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    try:
        deadline = time.monotonic() + 6
        while not executable.with_name("running").exists():
            if process.poll() is not None or time.monotonic() > deadline:
                pytest.fail("Temporary Windows test process did not start")
            time.sleep(0.03)
    except BaseException:
        stop_fixture(process)
        raise
    return process


def stop_fixture(process):
    if process.poll() is None:
        process.kill()
    process.wait(timeout=6)


def run_shutdown(install_root, grace_seconds=2):
    return subprocess.run(
        [
            POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
            "-File", str(HELPER), "-InstallDirectory", str(install_root),
            "-GraceSeconds", str(grace_seconds),
        ],
        text=True, capture_output=True, timeout=25,
    )


@pytest.mark.parametrize(
    ("behavior", "supports_quit"),
    [("graceful", True), ("stubborn", True), ("stubborn", False)],
)
def test_shutdown_is_graceful_first_and_confined_to_exact_install_paths(
    tmp_path, process_fixture, behavior, supports_quit,
):
    elevated = bool(ctypes.windll.shell32.IsUserAnAdmin())
    if elevated and behavior == "graceful":
        pytest.skip("An elevated installer must not execute the installed executable")
    install_root = tmp_path / "Vantage Installed"
    unrelated_root = tmp_path / "Vantage Installed-dev"
    installed = start_fixture(process_fixture, install_root / "Vantage.exe", behavior)
    unrelated = start_fixture(process_fixture, unrelated_root / "Vantage.exe", "stubborn")
    backend = None
    try:
        if behavior == "stubborn":
            backend = start_fixture(
                process_fixture,
                install_root / "resources" / "backend-runtime" / "VantageBackend" / "VantageBackend.exe",
                "stubborn",
            )
        if supports_quit:
            resources = install_root / "resources"
            resources.mkdir(exist_ok=True)
            shutil.copyfile(HELPER, resources / HELPER.name)
        result = run_shutdown(install_root)
        assert result.returncode == 0, result.stdout + result.stderr
        assert installed.poll() is not None
        assert unrelated.poll() is None
        assert (install_root / "quit-request").exists() is (supports_quit and not elevated)
        if behavior == "graceful":
            assert installed.returncode == 0
            assert (install_root / "clean-exit").exists()
            assert "timed out" not in result.stdout
        else:
            assert backend is not None and backend.poll() is not None
            assert "timed out" in result.stdout
            assert not (install_root / "clean-exit").exists()
    finally:
        stop_fixture(installed)
        stop_fixture(unrelated)
        if backend is not None:
            stop_fixture(backend)
