"""Private, process-local notification handoff from the monitor to Electron."""

import hmac
import re
import threading
import time
from collections import deque

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse


TOKEN_ENV = "VANTAGE_DESKTOP_NOTIFICATION_TOKEN"
TOKEN_HEADER = "x-vantage-desktop-notification-token"
PENDING_LIMIT = 8
EVENT_TTL_SECONDS = 90
_TOKEN_PATTERN = re.compile(r"[0-9a-f]{64}")

router = APIRouter()


class DesktopNotifications:
    def __init__(self, token=None, *, clock=time.monotonic):
        self._token = token if _TOKEN_PATTERN.fullmatch(token or "") else None
        self._clock = clock
        self._lock = threading.Lock()
        self._pending = deque(maxlen=PENDING_LIMIT)

    def authorizes(self, supplied):
        return (
            self._token is not None
            and _TOKEN_PATTERN.fullmatch(supplied or "") is not None
            and hmac.compare_digest(self._token, supplied)
        )

    def publish_sedentary(self, minutes):
        if self._token is None or type(minutes) is not int or not 0 < minutes <= 2**31 - 1:
            return
        with self._lock:
            self._pending.append((self._clock(), minutes))

    def drain(self):
        with self._lock:
            cutoff = self._clock() - EVENT_TTL_SECONDS
            events = [
                {"kind": "sedentary", "minutes": minutes}
                for timestamp, minutes in self._pending
                if timestamp > cutoff
            ]
            self._pending.clear()
            return events


_notifications = DesktopNotifications()


def configure(token=None):
    global _notifications
    _notifications = DesktopNotifications(token)


def publish_sedentary(minutes):
    _notifications.publish_sedentary(minutes)


@router.post("/api/v1/internal/desktop-notifications/drain", include_in_schema=False)
def drain_desktop_notifications(request: Request):
    # The app's loopback middleware validates the peer/Host. Unlike public
    # read-only APIs, this single-consumer endpoint must never be exposed to a
    # browser origin or activated by a renderer, even in development.
    supplied = request.headers.getlist(TOKEN_HEADER)
    notifications = _notifications
    if (
        "origin" in request.headers
        or "sec-fetch-site" in request.headers
        or len(supplied) != 1
        or not notifications.authorizes(supplied[0])
    ):
        raise HTTPException(status_code=403, detail="Desktop notification channel unavailable")
    return JSONResponse(
        {"events": notifications.drain()}, headers={"Cache-Control": "no-store"},
    )
