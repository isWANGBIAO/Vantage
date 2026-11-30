"""Extract dated, explicitly identified breaststroke sessions from Time.xlsx."""

import re
import unicodedata
from numbers import Real

import pandas as pd


_STROKE = r"(?:蛙泳|\bbreaststroke\b)"
_OTHER_STROKE = r"自由泳|仰泳|蝶泳|混合泳|混泳|爬泳"
_OTHER_ACTIVITY = r"跑步|慢跑|晨跑|夜跑|快跑|骑行|骑车|单车|走路|散步|步行|徒步|椭圆机"
_DISTANCE_VALUE = r"(?P<value>\d+(?:,\d{3})*(?:\.\d+)?)\s*(?P<unit>公里|千米|km(?![a-z])|米|m(?![a-z]))"
_START = re.compile(
    rf"游泳\s*(?P<leading_distance>{_DISTANCE_VALUE})\s*蛙泳"
    rf"|(?:游泳(?:\s*[(（：:]\s*)?)?{_STROKE}[)）]?|自定义游泳|游泳|{_OTHER_STROKE}|{_OTHER_ACTIVITY}",
    re.IGNORECASE,
)
_SEPARATOR = re.compile(r"[;。\n\r]+")
_DISTANCE = re.compile(
    rf"(?:^\s*(?:[,():]\s*)?(?:(?:游了?|了)\s*)?|(?:总?距离|游了)\s*:?\s*){_DISTANCE_VALUE}"
    r"(?!\s*(?:[/／]|配速|泳池|池长))",
    re.IGNORECASE,
)
_DURATION_VALUE = (
    r"(?:"
    r"(?P<clock_first>\d{1,3}):(?P<clock_second>[0-5]\d)(?::(?P<clock_third>[0-5]\d))?(?![\d:])"
    r"|"
    r"(?=\d+(?:\.\d+)?\s*(?:小时|分钟|分|秒|h\b|min\b|sec\b|s\b))"
    r"(?:(?P<hours>\d{1,2}(?:\.\d+)?)\s*(?:小时|h\b)\s*)?"
    r"(?:(?P<minutes>\d{1,3}(?:\.\d+)?)\s*(?:分钟|分|min\b)\s*)?"
    r"(?:(?P<seconds>\d{1,3}(?:\.\d+)?)\s*(?:秒|sec\b|s\b)"
    r"|(?(minutes)(?P<compact_seconds>[0-5]?\d)(?=\s*(?:[,)/]|$))))?"
    r")"
)
_DURATION = re.compile(
    r"(?:总?用时|总?耗时|总?时长|总?时间|时长为|duration\b)\s*:?\s*"
    + _DURATION_VALUE,
    re.IGNORECASE,
)
_BARE_DURATION = re.compile(
    r"(?:^|[,\s])\s*" + _DURATION_VALUE + r"(?=\s*(?:[,)]|$))",
    re.IGNORECASE,
)
_ADJACENT_DURATION = re.compile(r"\s*" + _DURATION_VALUE + r"(?=\s*(?:[,)]|$))", re.I)
_HEART_RATE = re.compile(
    r"(?:平均心率|心率|avg\.?\s*heart\s*rate|heart\s*rate)\s*(?:为|:)?\s*(\d{2,3})(?![\d.])",
    re.I,
)
_PACE = re.compile(
    r"(?:平均配速|配速|pace)\s*:?\s*" + _DURATION_VALUE + r"\s*(?:/|每|per\s*)\s*100\s*(?:米|m\b)",
    re.I,
)


def _distance_m(match):
    if not match:
        return None
    number = float(match["value"].replace(",", ""))
    if match["unit"].lower() in {"公里", "千米", "km"}:
        number *= 1000
    return number if 0 < number < float("inf") else None


def _duration_min(text, distance_match):
    match = _DURATION.search(text)
    if match is None and distance_match is not None:
        match = _ADJACENT_DURATION.match(text, distance_match.end())
    if match is None:
        # Bare clock times can be the time of day; require a unit without a label.
        match = next((candidate for candidate in _BARE_DURATION.finditer(text)
                      if any(candidate[key] for key in ("hours", "minutes", "seconds"))), None)
    return _minutes_from_match(match)


def _minutes_from_match(match):
    if not match:
        return None
    if match["clock_first"]:
        first, second = int(match["clock_first"]), int(match["clock_second"])
        if match["clock_third"] is not None:
            return (first * 3600 + second * 60 + int(match["clock_third"])) / 60 or None
        return (first * 60 + second) / 60 or None
    hours = float(match["hours"] or 0)
    minutes = float(match["minutes"] or 0)
    seconds = float(match["seconds"] or match["compact_seconds"] or 0)
    duration = hours * 60 + minutes + seconds / 60
    return duration if 0 < duration < float("inf") else None


def strip_breaststroke_records(text):
    """Keep a run in a mixed-sport cell from inheriting swim metrics."""
    if not re.search(_STROKE, text, re.I):
        return text
    # Preserve original characters (especially the delimiters of running addenda).
    parts = re.split(r"([;；。\n\r]+)", text)
    for index in range(0, len(parts), 2):
        block = parts[index]
        starts = list(_START.finditer(block))
        for i in range(len(starts) - 1, -1, -1):
            marker = starts[i]
            if re.search(_STROKE, marker.group(), re.I):
                stop = starts[i + 1].start() if i + 1 < len(starts) else len(block)
                block = block[:marker.start()] + block[stop:]
        parts[index] = block
    return "".join(parts)


def _session_texts(text):
    for block in _SEPARATOR.split(unicodedata.normalize("NFKC", text)):
        # Combined strokes without a session boundary cannot be separated reliably.
        if re.search(_OTHER_STROKE, block) and re.search(_STROKE, block, re.IGNORECASE):
            continue
        if re.search(r"(?:没游|未游|不游|没有游|不练|打算|计划|准备)\s*(?:游泳)?\s*蛙泳", block):
            continue
        starts = list(_START.finditer(block))
        for index, marker in enumerate(starts):
            if not re.search(_STROKE, marker.group(), re.IGNORECASE):
                continue
            stop = starts[index + 1].start() if index + 1 < len(starts) else len(block)
            text = block[marker.end():stop]
            if marker["leading_distance"] is not None:
                text = marker["leading_distance"] + " " + text
            yield text


def _heart_rate_bpm(text):
    # A maximum/resting value is not a session mean.
    for match in _HEART_RATE.finditer(text):
        if re.search(r"(?:最高|最大|最低|静息)\s*$", text[:match.start()]):
            continue
        bpm = int(match.group(1))
        if 40 <= bpm <= 230:
            return bpm
    return None


def read_breaststroke_sessions(frame):
    """Return (date, distance m, pace min/100 m, heart rate bpm) per session."""
    if not {"日期", "运动"}.issubset(frame.columns):
        return []
    today = pd.Timestamp.now().date()
    sessions = []
    for raw_date, workout in frame[["日期", "运动"]].itertuples(index=False, name=None):
        if not isinstance(workout, str) or not re.search(_STROKE, workout, re.IGNORECASE):
            continue
        if isinstance(raw_date, Real):
            continue  # Bare Excel numerics should not become Unix timestamps.
        date = pd.to_datetime(raw_date, errors="coerce")
        if pd.isna(date) or date.date() > today:
            continue
        for text in _session_texts(workout):
            distance_match = _DISTANCE.search(text)
            distance, duration = _distance_m(distance_match), _duration_min(text, distance_match)
            heart_rate = _heart_rate_bpm(text)
            pace = _minutes_from_match(_PACE.search(text))
            if pace is None and duration is not None and distance is not None:
                pace = duration * (100 / distance)
                if not 0 < pace < float("inf"):
                    pace = None
            if distance is not None or pace is not None or heart_rate is not None:
                sessions.append((date.date(), distance, pace, heart_rate))
    return sorted(sessions, key=lambda session: session[0])
