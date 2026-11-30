"""Only the owning desktop process can consume fresh sedentary events."""

import asyncio
import os

import pytest
from fastapi.testclient import TestClient

from src import server
from src.backend import application, desktop_notifications, runtime


PATH = "/api/v1/internal/desktop-notifications/drain"
TOKEN = "a" * 64
HEADER = desktop_notifications.TOKEN_HEADER


@pytest.fixture
def channel(monkeypatch):
    clock = [100.0]
    channel = desktop_notifications.DesktopNotifications(TOKEN, clock=lambda: clock[0])
    monkeypatch.setattr(desktop_notifications, "_notifications", channel)
    return channel, clock


def _client(peer="127.0.0.1"):
    return TestClient(server.app, base_url="http://127.0.0.1:8000", client=(peer, 12345))


@pytest.mark.parametrize("headers,peer", [
    ({}, "127.0.0.1"),
    ({HEADER: "b" * 64}, "127.0.0.1"),
    ({HEADER: "a"}, "127.0.0.1"),
    ([(HEADER, TOKEN), (HEADER, TOKEN)], "127.0.0.1"),
    ({HEADER: TOKEN, "Origin": "http://localhost:5173"}, "127.0.0.1"),
    ({HEADER: TOKEN, "Sec-Fetch-Site": "same-origin"}, "127.0.0.1"),
    ({HEADER: TOKEN}, "192.0.2.1"),
])
def test_browser_invalid_and_remote_requests_cannot_consume(channel, headers, peer):
    desktop_notifications.publish_sedentary(20)
    assert _client(peer).post(PATH, headers=headers).status_code == 403
    assert _client().post(PATH, headers={HEADER: TOKEN}).json() == {
        "events": [{"kind": "sedentary", "minutes": 20}],
    }


def test_drains_only_once_and_is_not_a_public_or_cached_read(channel):
    desktop_notifications.publish_sedentary(25)
    client = _client()
    assert client.get(PATH, headers={HEADER: TOKEN}).status_code == 405
    assert PATH not in server.app.openapi()["paths"]
    response = client.post(PATH, headers={HEADER: TOKEN})
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {"events": [{"kind": "sedentary", "minutes": 25}]}
    assert client.post(PATH, headers={HEADER: TOKEN}).json() == {"events": []}


def test_queue_expires_and_bounds_events_and_rejects_invalid_minutes(channel):
    queue, clock = channel
    queue.publish_sedentary(20)
    clock[0] += desktop_notifications.EVENT_TTL_SECONDS
    assert queue.drain() == []

    for invalid in (True, "20", 20.5, 0, -1, 2**31):
        queue.publish_sedentary(invalid)
    assert queue.drain() == []

    limit = desktop_notifications.PENDING_LIMIT
    for minutes in range(1, limit + 3):
        queue.publish_sedentary(minutes)
    assert [event["minutes"] for event in queue.drain()] == list(range(3, limit + 3))


def test_lifespan_consumes_the_token_and_discards_pending_events_on_exit(monkeypatch):
    monkeypatch.setattr(desktop_notifications, "_notifications", desktop_notifications.DesktopNotifications())
    monkeypatch.setenv(desktop_notifications.TOKEN_ENV, TOKEN)

    async def no_hardware():
        assert desktop_notifications.TOKEN_ENV not in os.environ

    monkeypatch.setattr(runtime, "startup_event", no_hardware)
    monkeypatch.setattr(runtime, "shutdown_event", no_hardware)
    monkeypatch.setattr(application, "start", no_hardware)
    monkeypatch.setattr(application, "stop", no_hardware)

    async def exercise():
        async with runtime.lifespan(server.app):
            desktop_notifications.publish_sedentary(20)
            assert _client().post(PATH, headers={HEADER: TOKEN}).json() == {
                "events": [{"kind": "sedentary", "minutes": 20}],
            }
            desktop_notifications.publish_sedentary(25)

    asyncio.run(exercise())
    assert _client().post(PATH, headers={HEADER: TOKEN}).status_code == 403
    assert desktop_notifications._notifications.drain() == []
