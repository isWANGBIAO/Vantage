import json
import threading
from contextlib import nullcontext
from types import SimpleNamespace

from src.services import hardware_temperature as sensor


def test_linux_cpu_and_gpu_keep_only_identified_die_sensors(monkeypatch):
    def temp(label, current):
        return SimpleNamespace(label=label, current=current)

    monkeypatch.setattr(sensor.psutil, "sensors_temperatures", lambda: {
        "acpitz": [temp("", 88)], "nvme": [temp("", 65)],
        "k10temp": [temp("Tdie", 50.25)], "amdgpu": [temp("edge", 61), temp("mem", 78)],
    }, raising=False)
    assert sensor._kernel_temperatures() == (50.2, 61)


def test_nvidia_multi_gpu_hottest_valid_reading(monkeypatch):
    monkeypatch.setattr(sensor.sys, "platform", "linux")
    monkeypatch.setattr(sensor.shutil, "which", lambda _name: "/usr/bin/nvidia-smi")
    monkeypatch.setattr(sensor, "_query", lambda _args, _timeout: "49\nN/A\nNaN\n69.36\n999")
    assert sensor._nvidia_temperature() == 69.4


def test_packaged_windows_reads_nvidia_with_only_systemroot(monkeypatch, tmp_path):
    program = tmp_path / "System32" / "nvidia-smi.exe"
    program.parent.mkdir()
    program.touch()
    monkeypatch.setattr(sensor.sys, "platform", "win32")
    monkeypatch.setenv("SystemRoot", str(tmp_path))
    monkeypatch.delenv("ProgramFiles", raising=False)
    def query(args, _timeout):
        assert args[0] == str(program)
        return "69.68"
    monkeypatch.setattr(sensor, "_query", query)
    assert sensor._nvidia_temperature() == 69.7


def test_isolated_nvml_child_receives_program_files_without_changing_parent(monkeypatch, tmp_path):
    registry = SimpleNamespace(HKEY_LOCAL_MACHINE=0, OpenKey=lambda *_: nullcontext("key"),
                               QueryValueEx=lambda *_: (str(tmp_path), 1))
    monkeypatch.setattr(sensor.sys, "platform", "win32")
    monkeypatch.setitem(sensor.sys.modules, "winreg", registry)
    monkeypatch.delenv("ProgramFiles", raising=False)
    def run(args, **kwargs):
        assert kwargs["env"]["ProgramFiles"] == str(tmp_path)
        return SimpleNamespace(returncode=0, stdout="65.75")
    monkeypatch.setattr(sensor.subprocess, "run", run)
    assert sensor._query(["sensor"], 2) == "65.75"
    assert "ProgramFiles" not in sensor.os.environ


def test_monitor_cpu_prefers_package_and_ignores_unrelated_sensors(monkeypatch, tmp_path):
    monkeypatch.setenv("SystemRoot", str(tmp_path))
    rows = [
        {"Identifier": "/lpc/0/temperature/0", "Name": "CPU", "Value": 91},
        {"Identifier": "/amdcpu/0/temperature/1", "Name": "CPU Core #0", "Value": 73},
        {"Identifier": "/amdcpu/0/temperature/2", "Name": "Tctl/Tdie", "Value": 67},
        {"Identifier": "/gpu-amd/0/temperature/0", "Name": "GPU Core", "Value": 51},
    ]
    monkeypatch.setattr(sensor, "_query", lambda _args, _timeout: json.dumps(rows))
    assert sensor._monitor_temperatures() == (67, 51)
    monkeypatch.setattr(sensor, "_query", lambda _args, _timeout: "")
    assert sensor._monitor_temperatures() == (None, None)


def test_nonblocking_sampling_has_single_flight_cache_and_stale_expiration(monkeypatch):
    temperatures = sensor.HardwareTemperatures()
    class DeferredThread:
        work = []

        def __init__(self, *, target, **kwargs):
            self.target = target

        def start(self):
            self.work.append(self.target)

    clock = [100]
    monkeypatch.setattr(sensor, "time", SimpleNamespace(monotonic=lambda: clock[0]))
    monkeypatch.setattr(sensor, "threading", SimpleNamespace(Thread=DeferredThread, Lock=threading.Lock))
    monkeypatch.setattr(sensor, "_kernel_temperatures", lambda: (41, 55))
    monkeypatch.setattr(sensor, "_nvidia_temperature", lambda: None)
    assert temperatures.snapshot()["cpu_temperature_c"] is None
    temperatures.snapshot()
    assert len(DeferredThread.work) == 1
    DeferredThread.work.pop()()
    assert temperatures.snapshot() == {"cpu_temperature_c": 41, "gpu_temperature_c": 55}
    assert not DeferredThread.work
    clock[0] += 31
    assert temperatures.snapshot() == {"cpu_temperature_c": None, "gpu_temperature_c": None}
    assert len(DeferredThread.work) == 1
