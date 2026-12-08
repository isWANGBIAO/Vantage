"""Filename-only capture evidence; no fixtures contain actual image data."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from src import server
from src.backend import runtime, system
from src.services import presence_timeline as module
from src.services.activity_timeline import ActivityTimeline
from src.services.activity_timeline import ActivityTimelineService, DataLoader
from src.services.automation_catalog import get_operation


_LOCAL = timezone(timedelta(hours=8))
_NOW = datetime(2026, 2, 3, 12, tzinfo=_LOCAL)


def _capture(root, hour, name, *, day="03"):
    folder = root / "2026" / "02" / day / hour
    folder.mkdir(parents=True, exist_ok=True)
    file = folder / name
    file.touch()
    return file


def test_timestamp_only_screenshot_precedence_and_multi_monitor_minute_deduplication(tmp_path, monkeypatch):
    photos = tmp_path / "photos"
    shots = tmp_path / "shots"
    _capture(photos, "09", "photo_20260203_090003_+0800.jpg")
    _capture(shots, "09", "screenshot_20260203_090010_monitor_2.jpg")
    _capture(shots, "09", "screenshot_20260203_090010_monitor_1.jpg")
    _capture(shots, "09", "screenshot_20260203_090014_monitor_1.jpg")
    _capture(photos, "09", "photo_20260203_090115_+0800.jpg")
    _capture(photos, "09", "photo_20260203_090655.jpg")
    _capture(photos, "09", "photo_20260203_090659.jpg")

    def no_reads(*_args, **_kwargs):
        raise AssertionError("Presence must not open a file")

    monkeypatch.setattr(Path, "open", no_reads)
    monkeypatch.setattr("builtins.open", no_reads)
    assert module.read_capture_presence(_NOW, photos, shots) == module.CapturePresence(
        intervals=(module.PresentInterval(540 + 10 / 60, 541 + 15 / 60),),
        points=(546 + 55 / 60,),
    )


def test_skips_wrong_layout_future_wrong_day_and_unrelated_filenames(tmp_path):
    shots = tmp_path / "shots"
    photos = tmp_path / "photos"
    _capture(shots, "09", "Screenshot (12).png")
    _capture(shots, "09", "screenshot_20260203_090100_monitor_0.jpg")
    _capture(shots, "09", "screenshot_20260203_090100_monitor_1.jpg.bak")
    _capture(shots, "09", "screenshot_20260203_096102_monitor_1.jpg")
    _capture(shots, "09", "screenshot_20260202_090102_monitor_1.jpg")
    _capture(shots, "09", "screenshot_20260203_100102_monitor_1.jpg")
    _capture(shots, "09", "screenshot_20260202_090102_monitor_1.jpg", day="02")
    _capture(shots, "12", "screenshot_20260203_120001_monitor_1.jpg")
    _capture(photos, "09", "unrelated_20260203_090102_+0800.jpg")
    _capture(photos, "09", "photo_20260203_090105_+0800.jpg").unlink()
    (photos / "2026" / "02" / "03" / "09" / "photo_20260203_090105_+0800.jpg").mkdir()
    photos.joinpath("photo_20260203_090109_+0800.jpg").touch()
    assert module.read_capture_presence(_NOW, photos, shots) == module.CapturePresence()


def test_offsets_and_legacy_names_share_local_clock_without_mtime(tmp_path):
    photos = tmp_path / "photos"
    _capture(photos, "10", "photo_20260203_101700_+0900.jpg")
    _capture(photos, "09", "photo_20260203_091800.jpg")
    _capture(photos, "00", "photo_20260203_000100_+0900.jpg")  # Yesterday on the display clock.
    _capture(photos, "11", "photo_20260203_111600_+0700.jpg")  # Future on the display clock.
    assert module.read_capture_presence(_NOW, photos, None) == module.CapturePresence(
        intervals=(module.PresentInterval(557, 558),),
    )


def test_connects_across_hour_and_short_missing_runs_but_not_over_three_minutes(tmp_path):
    shots = tmp_path / "shots"
    for hour, time in [
        ("08", "085955"), ("09", "090055"),
        ("09", "090259"),  # One missed minute plus capture jitter.
        ("09", "090559"),  # Two missed minutes: exactly three minutes between samples.
        ("09", "090900"),  # Three minutes and one second: leave this gap blank.
    ]:
        _capture(shots, hour, f"screenshot_20260203_{time}_monitor_1.jpg")
    assert module.read_capture_presence(_NOW, None, shots) == module.CapturePresence(
        intervals=(module.PresentInterval(539 + 55 / 60, 545 + 59 / 60),),
        points=(549,),
    )


def test_scan_is_bounded_and_failure_in_one_source_does_not_hide_other_evidence(tmp_path, monkeypatch):
    photos = tmp_path / "photos"
    shots = tmp_path / "shots"
    _capture(photos, "09", "photo_20260203_090001.jpg")
    _capture(shots, "09", "screenshot_20260203_090000_monitor_1.jpg")
    real_scandir = module.os.scandir

    def guarded_scandir(folder):
        if shots in folder.parents:
            raise PermissionError("synthetic inaccessible directory")
        return real_scandir(folder)

    with monkeypatch.context() as scoped:
        scoped.setattr(module.os, "scandir", guarded_scandir)
        result = module.read_capture_presence(_NOW, photos, shots)
    assert result == module.CapturePresence(points=(540 + 1 / 60,))

    monkeypatch.setattr(module, "_MAX_ENTRIES_PER_HOUR", 0)
    assert module.read_capture_presence(_NOW, photos, shots) == module.CapturePresence()


def test_does_not_follow_file_or_hour_directory_symlinks(tmp_path):
    photos = tmp_path / "photos"
    outside = tmp_path / "other"
    target = _capture(outside, "10", "photo_20260203_100500_+0800.jpg")
    destination = photos / "2026" / "02" / "03"
    (destination / "09").mkdir(parents=True)
    try:
        (destination / "10").symlink_to(target.parent, target_is_directory=True)
        (destination / "09" / "photo_20260203_090500_+0800.jpg").symlink_to(target)
    except OSError:
        pytest.skip("This platform does not permit creating a filesystem symlink")
    assert module.read_capture_presence(_NOW, photos, None) == module.CapturePresence()


def test_windows_cloud_placeholders_do_not_redirect_unlike_junctions():
    # st_reparse_tag controls redirection, not whether the object is cloud-managed.
    assert module._is_link(SimpleNamespace(st_mode=0, st_reparse_tag=0xA0000003))
    assert not module._is_link(SimpleNamespace(st_mode=0, st_reparse_tag=0x9000001A))


def test_route_keeps_distinct_intervals_and_points_when_excel_is_unavailable(tmp_path, monkeypatch):
    photos = tmp_path / "photos"
    shots = tmp_path / "shots"
    for time in ("090000", "090100", "090300", "090700"):
        _capture(shots, "09", f"screenshot_20260203_{time}_monitor_1.jpg")

    class FixedDateTime(datetime):
        @classmethod
        def now(cls):
            return _NOW

    monkeypatch.setattr(runtime.state, "photos_path", photos)
    monkeypatch.setattr(runtime.state, "screenshots_path", shots)
    monkeypatch.setattr(system, "datetime", FixedDateTime)
    monkeypatch.setattr(system.activity_timeline, "read", lambda now: ActivityTimeline(now.date(), "unavailable"))
    client = TestClient(server.app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 12345))
    response = client.get("/api/v1/system/activity-timeline")
    assert response.status_code == 200 and response.headers["Cache-Control"] == "no-store"
    assert response.json() == {
        "date": "2026-02-03",
        "status": "unavailable",
        "activities": [],
        "activity_points": [],
        "presence": [{"start_minute": 540, "end_minute": 543}],
        "presence_points": [547],
    }


def test_query_date_selects_one_day_for_both_sources(tmp_path, monkeypatch):
    class FixedDateTime(datetime):
        @classmethod
        def now(cls):
            return _NOW

    source = tmp_path / "Time.xlsx"
    book = Workbook()
    sheet = book.active
    sheet.title = "记录"
    sheet.append(["日期", "工作"])
    sheet.append(["2026-02-02", "23:58-23:59 夜间整理"])
    sheet.append(["2026-02-03", "08:00-09:00 当日记录；23:01-23:05 尚未完成"])
    book.save(source)
    book.close()
    monkeypatch.setattr(DataLoader, "resolve_data_path", staticmethod(lambda name: source))
    monkeypatch.setattr(system, "activity_timeline", ActivityTimelineService())
    monkeypatch.setattr(system, "datetime", FixedDateTime)
    shots = tmp_path / "screens"
    monkeypatch.setattr(runtime.state, "photos_path", None)
    monkeypatch.setattr(runtime.state, "screenshots_path", shots)
    _capture(shots, "23", "screenshot_20260202_235959_monitor_1.jpg", day="02")
    _capture(shots, "08", "screenshot_20260203_080000_monitor_1.jpg")
    _capture(shots, "23", "screenshot_20260203_235959_monitor_1.jpg")
    client = TestClient(server.app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 12345))
    op = get_operation("system.activity_timeline.read")
    assert op.input_schema["properties"]["date"]["format"] == "date"
    for requested, expected_day, label, presence in [
        ("2026-02-02", "2026-02-02", "夜间整理", [1439 + 59 / 60]),
        (None, "2026-02-03", "当日记录", [480]),
        ("2026-02-03", "2026-02-03", "当日记录", [480]),
        ("2026-02-01", "2026-02-01", None, []),
    ]:
        response = client.get(op.path, params={"date": requested} if requested else {})
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "no-store"
        payload = response.json()
        assert (payload["date"], payload["status"]) == (expected_day, "ready")
        assert [item["name"] for item in payload["activities"]] == ([label] if label else [])
        assert payload["presence_points"] == presence

    for invalid in ("", "2026-2-1", "2026-02-30", "2026-02-04", "2026-02-03T00:00:00", "20260203"):
        assert client.get(op.path, params={"date": invalid}).status_code == 422
