"""Read local temperature sensors on demand, outside the dashboard request thread."""

import json
import math
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

import psutil


def _celsius(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return round(number, 1) if math.isfinite(number) and -50 <= number <= 150 else None


def _hottest(values):
    return max((t for value in values if (t := _celsius(value)) is not None), default=None)


def _kernel_temperatures():
    try:
        sensors = psutil.sensors_temperatures()
    except (AttributeError, OSError, NotImplementedError, RuntimeError):
        return None, None
    cpu, gpu = [], []
    for chip, entries in sensors.items():
        name = chip.lower()
        if name in {"coretemp", "k10temp", "zenpower", "cpu_thermal", "cpu-thermal"}:
            cpu.extend(entry.current for entry in entries)
        elif name in {"amdgpu", "nouveau", "i915", "xe"}:
            gpu.extend(entry.current for entry in entries if (entry.label or "").lower() in {"", "edge", "gpu", "core"})
    return _hottest(cpu), _hottest(gpu)


def _sensor_environment():
    # The isolated desktop launcher deliberately omits ProgramFiles. NVML
    # needs this Windows directory even when nvidia-smi is called by full path.
    if sys.platform != "win32" or os.environ.get("ProgramFiles"):
        return None
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion") as key:
            directory, _ = winreg.QueryValueEx(key, "ProgramFilesDir")
        if isinstance(directory, str) and Path(directory).is_absolute():
            return {**os.environ, "ProgramFiles": directory}
    except (ImportError, OSError):
        pass
    return None


def _query(arguments, timeout):
    try:
        result = subprocess.run(
            arguments, capture_output=True, text=True, errors="replace", timeout=timeout,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), check=False, env=_sensor_environment(),
        )
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return result.stdout.strip() if result.returncode == 0 else ""


def _nvidia_temperature():
    if sys.platform == "win32":
        # Avoid resolving an executable from the current directory.
        paths = [
            Path(root) / relative
            for variable, relative in (("SystemRoot", "System32/nvidia-smi.exe"),
                                       ("ProgramFiles", "NVIDIA Corporation/NVSMI/nvidia-smi.exe"))
            if (root := os.environ.get(variable)) and Path(root).is_absolute()
        ]
        program = next((str(path) for path in paths if path.is_file()), None)
    else:
        program = shutil.which("nvidia-smi")
    if not program:
        return None
    output = _query([program, "--query-gpu=temperature.gpu", "--format=csv,noheader,nounits"], 2)
    return _hottest(output.splitlines())


# Only consult already running hardware monitors. The generic ACPI zone
# temperature is neither a CPU package reading nor a GPU die reading.
_WMI_QUERY = r"""
$ErrorActionPreference='SilentlyContinue'
$rows = foreach ($ns in 'root/LibreHardwareMonitor','root/OpenHardwareMonitor') {
    Get-CimInstance -Namespace $ns -ClassName Sensor -Filter "SensorType='Temperature'" -ErrorAction SilentlyContinue |
        Select-Object Identifier,Name,Value
}
ConvertTo-Json -InputObject @($rows) -Compress
"""


def _monitor_temperatures():
    root = os.environ.get("SystemRoot")
    if not root or not Path(root).is_absolute():
        return None, None
    shell = Path(root) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    output = _query([str(shell), "-NoProfile", "-NonInteractive", "-Command", _WMI_QUERY], 4)
    try:
        rows = json.loads(output)
    except ValueError:
        return None, None
    package, cores, gpu = [], [], []
    for row in rows if isinstance(rows, list) else ():
        if not isinstance(row, dict):
            continue
        device = str(row.get("Identifier", "")).lower()
        label = str(row.get("Name", "")).lower()
        value = row.get("Value")
        if device.startswith(("/amdcpu/", "/intelcpu/")):
            if "package" in label or "tctl" in label or "tdie" in label:
                package.append(value)
            elif "core" in label:
                cores.append(value)
        elif device.startswith(("/gpu-", "/nvidiagpu/", "/atigpu/")) and label in {"gpu core", "gpu temperature"}:
            gpu.append(value)
    package_temp = _hottest(package)
    return package_temp if package_temp is not None else _hottest(cores), _hottest(gpu)


class HardwareTemperatures:
    def __init__(self):
        self._lock = threading.Lock()
        self._reading = False
        self._sampled = float("-inf")
        self._values = (None, None)
        self._monitor_retry = 0.0

    def _read(self):
        cpu, gpu = None, None
        try:
            cpu, gpu = _kernel_temperatures()
            nvidia = _nvidia_temperature()
            gpu = _hottest((gpu, nvidia))
            if sys.platform == "win32" and cpu is None and time.monotonic() >= self._monitor_retry:
                cpu, monitor_gpu = _monitor_temperatures()
                gpu = _hottest((gpu, monitor_gpu))
                if cpu is None and monitor_gpu is None:
                    self._monitor_retry = time.monotonic() + 120
        finally:
            with self._lock:
                self._values = cpu, gpu
                self._sampled = time.monotonic()
                self._reading = False

    def snapshot(self):
        with self._lock:
            age = time.monotonic() - self._sampled
            if age >= 10 and not self._reading:
                self._reading = True
                threading.Thread(target=self._read, daemon=True, name="hardware-temperature").start()
            cpu, gpu = self._values if age < 30 else (None, None)
        return {"cpu_temperature_c": cpu, "gpu_temperature_c": gpu}


hardware_temperatures = HardwareTemperatures()
