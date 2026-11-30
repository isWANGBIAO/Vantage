import asyncio
import json
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient

from src.backend import action_plans, application, settings
from src.core.user_config import save_settings
from src.services.action_plan_language import SYSTEM_LOCALE_ENV, resolve_action_plan_output_language


def test_follow_system_matches_electron_with_explicit_override(monkeypatch):
    monkeypatch.setenv(SYSTEM_LOCALE_ENV, "zh-HK")
    assert resolve_action_plan_output_language({"display_language": "system"}) == "zh-CN"
    assert resolve_action_plan_output_language({"display_language": "en-US"}) == "en-US"
    monkeypatch.setenv(SYSTEM_LOCALE_ENV, "en-GB")
    assert resolve_action_plan_output_language({"display_language": "system"}) == "en-US"
    assert resolve_action_plan_output_language({"display_language": "zh-CN"}) == "zh-CN"


@pytest.mark.parametrize("setting_path,legacy", [
    ("/api/v1/settings/display-language", False),
    ("/api/v1/settings", True),
])
def test_settings_switch_refreshes_old_plan_once_even_when_auto_runs_are_disabled(
    tmp_path, monkeypatch, setting_path, legacy,
):
    for name in ("DATA", "HISTORY", "CONFIG", "RUNTIME", "LOG"):
        monkeypatch.setenv(f"VANTAGE_{name}_DIR", str(tmp_path / name.lower()))
    monkeypatch.setattr(application, "_services", None)
    save_settings(
        {"display_language": "zh-CN", "onboarding_completed": True,
         "action_plan_auto_generate": False, "action_plan_check_interval_minutes": 0}
    )
    today = datetime.now().strftime("%Y%m%d")
    previous = tmp_path / "history" / f"action_plan_{today}_original.json"
    previous.parent.mkdir(parents=True, exist_ok=True)
    previous.write_text(json.dumps({
        "id": "original", "date": today, "analysis": {"body": "长期计划"},
        "plan": {"body": "今日计划"}, "meta": {} if legacy else {"output_language": "zh-CN"},
    }, ensure_ascii=False), encoding="utf-8")
    old_bytes = previous.read_bytes()
    started = threading.Event()
    release = threading.Event()
    observed = []

    async def revision():
        return "a" * 64

    async def raw(request, *, staging_directory: Path, output_language, source_revision):
        async def events():
            observed.append((output_language, request.replace_today))
            started.set()
            if not await asyncio.to_thread(release.wait, 5):
                raise RuntimeError("Test did not release the simulated generator")
            (staging_directory / "action_plan.json").write_text(json.dumps({
                "id": "generated-english", "date": today, "analysis": {"body": "Long-term plan"},
                "plan": {"body": "Today's plan"},
                "meta": {"output_language": output_language, "source_revision": source_revision},
            }), encoding="utf-8")
            yield json.dumps({"done": True}) + "\n"
        return StreamingResponse(events())

    monkeypatch.setattr(application, "_read_revision", revision)
    monkeypatch.setattr(action_plans, "create_action_plan_stream", raw)

    @asynccontextmanager
    async def lifespan(_app):
        services = application.get_services()
        services.scheduler.start()
        try:
            yield
        finally:
            release.set()
            await services.scheduler.close()
            await services.jobs.close()

    app = FastAPI(lifespan=lifespan)
    app.include_router(settings.router)
    app.include_router(action_plans.router)
    app.include_router(application.build_router())
    jobs_url = "/api/v1/action-plan/jobs"
    today_url = "/api/v1/action-plan/today"

    with TestClient(app) as http:
        assert http.get(jobs_url).json()["active"] is None
        assert http.get(today_url).json()["id"] == "original"
        assert http.put(setting_path, json={"display_language": "en-US"}).status_code == 200
        assert started.wait(5)
        during = http.get(jobs_url).json()
        assert during["active"]["trigger"] == "language_refresh"
        assert during["language_refresh"]["target"] == "en-US"
        assert http.get(today_url).json()["id"] == "original"
        assert http.put(setting_path, json={"display_language": "en-US"}).status_code == 200
        release.set()
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            state = http.get(jobs_url).json()
            if state["active"] is None:
                break
            time.sleep(0.02)
        assert state["language_refresh"] is None
        assert len(state["jobs"]) == 1
        assert state["jobs"][0]["status"] == "succeeded"
        assert observed == [("en-US", False)]
        latest = http.get(today_url).json()
        assert latest["meta"]["output_language"] == "en-US"
        assert latest["analysis"]["body"] == "Long-term plan"
        assert latest["plan"]["body"] == "Today's plan"
        assert previous.read_bytes() == old_bytes
