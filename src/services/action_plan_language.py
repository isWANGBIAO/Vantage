"""Resolve the action-plan language from the existing display preference."""

import locale
import os
from collections.abc import Mapping

from src.core.user_config import load_settings

OUTPUT_LANGUAGES = ("zh-CN", "en-US")
OUTPUT_LANGUAGE_ENV = "VANTAGE_ACTION_PLAN_OUTPUT_LANGUAGE"
SYSTEM_LOCALE_ENV = "VANTAGE_DESKTOP_SYSTEM_LOCALE"


class ActionPlanOutputLanguageChanged(Exception):
    """A staged result no longer matches the selected language."""


def resolve_action_plan_output_language(settings: Mapping | None = None) -> str:
    if settings is None:
        settings = load_settings()
    preferred = settings.get("display_language")
    if preferred in OUTPUT_LANGUAGES:
        return preferred

    # The packaged backend uses the same locale as the desktop renderer.
    # Standalone CLI/backend launches fall back to their host locale.
    system_locale = os.environ.get(SYSTEM_LOCALE_ENV) or locale.getlocale()[0] or ""
    return "zh-CN" if system_locale.strip().lower().startswith(("zh", "chinese")) else "en-US"
