from datetime import date

import pandas as pd
import pytest

from src.scripts import plot
from src.services import plot_dashboard
from src.services.breaststroke import read_breaststroke_sessions


def frame(*workouts):
    return pd.DataFrame({"日期": ["2001-01-02"] * len(workouts), "运动": workouts})


def test_swim_metrics_support_meters_kilometers_and_recorded_pace():
    sessions = read_breaststroke_sessions(frame(
        "蛙泳 800 米，用时 24 分 30 秒，平均心率 142",
        "游泳（蛙泳）1.2公里，耗时 36:00，心率 155",
        "蛙泳 500 米，配速 2:45/100米，心率无",
        "蛙泳了500米，配速2分30/100米，平均心率为153",
        "蛙泳 900 米，最大心率 181，平均心率 160",
    ))
    assert sessions == [
        (date(2001, 1, 2), 800, pytest.approx(3.0625), 142),
        (date(2001, 1, 2), 1200, pytest.approx(3), 155),
        (date(2001, 1, 2), 500, pytest.approx(2.75), None),
        (date(2001, 1, 2), 500, pytest.approx(2.5), 153),
        (date(2001, 1, 2), 900, None, 160),
    ]


@pytest.mark.parametrize("text", [
    "游泳800米，用时25分，心率150",
    "混合泳：蛙泳和自由泳，总距离1000米，用时30分",
    "准备蛙泳800米，用时25分",
    "蛙泳 100米配速 2:30",
    "蛙泳 25米泳池，心率0",
    "蛙泳 -500米，心率300",
])
def test_unspecified_mixed_and_invalid_records_are_not_plotted(text):
    assert read_breaststroke_sessions(frame(text)) == []


def test_same_day_sessions_stay_separate_and_do_not_borrow_other_sports_metrics():
    data = frame("跑步4公里，用时24分；蛙泳500米，心率140；蛙泳600米，用时18分；骑车8公里，心率178")
    sessions = read_breaststroke_sessions(data)
    assert [row[1:] for row in sessions] == [(500, None, 140), (600, pytest.approx(3), None)]
    running = plot.compute_preferred_running_metrics(frame("跑步4公里，用时24分，蛙泳500米，心率140"))
    assert running["distance_km"].tolist() == [4]
    assert pd.isna(running["heart_rate_bpm"].iloc[0])


@pytest.mark.parametrize(("workout", "distance", "seconds"), [
    ("08.00 游泳 1000m蛙泳24分30，心率143", 1000, 1470),
    ("08.00 蛙泳800m24分30，心率143", 800, 1470),
    ("08.00蛙泳1200m30分05，心率143", 1200, 1805),
    ("08.00蛙泳500米12分06，心率143", 500, 726),
])
def test_compact_swim_logs_keep_distance_pace_and_heart_rate(workout, distance, seconds):
    assert read_breaststroke_sessions(frame(workout)) == [
        (date(2001, 1, 2), distance, pytest.approx(seconds / 60 * 100 / distance), 143),
    ]


def test_chart_handles_gaps_and_ignores_undated_or_future_rows():
    data = pd.DataFrame({
        "日期": ["2001-01-02", "2001-01-15", None, "2099-01-01", 12345],
        "运动": ["蛙泳800米，用时24分，心率151", "蛙泳500米，心率0",
                "蛙泳900米", "蛙泳900米", "蛙泳900米"],
    })
    chart = plot_dashboard._build_breaststroke_dashboard_chart(data)
    assert chart["id"] == "breaststroke"
    series = {series["name"]: series["data"] for series in chart["option"]["series"]}
    assert series == {
        "距离 (m)": [["2001-01-02", 800], ["2001-01-15", 500]],
        "配速 (min/100 m)": [["2001-01-02", 3], ["2001-01-15", None]],
        "心率 (bpm)": [["2001-01-02", 151], ["2001-01-15", None]],
        "HRC (m/beat)": [["2001-01-02", 0.2208], ["2001-01-15", None]],
    }


def test_chart_ranges_include_sparse_series_at_the_latest_date():
    data = pd.DataFrame({
        "日期": ["2001-01-02", "2001-01-05", "2001-01-12"],
        "运动": ["蛙泳，心率138", "蛙泳，心率145",
                "蛙泳500米，用时12分，心率150；蛙泳700米，用时21分"],
    })
    option = plot_dashboard._build_breaststroke_dashboard_chart(data)["option"]
    assert option["xAxis"] == {
        "type": "category",
        "data": ["2001-01-02", "2001-01-05", "2001-01-12 #1", "2001-01-12 #2"],
        "boundaryGap": True,
    }
    assert all(zoom["xAxisIndex"] == 0 for zoom in option["dataZoom"])
    assert option["tooltip"]["trigger"] == "axis"
    for series in option["series"]:
        assert series["type"] == "line"
        assert series["showSymbol"] and not series["connectNulls"]
        axis = option["yAxis"][series["yAxisIndex"]]
        assert all(axis["min"] < value < axis["max"] for _, value in series["data"] if value is not None)
    distance = option["series"][0]
    assert distance["data"][-2:] == [["2001-01-12 #1", 500], ["2001-01-12 #2", 700]]
    assert option["series"][2]["data"][-2:] == [["2001-01-12 #1", 150], ["2001-01-12 #2", None]]
    assert option["series"][3]["data"][-2:] == [["2001-01-12 #1", 0.2778], ["2001-01-12 #2", None]]


def test_chart_ranges_have_space_around_a_single_session():
    chart = plot_dashboard._build_breaststroke_dashboard_chart(frame("蛙泳800米，心率151"))
    assert chart["option"]["xAxis"]["data"] == ["2001-01-02"]
    assert chart["option"]["xAxis"]["boundaryGap"] is True
    assert chart["option"]["tooltip"]["trigger"] == "axis"
    assert [axis["name"] for axis in chart["option"]["yAxis"]] == ["距离 (m)", "心率 (bpm)"]


def test_hrc_uses_recorded_pace_and_heart_rate_from_the_same_session():
    chart = plot_dashboard._build_breaststroke_dashboard_chart(frame(
        "蛙泳，配速2:30/100米，心率160；蛙泳500米，心率140",
    ))
    series = next(series for series in chart["option"]["series"] if series["name"] == "HRC (m/beat)")
    assert series["data"] == [["2001-01-02 #1", 0.25], ["2001-01-02 #2", None]]
    assert not series["connectNulls"]
    assert {"label": "最新 HRC", "value": "0.250 m/beat"} in chart["summary"]
