"""Regression coverage with synthetic local diary workbooks only."""

import hashlib
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime

from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from src import server
from src.backend import system
from src.services import activity_timeline as module
from src.services.automation_catalog import get_operation


TODAY = date(2026, 2, 3)
NOW = datetime(2026, 2, 3, 20, 0)
HEADERS = ("日期", "起床时间", "睡眠时间", "工作", "生活（饮食＋社交＋运动）", "运动", "总结")


def _workbook(path, rows, *, title="记录", headers=HEADERS):
    book = Workbook()
    actual = book.active
    actual.title = title
    actual.append(headers)
    for row in rows:
        actual.append(row)
    ignored = book.create_sheet("手机app")
    ignored.append(HEADERS)
    ignored.append((TODAY, None, None, "15:00-16:00 excluded synthetic worksheet"))
    book.save(path)
    book.close()


def _use_source(monkeypatch, source):
    def resolve(name):
        assert name == "Time.xlsx"
        return source

    monkeypatch.setattr(module.DataLoader, "resolve_data_path", staticmethod(resolve))


def _triples(payload):
    return [(item.name, item.start_minute, item.end_minute) for item in payload.activities]


def _points(payload):
    return [(item.name, item.minute, item.kind) for item in payload.activity_points]


def test_real_workbook_uses_explicit_completed_times_and_local_midnight(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    _workbook(source, [
        (date(2026, 2, 2), "22.50-07.10", None, "23.45–00.20 前夜整理"),
        (TODAY, "23.50-6.05；13.15-14.00", "7小时", "09.00-10.30 写示例，细节不要显示；"
         "同步测试 10:45–11:20；15.25 到达；20.15-21.00 未来活动；19.45-21.30 未结束；"
         "计划18.00-18.15 预排事项；29.10-29.45 无效时刻；版本号 1.10-2.30；"
         "10.20-10.20 零时长",
         "１２．０５－１２．４０ 午饭；13:05-13:30 散步", "17.30-18.00 跑步；配速 5.45-6.20/km",
         "11.30-12.00 内部总结文字"),
        (date(2026, 2, 4), "23.20-08.00", None, "05.00-06.00 明日计划"),
        ("bad-date", None, None, "09.20-10.10 无有效日期"),
    ])
    _use_source(monkeypatch, source)
    original_hash = hashlib.sha256(source.read_bytes()).digest()
    original_copy = module.DataLoader._safe_copy_excel
    snapshots = []

    def copy(source_path):
        actual = original_copy(source_path)
        assert actual != source
        snapshots.append(actual)
        return actual

    monkeypatch.setattr(module.DataLoader, "_safe_copy_excel", staticmethod(copy))
    result = module.ActivityTimelineService().read(NOW)
    assert result.date == TODAY and result.status == "ready"
    assert _triples(result) == [
        ("前夜整理", 0, 20), ("睡眠", 0, 365), ("写示例", 540, 630),
        ("同步测试", 645, 680), ("总结", 690, 720), ("午饭", 725, 760), ("散步", 785, 810),
        ("睡眠", 795, 840), ("跑步", 1050, 1080),
    ]
    assert _points(result) == [("到达", 925, "activity")]
    assert [item.kind for item in result.activities].count("sleep") == 2
    assert len(snapshots) == 1 and not snapshots[0].exists()
    assert hashlib.sha256(source.read_bytes()).digest() == original_hash


def test_multiple_ranges_share_a_cell_without_leaking_unrelated_clauses(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    _workbook(source, [
        ("2026/2/3", "00.42-07.10", None,
         "08.30-09.15 整理页，10.05-11.15 合并草稿；12.15 记录单点；"
         "下午2:15–3:25 检查文档；维护开始 17.15-17.80 无效分钟；"
         "昨天 09:15-09:50 非本日; 明日10.00-11.00 非本日；"
         "后天 11:00-12:00 非本日；前天 15:30-16:00 非本日；"
         "22.15-次日01.30 下一天结束"),
    ])
    _use_source(monkeypatch, source)
    result = module.ActivityTimelineService().read(NOW)
    assert _triples(result) == [
        ("睡眠", 42, 430), ("整理页", 510, 555), ("合并草稿", 605, 675), ("检查文档", 855, 925),
    ]
    assert _points(result) == [("记录单点", 735, "activity")]


def test_named_clock_points_are_independent_of_intervals_and_filtered_at_now(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    _workbook(source, [
        (date(2026, 2, 2), None, None, "23.59 昨日记录"),
        (TODAY, "08:10 起床", None,
         "８．１０ 工作签到，后面的说明；复核文档 (08:10)\n08:10-08:20 整理报告；"
         "于 08:11 提交摘要；中午12点整 午会；讨论结束于 下午2点半；23:00 晚间记录",
         "08:10 工作签到；上午 8 点 15 分 到达；9:20米饭；"
         "晚餐 18:25；23:05 计划出门",
         "09:30 拉伸；10点50分 完成训练；13.18同步结果", "08:10 此列不能显示"),
        (date(2026, 2, 4), None, None, "00:05 午夜记录"),
        ("无效日期", None, None, "07:00 无日期记录"),
    ])
    _use_source(monkeypatch, source)
    service = module.ActivityTimelineService()
    first = service.read(datetime(2026, 2, 3, 8, 10, 21))
    assert _triples(first) == []
    assert _points(first) == [("复核文档", 490, "activity"), ("工作签到", 490, "activity"),
                              ("总结", 490, "activity"), ("起床", 490, "activity")]
    cache = service._cache
    second = service.read(NOW)
    assert service._cache is cache
    assert _triples(second) == [("整理报告", 490, 500)]
    assert _points(second) == [
        ("复核文档", 490, "activity"), ("工作签到", 490, "activity"), ("总结", 490, "activity"),
        ("起床", 490, "activity"), ("提交摘要", 491, "activity"),
        ("到达", 495, "activity"), ("米饭", 560, "activity"), ("拉伸", 570, "activity"),
        ("完成训练", 650, "activity"), ("午会", 720, "activity"), ("同步结果", 798, "activity"), ("讨论结束", 870, "activity"),
        ("晚餐", 1105, "activity"),
    ]
    assert _points(service.read(datetime(2026, 2, 3, 23, 30)))[-1] == ("晚间记录", 1380, "activity")
    assert _points(service.read(datetime(2026, 2, 4, 0, 5))) == [("午夜记录", 5, "activity")]


def test_does_not_turn_quantities_invalid_ranges_or_nonactual_text_into_points(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    _workbook(source, [(TODAY, None, None,
        "5.45 公里；5:45 /km；配速 5:45；5:45 配速测试；版本号 1.10；1.10 版本；"
        "4.50 kg训练负重；7.30 小时；9.15 3 公里，训练；12.25mg称重；比例 1:30；"
        "计划09:20 确认；09:30 计划同步；08:00 未开始写作；会面改到 11:00；"
        "昨天 10:45；08:20 昨晚整理；08:40 据说文档已通过；08:50 左右阅读；"
        "09:30-09:80 非法结束；12.15-12.15 零长度；08:45-9.5 坏范围；"
        "09点到10点 中文时段；08.25 阅读到10点；24:00 不属于今天；9点62分 不合法；"
        "2.10版本更新；内部引用为 2026-02-03 11:00；09:15；整理论文 13.15；10:00:30 带秒未支持",
    )])
    _use_source(monkeypatch, source)
    assert _points(module.ActivityTimelineService().read(NOW)) == []


def test_wide_excel_used_range_only_iterates_selected_columns(tmp_path, monkeypatch):
    class ObservedSheet:
        def __init__(self, sheet):
            self.sheet = sheet

        def __getattr__(self, name):
            return getattr(self.sheet, name)

        def iter_rows(self, **kwargs):
            requested_widths.append(kwargs["max_col"])
            return self.sheet.iter_rows(**kwargs)

    class ObservedBook:
        def __init__(self, workbook):
            self.book = workbook

        def __getattr__(self, name):
            return getattr(self.book, name)

        def __getitem__(self, name):
            return ObservedSheet(self.book[name])

    source = tmp_path / "Time.xlsx"
    _workbook(source, [(TODAY, None, None, "09:00-09:20 本次工作")])
    wide_book = load_workbook(source)
    wide_book["记录"].cell(row=2, column=16384).number_format = "0.00"
    wide_book.save(source)
    wide_book.close()
    _use_source(monkeypatch, source)
    requested_widths = []
    monkeypatch.setattr(module, "load_workbook", lambda *args, **kwargs: ObservedBook(load_workbook(*args, **kwargs)))

    assert _triples(module.ActivityTimelineService().read(NOW)) == [("本次工作", 540, 560)]
    assert requested_widths == [module._MAX_HEADER_COLUMNS, len(HEADERS)]


def test_all_named_columns_use_their_label_without_returning_private_notes(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    _workbook(source, [(TODAY, "01.03-01.23 内部备注；下午2点半到3点 洗澡", "04:12", "12.05 睡醒后的随笔",
                        "17:18-18:20", "4.30-5.20 kg", "30分钟", "11:00-12:00", "1.12-2.43",
                        "于明天 13:00-14:00 会议")],
              headers=("日期", "洗澡", "散步", "观察", "新增活动", "负重", "计时", "账号", "版本", "备注"))
    _use_source(monkeypatch, source)
    result = module.ActivityTimelineService().read(NOW)
    assert _triples(result) == [("洗澡", 63, 83), ("洗澡", 870, 900), ("新增活动", 1038, 1100)]
    assert _points(result) == [("散步", 252, "activity"), ("观察", 725, "activity")]


def test_historical_date_clips_both_midnights_and_uses_real_completion_time(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    _workbook(source, [
        (date(2026, 2, 1), None, None, "23:30-01:00 昨晚"),
        (date(2026, 2, 2), None, None, "23:20-02:30 跨夜活动", "23:50 夜间记录"),
        (TODAY, "23.15-06.05"),
    ])
    _use_source(monkeypatch, source)
    s = module.ActivityTimelineService()
    day = date(2026, 2, 2)
    early = s.read(datetime(2026, 2, 3, 1, 0), day=day)
    assert early.date == day and _triples(early) == [("昨晚", 0, 60)]
    assert _points(early) == [("夜间记录", 1430, "activity")]
    later = s.read(NOW, day=day)
    assert _triples(later) == [("昨晚", 0, 60), ("睡眠", 1395, 1440), ("跨夜活动", 1400, 1440)]
    assert s.read(NOW, day=date.min) == module.ActivityTimeline(date.min, "ready")


def test_unfinished_ranges_become_visible_from_cached_candidates(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    _workbook(source, [(TODAY, None, None, "09:00-09:20 本次工作")])
    _use_source(monkeypatch, source)
    service = module.ActivityTimelineService()
    assert service.read(datetime(2026, 2, 3, 9, 15)).activities == ()
    cache = service._cache
    assert _triples(service.read(datetime(2026, 2, 3, 9, 20))) == [("本次工作", 540, 560)]
    assert service._cache is cache


def test_empty_missing_and_corrupt_sources_remain_distinct(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    _use_source(monkeypatch, source)
    service = module.ActivityTimelineService()
    assert service.read(NOW).status == "unavailable"
    source.write_text("broken test workbook", encoding="utf-8")
    assert service.read(NOW).status == "unavailable"
    _workbook(source, [], title="预测")
    assert service.read(NOW).status == "unavailable"
    _workbook(source, [], headers=("错误日期列", "工作"))
    assert service.read(NOW).status == "unavailable"
    _workbook(source, [(TODAY, None, "8小时", "安排讨论 30 分钟")])
    assert service.read(NOW) == module.ActivityTimeline(TODAY, "ready")
    source.unlink()
    assert service.read(NOW).status == "unavailable"


def test_concurrent_readers_reuse_snapshot_and_reopen_on_edit_day_rollover_or_ttl(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    _workbook(source, [(TODAY, None, None, "10.00-11.00 上午活动；23.45-00.20 夜间活动")])
    _use_source(monkeypatch, source)
    service = module.ActivityTimelineService()
    stamp = [0.0]
    monkeypatch.setattr(module, "monotonic", lambda: stamp[0])
    calls = []
    all_readers_started = threading.Barrier(4)

    def copy(path):
        snapshot = tmp_path / f"snapshot-{len(calls)}.xlsx"
        calls.append(snapshot)
        shutil.copyfile(path, snapshot)
        return snapshot

    def read(_):
        all_readers_started.wait(timeout=5)
        return service.read(NOW)

    monkeypatch.setattr(module.DataLoader, "_safe_copy_excel", staticmethod(copy))
    with ThreadPoolExecutor(max_workers=4) as executor:
        results = list(executor.map(read, range(4)))
    assert all(results[0] == item for item in results)
    assert len(calls) == 1

    _workbook(source, [(TODAY, None, None, "10.00-12.00 更新活动；23.45-00.20 夜间活动")])
    assert _triples(service.read(NOW)) == [("更新活动", 600, 720)]
    assert len(calls) == 2

    midnight = datetime(2026, 2, 4, 0, 30)
    assert _triples(service.read(midnight)) == [("夜间活动", 0, 20)]
    assert len(calls) == 3

    stamp[0] = module._CACHE_MAX_AGE_SECONDS + 1
    assert _triples(service.read(midnight)) == [("夜间活动", 0, 20)]
    assert len(calls) == 4
    assert not any(path.exists() for path in calls)


def test_edits_during_snapshot_read_do_not_publish_a_partial_version(tmp_path, monkeypatch):
    source = tmp_path / "Time.xlsx"
    snapshot = tmp_path / "copy.xlsx"
    _workbook(source, [(TODAY, None, None, "10.00-11.00 旧活动")])
    _use_source(monkeypatch, source)
    service = module.ActivityTimelineService()

    def changing_copy(path):
        shutil.copyfile(path, snapshot)
        _workbook(source, [(TODAY, None, None, "10.00-11.35 新工作内容")])
        return snapshot

    monkeypatch.setattr(module.DataLoader, "_safe_copy_excel", staticmethod(changing_copy))
    assert service.read(NOW) == module.ActivityTimeline(TODAY, "unavailable")
    assert not snapshot.exists()

    def stable_copy(path):
        shutil.copyfile(path, snapshot)
        return snapshot

    monkeypatch.setattr(module.DataLoader, "_safe_copy_excel", staticmethod(stable_copy))
    assert _triples(service.read(NOW)) == [("新工作内容", 600, 695)]
    assert not snapshot.exists()


def test_route_and_catalog_keep_the_local_only_no_store_contract(monkeypatch):
    def fake_read(now):
        return module.ActivityTimeline(TODAY, "ready", (
            module.ActivityInterval("synthetic", 60, 90),
        ), activity_points=(module.ActivityPoint("synthetic marker", 95),))

    monkeypatch.setattr(system.activity_timeline, "read", fake_read)
    monkeypatch.setattr(system._runtime.state, "photos_path", None)
    monkeypatch.setattr(system._runtime.state, "screenshots_path", None)
    op = get_operation("system.activity_timeline.read")
    assert op.method == "GET" and op.sensitive and not op.mutation
    assert op.path == "/api/v1/system/activity-timeline"
    client = TestClient(server.app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 12345))
    response = client.get(op.path)
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    assert response.json() == {
        "date": "2026-02-03", "status": "ready", "presence": [], "presence_points": [],
        "activities": [{"name": "synthetic", "start_minute": 60, "end_minute": 90, "kind": "activity"}],
        "activity_points": [{"name": "synthetic marker", "minute": 95, "kind": "activity"}],
    }
    assert client.get(op.path, headers={"Origin": "https://untrusted.invalid"}).status_code == 403
    off_device = TestClient(server.app, base_url="http://127.0.0.1:8000", client=("203.0.113.10", 12345))
    assert off_device.get(op.path).status_code == 403
