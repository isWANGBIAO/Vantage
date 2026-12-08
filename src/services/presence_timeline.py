"""Read one local calendar day's presence evidence from automatic capture filenames only."""

import os
import re
import stat
from dataclasses import dataclass
from datetime import datetime
from itertools import islice
from pathlib import Path
from time import monotonic

from src.utils.photo_identity import parse_photo_capture_time


_MAX_ENTRIES_PER_HOUR = 2048
_MAX_SECONDS_PER_SOURCE = 1.0
_MAX_SAMPLE_GAP_SECONDS = 3 * 60
_NAME_SURROGATE_REPARSE_BIT = 0x20000000
_SCREENSHOT = re.compile(r"screenshot_([0-9]{8}_[0-9]{6})_monitor_[1-9][0-9]*\.jpg", re.IGNORECASE)


@dataclass(frozen=True)
class PresentInterval:
    start_minute: float
    end_minute: float


@dataclass(frozen=True)
class CapturePresence:
    intervals: tuple[PresentInterval, ...] = ()
    points: tuple[float, ...] = ()


def _is_link(info: os.stat_result) -> bool:
    # Windows name-surrogate tags denote symlinks/junctions and other named
    # redirects. Ordinary cloud placeholders are safe to enumerate by name.
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_reparse_tag", 0) & _NAME_SURROGATE_REPARSE_BIT
    )


def _child_directory(path: Path) -> bool:
    try:
        info = path.lstat()
        return stat.S_ISDIR(info.st_mode) and not _is_link(info)
    except OSError:
        return False


def _capture_time(name: str, *, screenshot: bool) -> datetime | None:
    try:
        if not screenshot:
            return parse_photo_capture_time(name)
        match = _SCREENSHOT.fullmatch(name)
        if match:
            return datetime.strptime(match[1], "%Y%m%d_%H%M%S")
    except ValueError:
        pass
    return None


def _local_capture_time(captured: datetime, now: datetime) -> datetime:
    if captured.tzinfo is None:
        return captured.replace(tzinfo=now.tzinfo)
    converted = captured.astimezone(now.tzinfo)
    return converted if now.tzinfo is not None else converted.replace(tzinfo=None)


def _scan_source(root: str | Path | None, now: datetime, *, screenshot: bool):
    if not root:
        return
    directory = Path(root)
    for part in now.strftime("%Y/%m/%d").split("/"):
        directory /= part
        if not _child_directory(directory):
            return

    deadline = monotonic() + _MAX_SECONDS_PER_SOURCE
    for hour in range(23, -1, -1):
        if monotonic() >= deadline:
            return
        folder = directory / f"{hour:02d}"
        if not _child_directory(folder):
            continue
        try:
            with os.scandir(folder) as entries:
                for entry in islice(entries, _MAX_ENTRIES_PER_HOUR):
                    if monotonic() >= deadline:
                        return
                    captured = _capture_time(entry.name, screenshot=screenshot)
                    if captured is None or captured.date() != now.date() or captured.hour != hour:
                        continue
                    try:
                        info = entry.stat(follow_symlinks=False)
                        if not stat.S_ISREG(info.st_mode) or _is_link(info):
                            continue
                        local = _local_capture_time(captured, now)
                    except (OSError, OverflowError, ValueError):
                        continue
                    if local.date() == now.date() and local <= now:
                        yield local
        except OSError:
            continue


def _second_of_day(value: datetime) -> int:
    return 60 * (60 * value.hour + value.minute) + value.second


def read_capture_presence(
    now: datetime,
    photos_path: str | Path | None,
    screenshots_path: str | Path | None,
) -> CapturePresence:
    """Read configured, date-sharded capture directories without opening images."""
    by_minute: dict[int, int] = {}
    for path, screenshot in ((screenshots_path, True), (photos_path, False)):
        source_minutes: dict[int, int] = {}
        for timestamp in _scan_source(path, now, screenshot=screenshot):
            second = _second_of_day(timestamp)
            minute = second // 60
            source_minutes[minute] = min(second, source_minutes.get(minute, second))
        for minute, second in source_minutes.items():
            by_minute.setdefault(minute, second)

    intervals = []
    points = []
    run_start = previous = None

    def finish() -> None:
        if run_start is None:
            return
        if run_start == previous:
            points.append(run_start / 60)
        else:
            intervals.append(PresentInterval(run_start / 60, previous / 60))

    for _, second in sorted(by_minute.items()):
        # Capture jitter or a short missed sample should not split one visit.
        # Compare actual timestamps, not whether their minute buckets touch.
        if previous is None or second - previous > _MAX_SAMPLE_GAP_SECONDS:
            finish()
            run_start = second
        previous = second
    finish()
    return CapturePresence(tuple(intervals), tuple(points))
