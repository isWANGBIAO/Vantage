"""Read explicit local-clock activity intervals and points from Time.xlsx."""

import re
import subprocess
import threading
import unicodedata
from dataclasses import dataclass
from datetime import date, datetime, time
from pathlib import Path
from time import monotonic
from typing import Literal
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from src.utils.data_loader import DataLoader
from src.services.presence_timeline import PresentInterval


DAY_MINUTES = 24 * 60
_SHEET_NAME = "记录"
# These free-form activity columns supply their own short event names. Other
# named columns in 记录 supply a label, never their private trailing notes.
_ACTIVITY_HEADERS = {"工作": "工作", "生活(饮食+社交+运动)": "生活", "运动": "运动"}
_WAKE_HEADER = "起床时间"
_NON_ACTIVITY_HEADERS = {"日期", "周几", "星期", "星期几", "days", "序号", "天数"}
_SENSITIVE_HEADER = re.compile(r"密码|凭据|令牌|密钥|账号|password|api.?key|token|secret", re.I)
_METRIC_HEADER = re.compile(r"时长|睡眠时间|屏幕使用时间|体重|体脂|身高|配速|心率|版本|距离|比分|费用|金额|耗时|用时|占比|比例|得分|单位")
_CACHE_MAX_AGE_SECONDS = 180
_MAX_HEADER_COLUMNS = 16384  # Excel's maximum width; read the header only at this width.
_CLOCK_MARKER = r"凌晨|早晨|早上|上午|中午|下午|傍晚|晚上|夜里|夜间"
_CLOCK_END = (r"(?:(?P<separator>[.:])\s*(?P<minute>[0-9]{2})|点(?:\s*(?P<clock_minute>[0-9]{1,2})\s*分"
              r"|(?P<bare_minute>[0-9]{2})|(?P<half>半)|整)?)")
_CLOCK_PARTS = re.compile(rf"(?P<marker>{_CLOCK_MARKER})?\s*(?P<hour>[0-9]{{1,2}})\s*{_CLOCK_END}")
# The range pattern embeds the same clock grammar twice; it needs noncapturing parts.
_CLOCK = re.sub(r"\(\?P<\w+>", "(?:", _CLOCK_PARTS.pattern)
_TIME_RANGE = re.compile(
    rf"(?<![A-Za-z0-9.:])(?P<start>{_CLOCK})\s*(?:[-–—~〜～]|至|到)\s*"
    rf"(?:(?P<next_day>次日|翌日)\s*)?(?P<end>{_CLOCK})(?![0-9]|[.:][0-9])"
)
_SEPARATORS = re.compile(r"[\n\r;。]+")
_NOT_ROW_ACTIVITY = re.compile(
    r"^(?:计划|预计|打算|拟于|待定|预约|待办|昨天|昨日|明天|明日|后天|前天|明早|明晚|下周|"
    r"todo\b|planned\b|yesterday\b|tomorrow\b)",
    re.IGNORECASE,
)
_UNIT_SUFFIX = re.compile(r"^\s*(?:[/／]|每\s*)(?:(?:100\s*)?[mk]|公里|千米|米)", re.IGNORECASE)
_NON_CLOCK_LABEL = re.compile(r"(?:配速|版本(?:号|区间)?|时长区间|pace|version)\s*[:=]?\s*(?:[([]\s*)?$", re.IGNORECASE)
_POINT_CLOCK = re.compile(rf"(?<![A-Za-z0-9.:]){_CLOCK_PARTS.pattern}(?![0-9]|[.:][0-9])")
_POINT_DOT_LABEL_START = re.compile(r"^[\s:：,，、(（\[【–—\u3400-\u9fff]")
_POINT_UNIT = re.compile(
    r"^\s*(?:[%°℃¥￥]|[x×]\s*[0-9]|公里|千米|厘米|毫米|米(?!饭|线)|秒|分钟|分(?:钟|钱|/|$)|小时|元|万|"
    r"千克|毫克|毫升|克|升|个|次|岁|度|[天周月年人篇张件杯组]\s*(?:$|[\s,，、(])|"
    r"(?:bpm|km|cm|mm|kg|mg|ml|min|ms|[mhgs])(?![A-Za-z]))",
    re.IGNORECASE,
)
_POINT_MEASUREMENT = re.compile(r"(?:配速|版本(?:号|区间)?|时长|耗时|用时|历时|计时|比分|比例|持续|耗费|pace\b|version\b|duration\b|score\b|ratio\b)", re.IGNORECASE)
_POINT_NON_EVENT = re.compile(
    r"^(?:未定|未开始|未进行|未完成|预定|预排|原定|原计划|将于|打算|约在|定在|另约|截止|推迟|提前到|改到|"
    r"左右|上下|之前|之后|大约|约莫|听说|据说|时钟显示|时间显示|"
    r"昨[早晚夜]|前晚|今后|次日|翌日|当时|上[周月]|下[周月]|星期[一二三四五六日天]|"
    r"[0-9]{1,2}月[0-9]{1,2}日|rescheduled\b|scheduled\b|not\s+yet\b|around\s)", re.IGNORECASE,
)
_POINT_NON_EVENT_PREFIX = re.compile(
    r"(?:预计|打算|计划于|希望|将于|约在|定在|改到|推迟到|提前到|提醒|截止(?:到|至)?|"
    r"昨天|昨日|明天|明日|前天|后天|(?:上|下)?(?:周|星期)[一二三四五六日天]|[0-9]{1,2}月[0-9]{1,2}日|due\s+at|around|about)\s*[：:]?\s*$",
    re.IGNORECASE,
)
_POINT_RANGE_EDGE = re.compile(rf"^\s*(?:[-–—~〜～]|至|到)\s*(?:[0-9]|次日|翌日|{_CLOCK_MARKER})")
_POINT_AT = re.compile(r"^(?:于|在|时间|时刻|at)$", re.IGNORECASE)
_POINT_AT_SUFFIX = re.compile(r"(?:于|\s+at)\s*$", re.IGNORECASE)
_EXPLICIT_DATE = re.compile(r"(?<![0-9])(?:[0-9]{4}\s*[-/.年]\s*)?[0-9]{1,2}\s*[-/月]\s*[0-9]{1,2}(?![0-9])")
_NAME_SPLIT = re.compile(r"[,，、。()\[\]【】|:：]|\s+[–—-]\s+")
_STRIP_NAME = " \t-–—~:：()[]【】,，、|、。"
_PM_MARKERS = ("下午", "傍晚", "晚上", "夜里", "夜间", "中午")


@dataclass(frozen=True)
class ActivityInterval:
    name: str
    start_minute: int
    end_minute: int
    kind: Literal["activity", "sleep"] = "activity"


@dataclass(frozen=True)
class ActivityPoint:
    name: str
    minute: int
    kind: Literal["activity", "sleep"] = "activity"


@dataclass(frozen=True)
class ActivityTimeline:
    date: date
    status: Literal["ready", "unavailable"]
    activities: tuple[ActivityInterval, ...] = ()
    presence: tuple[PresentInterval, ...] = ()
    presence_points: tuple[float, ...] = ()
    activity_points: tuple[ActivityPoint, ...] = ()


@dataclass(frozen=True)
class _Candidate:
    interval: ActivityInterval
    # End relative to today's midnight. Tomorrow's end is not evidence of
    # completed activity today, even though some of its span is in today.
    completed_at: int


@dataclass(frozen=True)
class _DiaryCandidates:
    intervals: tuple[_Candidate, ...]
    points: tuple[ActivityPoint, ...]


@dataclass(frozen=True)
class _CacheEntry:
    signature: tuple
    day: date
    read_at: float
    candidates: _DiaryCandidates


class _UnstableWorkbook(OSError):
    """The live workbook changed while an independent snapshot was being read."""


def _text(value: str) -> str:
    return unicodedata.normalize("NFKC", value)


def _row_date(value) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        raw = _text(value).strip().replace("/", "-")
        if not re.fullmatch(r"[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[ T]00:00(?::00)?)?", raw):
            return None
        try:
            year, month, day = (int(part) for part in re.split(r"[ T]", raw, maxsplit=1)[0].split("-"))
            return date(year, month, day)
        except ValueError:
            return None
    return None


def _clock_minutes(text: str, *, allow_midnight_end=False) -> int | None:
    clock = _CLOCK_PARTS.fullmatch(text.strip())
    if clock is None:
        return None
    hour = int(clock["hour"])
    minute = int(clock["minute"] or clock["clock_minute"] or clock["bare_minute"] or ("30" if clock["half"] else "0"))
    marker = clock["marker"]
    if hour == 24 and minute == 0 and not marker and allow_midnight_end:
        return DAY_MINUTES
    if minute >= 60 or hour >= 24:
        return None
    if marker in _PM_MARKERS and 1 <= hour < 12:
        hour += 12
    elif marker == "凌晨" and hour == 12:
        hour = 0
    return hour * 60 + minute


def _name_fragment(text: str, *, end=False) -> str:
    parts = _NAME_SPLIT.split(text.strip(_STRIP_NAME))
    if end:
        parts.reverse()
    for part in parts:
        part = " ".join(part.strip(_STRIP_NAME).split())
        part = re.sub(r"(?:从|自)\s*$", "", part).strip()
        if part and not part[0].isdigit() and any(ch.isalpha() for ch in part):
            return part[:72]
    return ""


def _segments(value, fallback: str, *, header_label=False):
    """Yield explicit ranges only, never infer a position from a duration."""
    if not isinstance(value, str):
        return
    sleep = fallback == "睡眠"
    for line in _SEPARATORS.split(_text(value)):
        line = line.strip()
        if _NOT_ROW_ACTIVITY.match(line) or _POINT_NON_EVENT.match(line):
            continue
        matches = list(_TIME_RANGE.finditer(line))
        for index, match in enumerate(matches):
            before = line[matches[index - 1].end() if index else 0 : match.start()]
            after = line[match.end() : matches[index + 1].start() if index + 1 < len(matches) else len(line)]
            if header_label and (_EXPLICIT_DATE.search(before) or _POINT_NON_EVENT_PREFIX.search(before)
                                 or _POINT_UNIT.match(after) or _POINT_MEASUREMENT.search(before.strip(_STRIP_NAME))):
                continue
            if (_NON_CLOCK_LABEL.search(before) or _UNIT_SUFFIX.match(after)
                    or _NOT_ROW_ACTIVITY.match(before.strip(_STRIP_NAME))
                    or _NOT_ROW_ACTIVITY.match(after.strip(_STRIP_NAME))):
                continue
            start = _clock_minutes(match["start"])
            end = _clock_minutes(match["end"], allow_midnight_end=True)
            if start is None or end is None:
                continue
            # A shared explicit PM marker can qualify a later bare end in
            # the same afternoon. An earlier clock like 晚上9点–1点 stays
            # an overnight end instead of inheriting PM.
            if (not match["next_day"] and match["start"].startswith(_PM_MARKERS)
                    and match["end"][0].isdigit() and 60 <= end < 12 * 60 and end + 12 * 60 > start):
                end += 12 * 60
            if start == end:
                continue
            crosses_midnight = end < start or bool(match["next_day"])
            if crosses_midnight and end >= start:
                # An explicit next-day end at the same or later clock would
                # span 24h or more; it is not a single daily timeline entry.
                continue
            kind = "sleep" if sleep else "activity"
            if sleep:
                duration = end + DAY_MINUTES * crosses_midnight - start
                if duration > 18 * 60:
                    continue
                # The sleep cell is logged against the date of waking.
                yield fallback, start - DAY_MINUTES * crosses_midnight, end, kind
            elif header_label:
                yield fallback, start, end + DAY_MINUTES * crosses_midnight, kind
            else:
                left, right = _name_fragment(before, end=True), _name_fragment(after)
                # If multiple ranges share a clause, prefer text outside the
                # adjacent range on the respective end. Do not give a middle
                # range a name when both neighbours supply plausible labels.
                if index == 0:
                    name = left or right
                elif index == len(matches) - 1:
                    name = right or left
                else:
                    name = (left or right) if not (left and right) else ""
                yield name or fallback, start, end + DAY_MINUTES * crosses_midnight, kind


def _points(value, column_label=None):
    """Yield only named calendar-clock events, never durations or range endpoints."""
    if isinstance(value, time) and column_label:
        yield ActivityPoint(column_label, value.hour * 60 + value.minute)
        return
    if not isinstance(value, str):
        return
    for line in _SEPARATORS.split(_text(value)):
        line = line.strip()
        if not line or _NOT_ROW_ACTIVITY.match(line) or _POINT_NON_EVENT.match(line) or _TIME_RANGE.search(line):
            continue

        # Multiple clock-looking tokens in one clause can indicate an
        # unsupported range or narration. Delimited clauses are independent.
        matches = list(_POINT_CLOCK.finditer(line))
        if len(matches) != 1:
            continue
        match = matches[0]
        before, after = line[:match.start()], line[match.end():]
        left, right = before.strip(_STRIP_NAME), after.strip(_STRIP_NAME)
        if ((left and right and not _POINT_AT.fullmatch(left)) or (right and right[0].isdigit())
                or _POINT_RANGE_EDGE.match(after) or _POINT_UNIT.match(after) or _UNIT_SUFFIX.match(after)
                or _NON_CLOCK_LABEL.search(before) or _POINT_NON_EVENT_PREFIX.search(before)
                or _EXPLICIT_DATE.search(before)):
            continue
        # H.MM is a diary convention only at the beginning of an entry,
        # followed by a delimiter or directly by a Chinese event label.
        # Bare decimals elsewhere are ambiguous.
        if match["separator"] == "." and not match["marker"] and (left or not _POINT_DOT_LABEL_START.match(after)
                and not (column_label and not after)):
            continue
        name = _name_fragment(after) if right else _name_fragment(_POINT_AT_SUFFIX.sub("", before), end=True)
        if (not (name or column_label) or _NOT_ROW_ACTIVITY.match(name) or _POINT_NON_EVENT.match(name)
                or _POINT_MEASUREMENT.match(name)):
            continue

        minute = _clock_minutes(match[0])
        if minute is not None:
            yield ActivityPoint(column_label or name, minute)


def _read_candidates(snapshot: Path, day: date) -> _DiaryCandidates:
    workbook = load_workbook(snapshot, read_only=True, data_only=True)
    try:
        if _SHEET_NAME not in workbook.sheetnames:
            raise ValueError("The actual diary worksheet is unavailable")
        sheet = workbook[_SHEET_NAME]
        # Styled empty columns can make Excel report a width of 16,384; don't
        # materialize them for every historical day. Also distrust an outdated
        # used-range dimension (such as A1:A1 from a non-Excel writer).
        sheet.reset_dimensions()
        header_row = next(sheet.iter_rows(min_row=1, max_row=1, max_col=_MAX_HEADER_COLUMNS, values_only=True), ())
        headers = [_text(item).strip() if isinstance(item, str) else "" for item in header_row]
        if "日期" not in headers:
            raise ValueError("The actual diary date column is unavailable")
        date_index = headers.index("日期")
        fields = [(index, "睡眠" if header == _WAKE_HEADER else _ACTIVITY_HEADERS.get(header, header),
                   header != _WAKE_HEADER and header not in _ACTIVITY_HEADERS)
                  for index, header in enumerate(headers)
                  if header and len(header) <= 64 and header.lower() not in _NON_ACTIVITY_HEADERS
                  and not _SENSITIVE_HEADER.search(header)]
        if not fields:
            raise ValueError("The actual diary activity columns are unavailable")
        selected_width = max(date_index, *(index for index, _, _ in fields)) + 1
        rows = sheet.iter_rows(min_row=2, max_col=selected_width, values_only=True)
        intervals: set[_Candidate] = set()
        points: set[ActivityPoint] = set()
        for row in rows:
            record_date = _row_date(row[date_index])
            if record_date is None or abs((record_date - day).days) > 1:
                continue
            shift = (record_date - day).days * DAY_MINUTES
            for index, label, header_label in fields:
                if shift > 0 and label != "睡眠":
                    continue  # Only sleep is recorded against the ending date.
                value = row[index]
                metric_column = header_label and _METRIC_HEADER.search(label) is not None
                if metric_column and (not isinstance(value, str) or not any(ch.isalpha() for ch in value)):
                    continue  # e.g. an hours-of-sleep value, a biometric range or a pace.
                for name, start, end, kind in _segments(value, label, header_label=header_label):
                    start, end = start + shift, end + shift
                    clipped_start, clipped_end = max(0, start), min(DAY_MINUTES, end)
                    if clipped_start < clipped_end:
                        intervals.add(_Candidate(ActivityInterval(name, clipped_start, clipped_end, kind), end))
                if record_date == day:
                    if label == "睡眠":
                        # This column is attributed to the wake date. A single
                        # clear clock is a wake event, not a guessed sleep span.
                        if not (isinstance(value, str) and re.fullmatch(r"\s*\d{1,2}\.\d{2}\s*", _text(value))):
                            points.update(_points(value, "起床"))
                    elif metric_column:
                        # A point in metric prose needs a named event. Do not
                        # present a bare clock-shaped measurement as an event.
                        points.update(ActivityPoint(label, p.minute) for p in _points(value))
                    else:
                        points.update(_points(value, label if header_label else None))
        return _DiaryCandidates(
            tuple(sorted(intervals, key=lambda item: (
                item.interval.start_minute, item.interval.end_minute, item.interval.name, item.interval.kind,
            ))),
            tuple(sorted(points, key=lambda item: (item.minute, item.name, item.kind))),
        )
    finally:
        workbook.close()


def _signature(source: Path) -> tuple:
    stat = source.stat()
    return (source, stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)


class ActivityTimelineService:
    """One private, in-memory cache entry; concurrent readers share a build."""

    def __init__(self):
        self._lock = threading.Lock()
        self._cache: _CacheEntry | None = None

    def read(self, now: datetime | None = None, *, day: date | None = None) -> ActivityTimeline:
        now = now if now is not None else datetime.now()
        day = now.date() if day is None else day
        if day > now.date():
            raise ValueError("Future activity dates are not supported")
        with self._lock:
            try:
                source = DataLoader.resolve_data_path("Time.xlsx")
                signature = _signature(source)
                cache = self._cache
                if (cache is None or cache.signature != signature or cache.day != day
                        or monotonic() - cache.read_at >= _CACHE_MAX_AGE_SECONDS):
                    snapshot = DataLoader._safe_copy_excel(source)
                    try:
                        candidates = _read_candidates(snapshot, day)
                        if _signature(source) != signature:
                            raise _UnstableWorkbook("The activity workbook changed during its snapshot read")
                    finally:
                        snapshot.unlink(missing_ok=True)
                    cache = _CacheEntry(signature, day, monotonic(), candidates)
                    self._cache = cache
            except (OSError, KeyError, ValueError, BadZipFile, InvalidFileException, ParseError, subprocess.SubprocessError):
                self._cache = None
                # Never return a raw file path or notebook content as an error.
                return ActivityTimeline(day, "unavailable")

            current_minute = (now.date() - day).days * DAY_MINUTES + 60 * now.hour + now.minute
            activities = tuple(dict.fromkeys(item.interval for item in cache.candidates.intervals
                                             if item.completed_at <= current_minute))
            points = tuple(item for item in cache.candidates.points if item.minute <= current_minute)
            return ActivityTimeline(day, "ready", activities, activity_points=points)


activity_timeline = ActivityTimelineService()
