import json
import os
import tempfile
import threading
from copy import deepcopy
from pathlib import Path

from src.core.config import Config

SETTINGS_FILE_NAME = "settings.json"
PROVIDERS_FILE_NAME = "providers.json"
MIGRATION_STATE_FILE_NAME = "migration-state.json"

SETTINGS_VERSION = 2
PROVIDERS_VERSION = 2
PROVIDER_TYPE_OPENAI_COMPATIBLE = "openai-compatible"
MIGRATION_STATE_VERSION = 1
USER_CONFIG_LOCK = threading.RLock()
DEFAULT_VOICE_MODEL = "FunAudioLLM/SenseVoiceSmall"
MAX_ACTION_PLAN_CHECK_INTERVAL_MINUTES = 35_791
PROVIDER_MODE_INHERIT_AI = "inherit_ai"
PROVIDER_MODE_CUSTOM = "custom"
DEFAULT_LOCAL_PROXY_BASE_URL = "http://127.0.0.1:8317/v1"
REMOVED_PROVIDER_KEYWORD = "gemi" + "ni"
LOCAL_PROXY_PROVIDER_ROUTES = {
    "custom",
    "cliproxyapi",
    "cliproxyapi_primary",
    "local",
    "local_proxy",
}

DEFAULT_SAMPLING_DEFAULTS = {
    "temperature": 1.0,
    "top_p": 0.95,
    "top_k": 20,
}

# Reasoning levels offered when a model has no profile of its own. The order is
# the clamping order: an unsupported level falls back to the nearest lower one.
DEFAULT_REASONING_TIERS = ["low", "medium", "high", "xhigh"]

DEFAULT_MODEL_PROFILES = {
    "qwen3.6-27b": {
        "parameters": {"temperature": 1.0, "top_p": 0.95, "top_k": 20, "presence_penalty": 0.0},
        "omit_parameters": ["frequency_penalty"],
    },
    "qwen3.8-*": {
        "parameters": {"temperature": 1.0, "top_p": 0.95, "top_k": 20, "presence_penalty": 0.0},
        "omit_parameters": ["frequency_penalty"],
        "extra": {"chat_template_kwargs": {"enable_thinking": True, "preserve_thinking": True}},
        "reasoning_tiers": ["low", "medium", "xhigh"],
        "reasoning_aliases": {"high": "xhigh"},
    },
    "deepseek-v4-*": {
        "omit_parameters": ["temperature", "top_p", "top_k", "presence_penalty", "frequency_penalty"],
        "extra": {"thinking": {"type": "enabled"}},
        "reasoning_tiers": ["high", "max"],
        "reasoning_aliases": {"xhigh": "max"},
    },
    "glm-5.3-flash*": {
        "parameters": {"temperature": 1.0, "top_p": 0.95},
        "omit_parameters": ["frequency_penalty"],
        "max_tokens": 32768,
        # GLM-5.3 exposes only low/high/max. "low" leads because that is where
        # an unknown level previously landed; "medium" is remapped there too.
        "reasoning_tiers": ["low", "high", "max"],
        "reasoning_aliases": {"medium": "low"},
    },
    "minimax-m2.7": {
        "parameters": {"temperature": 1.0, "top_p": 0.95, "top_k": 40},
        "omit_parameters": ["frequency_penalty"],
    },
    "deepseek-reasoner": {
        "omit_parameters": ["temperature", "top_p", "top_k", "presence_penalty", "frequency_penalty"],
        "extra": {"thinking": {"type": "enabled"}},
    },
}

SLEEP_CHART_MODES = ("total", "segments", "monthly", "rolling")
DEFAULT_SLEEP_CHART_MODE = "segments"
CHINESE_FONT_FAMILIES = ("microsoft-yahei", "noto-sans-sc", "microsoft-jhenghei", "pingfang-sc")
DEFAULT_CHINESE_FONT_FAMILY = "microsoft-yahei"
MIN_FONT_SIZE_PERCENT = 85
MAX_FONT_SIZE_PERCENT = 150
DEFAULT_FONT_SIZE_PERCENT = 100

DEFAULT_SETTINGS = {
    "version": SETTINGS_VERSION,
    "onboarding_completed": False,
    "launch_at_login": False,
    "display_language": "system",
    "theme": "dark",
    "theme_mode": "dark",
    "action_plan_auto_generate": True,
    "action_plan_check_interval_minutes": 60,
    "sleep_chart_mode": DEFAULT_SLEEP_CHART_MODE,
    "chinese_font_family": DEFAULT_CHINESE_FONT_FAMILY,
    "font_size_percent": DEFAULT_FONT_SIZE_PERCENT,
    "reduce_transparency": False,
    "clothing_workbook_path": "",
    "body_analysis_enabled": False,
    "body_analysis_leg_dir": "",
    "body_analysis_scalp_dir": "",
    "body_analysis_model_dir": "",
    "face_analysis_method": "onnx",
    "face_analysis_python": "",
    "face_analysis_sam3_python": "",
    "face_analysis_onnx_model": "",
    "face_analysis_sam3_model_dir": "",
    "voice_provider_mode": PROVIDER_MODE_INHERIT_AI,
    "voice_base_url": "",
    "voice_api_key": "",
    "voice_model": DEFAULT_VOICE_MODEL,
    "voice_models": [DEFAULT_VOICE_MODEL],
    "voice_last_refreshed_at": None,
    "image_provider_mode": PROVIDER_MODE_INHERIT_AI,
    "image_base_url": "",
    "image_api_key": "",
    "image_model": "",
    "image_models": [],
    "image_last_refreshed_at": None,
}

DEFAULT_PROVIDER_CONFIG = {
    "version": PROVIDERS_VERSION,
    "selected_provider": None,
    "sampling_defaults": deepcopy(DEFAULT_SAMPLING_DEFAULTS),
    "model_profiles": deepcopy(DEFAULT_MODEL_PROFILES),
    "providers": {},
}

DEFAULT_MIGRATION_STATE = {
    "version": MIGRATION_STATE_VERSION,
    "completed": False,
    "source_path": None,
    "imported_at": None,
}


def get_settings_file(config_dir: str | Path | None = None) -> Path:
    resolved_config_dir = Path(config_dir) if config_dir else Path(Config.get_config_dir())
    resolved_config_dir.mkdir(parents=True, exist_ok=True)
    return resolved_config_dir / SETTINGS_FILE_NAME


def get_providers_file(config_dir: str | Path | None = None) -> Path:
    resolved_config_dir = Path(config_dir) if config_dir else Path(Config.get_config_dir())
    resolved_config_dir.mkdir(parents=True, exist_ok=True)
    return resolved_config_dir / PROVIDERS_FILE_NAME


def get_migration_state_file(migration_dir: str | Path | None = None) -> Path:
    resolved_migration_dir = Path(migration_dir) if migration_dir else Path(Config.get_migration_dir())
    resolved_migration_dir.mkdir(parents=True, exist_ok=True)
    return resolved_migration_dir / MIGRATION_STATE_FILE_NAME


def build_default_settings() -> dict:
    return deepcopy(DEFAULT_SETTINGS)


def build_default_provider_config() -> dict:
    return deepcopy(DEFAULT_PROVIDER_CONFIG)


def build_default_migration_state() -> dict:
    return deepcopy(DEFAULT_MIGRATION_STATE)


class ConfigurationReadError(RuntimeError):
    """Existing unreadable configuration is preserved for recovery."""


def _read_json_payload(target_file: str | Path) -> dict | None:
    resolved_file = Path(target_file)
    try:
        raw = resolved_file.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    except (OSError, UnicodeError) as exc:
        raise ConfigurationReadError("Configuration cannot be read; the original file was preserved.") from exc
    try:
        payload = json.loads(raw)
    except (ValueError, TypeError) as exc:
        raise ConfigurationReadError("Configuration is invalid JSON; the original file was preserved.") from exc
    if not isinstance(payload, dict):
        raise ConfigurationReadError("Configuration must be a JSON object; the original file was preserved.")
    return payload


def _atomic_write_bytes(target_file: str | Path, content: bytes) -> None:
    resolved_file = Path(target_file)
    resolved_file.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=f".{resolved_file.name}.", dir=resolved_file.parent)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, resolved_file)
    finally:
        Path(temporary).unlink(missing_ok=True)


def _write_json_payload(target_file: str | Path, payload: dict) -> dict:
    _atomic_write_bytes(target_file, json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8"))
    return payload


def _coerce_bool(payload: dict | None, key: str, default: bool) -> bool:
    value = payload.get(key) if isinstance(payload, dict) else default
    return value if isinstance(value, bool) else default


def _coerce_optional_str(payload: dict | None, key: str) -> str | None:
    value = payload.get(key) if isinstance(payload, dict) else None
    if not isinstance(value, str):
        return None

    normalized = value.strip()
    return normalized or None


def _coerce_optional_str_value(value) -> str | None:
    if not isinstance(value, str):
        return None

    normalized = value.strip()
    return normalized or None


def _coerce_optional_positive_int(payload: dict | None, key: str) -> int | None:
    value = payload.get(key) if isinstance(payload, dict) else None
    try:
        normalized = int(value)
    except (TypeError, ValueError):
        return None
    return normalized if normalized > 0 else None


def _contains_removed_provider(value) -> bool:
    return REMOVED_PROVIDER_KEYWORD in str(value or "").lower()


def _coerce_dict(payload: dict | None, key: str) -> dict:
    value = payload.get(key) if isinstance(payload, dict) else None
    return deepcopy(value) if isinstance(value, dict) else {}


def _sanitize_reasoning_aliases(value) -> dict:
    """Normalize a per-model map of requested level -> offered level.

    This is how a profile declares an intentional remap, for example "the app's
    high level means xhigh for this model", without touching code.
    """
    if not isinstance(value, dict):
        return {}
    aliases: dict[str, str] = {}
    for key, item in value.items():
        if not isinstance(key, str) or not isinstance(item, str):
            continue
        normalized_key = key.strip().lower()
        normalized_item = item.strip().lower()
        if normalized_key and normalized_item:
            aliases[normalized_key] = normalized_item
        if len(aliases) >= 24:
            break
    return aliases


def _sanitize_reasoning_tiers(value) -> list[str]:
    """Normalize a per-model list of allowed reasoning effort levels.

    The order matters: it is the clamping order used when a requested level is
    not offered by the model, so an intentionally omitted level degrades to a
    neighbouring one instead of silently passing through.
    """
    if not isinstance(value, list):
        return []
    tiers: list[str] = []
    for item in value:
        if not isinstance(item, str):
            continue
        normalized = item.strip().lower()
        if normalized and normalized not in tiers:
            tiers.append(normalized)
        if len(tiers) >= 12:
            break
    return tiers


def _sanitize_model_parameters(payload: dict | None) -> tuple[dict, dict]:
    raw_defaults = _coerce_dict(payload, "sampling_defaults")
    sampling_defaults = deepcopy(DEFAULT_SAMPLING_DEFAULTS)
    for key in ("temperature", "top_p", "top_k", "presence_penalty", "repetition_penalty"):
        value = raw_defaults.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            sampling_defaults[key] = value

    raw_profiles = _coerce_dict(payload, "model_profiles")
    model_profiles = deepcopy(DEFAULT_MODEL_PROFILES)
    for pattern, profile in raw_profiles.items():
        if not isinstance(pattern, str) or not isinstance(profile, dict):
            continue
        sanitized_profile = {}
        parameters = profile.get("parameters")
        if isinstance(parameters, dict):
            sanitized_profile["parameters"] = {
                key: value
                for key, value in parameters.items()
                if isinstance(key, str)
                and isinstance(value, (int, float, bool, str))
            }
        omit_parameters = profile.get("omit_parameters")
        if isinstance(omit_parameters, list):
            sanitized_profile["omit_parameters"] = [
                item for item in omit_parameters if isinstance(item, str)
            ]
        extra = profile.get("extra")
        if isinstance(extra, dict):
            sanitized_profile["extra"] = deepcopy(extra)
        max_tokens = profile.get("max_tokens")
        if isinstance(max_tokens, int) and not isinstance(max_tokens, bool):
            sanitized_profile["max_tokens"] = max(1, max_tokens)
        reasoning_tiers = _sanitize_reasoning_tiers(profile.get("reasoning_tiers"))
        if reasoning_tiers:
            sanitized_profile["reasoning_tiers"] = reasoning_tiers
        reasoning_aliases = _sanitize_reasoning_aliases(profile.get("reasoning_aliases"))
        if reasoning_aliases:
            sanitized_profile["reasoning_aliases"] = reasoning_aliases
        if sanitized_profile:
            normalized_pattern = pattern.strip().lower()
            merged_profile = deepcopy(model_profiles.get(normalized_pattern, {}))
            for key, value in sanitized_profile.items():
                if key == "parameters" and isinstance(merged_profile.get(key), dict):
                    merged_parameters = dict(merged_profile[key])
                    merged_parameters.update(value)
                    merged_profile[key] = merged_parameters
                else:
                    merged_profile[key] = value
            model_profiles[normalized_pattern] = merged_profile

    return sampling_defaults, model_profiles


def _coerce_provider_type(payload: dict | None, key: str = "type") -> str:
    value = payload.get(key) if isinstance(payload, dict) else None
    if value == PROVIDER_TYPE_OPENAI_COMPATIBLE:
        return value
    return PROVIDER_TYPE_OPENAI_COMPATIBLE


def _coerce_provider_models(payload: dict | None, model: str | None) -> list[str]:
    raw_models = payload.get("models") if isinstance(payload, dict) else None
    models = []
    seen = set()

    if isinstance(model, str) and model.strip() and not _contains_removed_provider(model):
        normalized_model = model.strip()
        models.append(normalized_model)
        seen.add(normalized_model)

    if isinstance(raw_models, (list, tuple)):
        for item in raw_models:
            normalized_item = _coerce_optional_str_value(item)
            if not normalized_item or normalized_item in seen or _contains_removed_provider(normalized_item):
                continue
            models.append(normalized_item)
            seen.add(normalized_item)

    return models


def _coerce_model_list(payload: dict | None, key: str, model: str | None = None) -> list[str]:
    return _coerce_provider_models({**(payload or {}), "models": (payload or {}).get(key)}, model)


def _coerce_special_provider_mode(payload: dict | None, *, prefix: str) -> str:
    value = payload.get(f"{prefix}_provider_mode") if isinstance(payload, dict) else None
    if value == PROVIDER_MODE_CUSTOM:
        return PROVIDER_MODE_CUSTOM
    if value == PROVIDER_MODE_INHERIT_AI:
        return PROVIDER_MODE_INHERIT_AI

    # Legacy settings that already had their own provider fields should keep working.
    if _coerce_optional_str(payload, f"{prefix}_base_url") or _coerce_optional_str(payload, f"{prefix}_api_key"):
        return PROVIDER_MODE_CUSTOM
    return PROVIDER_MODE_INHERIT_AI


def _default_base_url_for_provider(route: str | None) -> str | None:
    normalized_route = str(route or "").strip().lower()
    if normalized_route in LOCAL_PROXY_PROVIDER_ROUTES:
        return DEFAULT_LOCAL_PROXY_BASE_URL
    return None


def _coerce_display_language(payload: dict | None, key: str = "display_language") -> str:
    value = payload.get(key) if isinstance(payload, dict) else None
    if value in {"system", "zh-CN", "en-US"}:
        return value
    return "system"


def _coerce_theme(payload: dict | None, key: str = "theme") -> str:
    value = payload.get(key) if isinstance(payload, dict) else None
    if value in {"dark", "light"}:
        return value
    return "dark"


def _coerce_theme_mode(payload: dict | None, key: str = "theme_mode") -> str:
    value = payload.get(key) if isinstance(payload, dict) else None
    if value in {"auto", "dark", "light"}:
        return value

    return _coerce_theme(payload)


def _coerce_model_capabilities(payload):
    raw = payload.get("model_capabilities") if isinstance(payload, dict) else None
    if not isinstance(raw, dict):
        return None
    return {
        model.strip(): None if parameters is None else sorted({item.strip() for item in parameters if item.strip()})
        for model, parameters in raw.items()
        if isinstance(model, str) and model.strip() and (
            parameters is None or isinstance(parameters, list) and all(isinstance(item, str) for item in parameters)
        )
    }


def _coerce_model_token_limits(payload):
    raw = payload.get("model_token_limits") if isinstance(payload, dict) else None
    if not isinstance(raw, dict):
        return None
    result = {}
    for model, limits in raw.items():
        if not isinstance(model, str) or not model.strip() or not isinstance(limits, dict):
            continue
        valid = {
            key: value for key in ("max_input_tokens", "context_window_tokens", "max_output_tokens")
            if type(value := limits.get(key)) is int and value > 0
        }
        if valid:
            result[model.strip()] = valid
    return result


def _sanitize_provider_entry(route: str, entry: dict | None) -> dict:
    raw_model = _coerce_optional_str(entry, "model") or ""
    model = "" if _contains_removed_provider(raw_model) else raw_model
    models = _coerce_provider_models(entry, model)
    if not model and models:
        model = models[0]
    base_url = _coerce_optional_str(entry, "base_url") or _default_base_url_for_provider(route) or ""

    sanitized = {
        "route": route,
        "name": _coerce_optional_str(entry, "name") or route,
        "type": _coerce_provider_type(entry),
        "enabled": _coerce_bool(entry, "enabled", True),
        "api_key": _coerce_optional_str(entry, "api_key") or "",
        "base_url": base_url,
        "model": model,
        "models": _coerce_provider_models(entry, model),
        "last_refreshed_at": _coerce_optional_str(entry, "last_refreshed_at"),
    }
    for key in ("context_window_tokens", "max_output_tokens"):
        value = _coerce_optional_positive_int(entry, key)
        if value is not None:
            sanitized[key] = value
    capabilities = _coerce_model_capabilities(entry)
    if capabilities is not None:
        sanitized["model_capabilities"] = capabilities
    limits = _coerce_model_token_limits(entry)
    if limits is not None:
        sanitized["model_token_limits"] = limits
    return sanitized


def _valid_font_size_percent(value) -> bool:
    return type(value) is int and MIN_FONT_SIZE_PERCENT <= value <= MAX_FONT_SIZE_PERCENT


def _sanitize_settings(payload: dict | None) -> dict:
    font_size = (payload or {}).get("font_size_percent")
    interval = (payload or {}).get("action_plan_check_interval_minutes", 60)
    if (
        not isinstance(interval, int)
        or isinstance(interval, bool)
        or interval < 0
        or interval > MAX_ACTION_PLAN_CHECK_INTERVAL_MINUTES
    ):
        interval = 60
    return {
        "version": SETTINGS_VERSION,
        "onboarding_completed": _coerce_bool(payload, "onboarding_completed", False),
        "launch_at_login": _coerce_bool(payload, "launch_at_login", False),
        "display_language": _coerce_display_language(payload),
        "theme": _coerce_theme(payload),
        "theme_mode": _coerce_theme_mode(payload),
        "action_plan_auto_generate": _coerce_bool(payload, "action_plan_auto_generate", True),
        "action_plan_check_interval_minutes": interval,
        "font_size_percent": font_size if _valid_font_size_percent(font_size) else DEFAULT_FONT_SIZE_PERCENT,
        "reduce_transparency": _coerce_bool(payload, "reduce_transparency", False),
        "chinese_font_family": ((payload or {}).get("chinese_font_family")
                                if (payload or {}).get("chinese_font_family") in CHINESE_FONT_FAMILIES
                                else DEFAULT_CHINESE_FONT_FAMILY),
        "sleep_chart_mode": ((payload or {}).get("sleep_chart_mode")
                             if (payload or {}).get("sleep_chart_mode") in SLEEP_CHART_MODES
                             else DEFAULT_SLEEP_CHART_MODE),
        "body_analysis_enabled": _coerce_bool(payload, "body_analysis_enabled", False),
        "clothing_workbook_path": _coerce_optional_str(payload, "clothing_workbook_path") or "",
        "body_analysis_leg_dir": _coerce_optional_str(payload, "body_analysis_leg_dir") or "",
        "body_analysis_scalp_dir": _coerce_optional_str(payload, "body_analysis_scalp_dir") or "",
        "body_analysis_model_dir": _coerce_optional_str(payload, "body_analysis_model_dir") or "",
        "face_analysis_method": ((payload or {}).get("face_analysis_method")
                                 if (payload or {}).get("face_analysis_method") in ("onnx", "sam3") else "onnx"),
        "face_analysis_python": _coerce_optional_str(payload, "face_analysis_python") or "",
        "face_analysis_sam3_python": _coerce_optional_str(payload, "face_analysis_sam3_python") or "",
        "face_analysis_onnx_model": _coerce_optional_str(payload, "face_analysis_onnx_model") or "",
        "face_analysis_sam3_model_dir": _coerce_optional_str(payload, "face_analysis_sam3_model_dir") or "",
        "voice_provider_mode": _coerce_special_provider_mode(payload, prefix="voice"),
        "voice_base_url": _coerce_optional_str(payload, "voice_base_url") or "",
        "voice_api_key": _coerce_optional_str(payload, "voice_api_key") or "",
        "voice_model": _coerce_optional_str(payload, "voice_model") or DEFAULT_VOICE_MODEL,
        "voice_models": _coerce_model_list(payload, "voice_models", _coerce_optional_str(payload, "voice_model") or DEFAULT_VOICE_MODEL),
        "voice_last_refreshed_at": _coerce_optional_str(payload, "voice_last_refreshed_at"),
        "image_provider_mode": _coerce_special_provider_mode(payload, prefix="image"),
        "image_base_url": _coerce_optional_str(payload, "image_base_url") or "",
        "image_api_key": _coerce_optional_str(payload, "image_api_key") or "",
        "image_model": _coerce_optional_str(payload, "image_model") or "",
        "image_models": _coerce_model_list(payload, "image_models", _coerce_optional_str(payload, "image_model")),
        "image_last_refreshed_at": _coerce_optional_str(payload, "image_last_refreshed_at"),
    }


BODY_ANALYSIS_DIRECTORY_FIELDS = (
    "body_analysis_leg_dir",
    "body_analysis_scalp_dir",
    "body_analysis_model_dir",
)

FACE_ANALYSIS_PATH_FIELDS = (
    "face_analysis_python",
    "face_analysis_sam3_python",
    "face_analysis_onnx_model",
    "face_analysis_sam3_model_dir",
)


def validate_face_analysis_settings(settings: dict, *, fields=None) -> dict[str, str]:
    """Validate local model references without launching or installing anything."""
    selected = set(settings) if fields is None else set(fields)
    normalized = {}
    if "face_analysis_method" in selected:
        method = settings.get("face_analysis_method")
        if method not in ("onnx", "sam3"):
            raise ValueError("face_analysis_method must be onnx or sam3")
        normalized["face_analysis_method"] = method
    for key in selected.intersection(FACE_ANALYSIS_PATH_FIELDS):
        raw = settings.get(key)
        if not isinstance(raw, str):
            raise ValueError(f"{key} must be a string")
        value = raw.strip()
        if not value:
            normalized[key] = ""
            continue
        path = Path(value).expanduser()
        if not path.is_absolute():
            raise ValueError(f"{key} must be an absolute local path")
        path = path.resolve(strict=True)
        directory = key == "face_analysis_sam3_model_dir"
        if not (path.is_dir() if directory else path.is_file()):
            raise ValueError(f"{key} has an invalid path type")
        normalized[key] = str(path)
    return normalized


def get_body_analysis_report_root() -> Path:
    """Keep generated reports outside the repository even in development mode."""
    report_root = (Path(Config.get_history_dir()) / "body_analysis").expanduser().resolve()
    repository = Path(Config.get_project_root()).expanduser().resolve()
    if report_root == repository or repository in report_root.parents or report_root in repository.parents:
        raise ValueError("Body analysis reports must remain outside the repository")
    return report_root


def validate_body_analysis_paths(settings: dict, *, fields=None) -> dict[str, str]:
    """Resolve configured input directories; call again immediately before scanning.

    Never let a source directory overlap the repository or the generated report
    root. The returned paths are normalized, but no directories are created.
    """
    selected = BODY_ANALYSIS_DIRECTORY_FIELDS if fields is None else fields
    repository = Path(Config.get_project_root()).expanduser().resolve()
    output = get_body_analysis_report_root()
    normalized = {}
    for key in selected:
        raw = settings.get(key, "")
        if not isinstance(raw, str):
            raise ValueError(f"{key} must be a directory path")
        value = raw.strip()
        if not value:
            normalized[key] = ""
            continue
        path = Path(value).expanduser().resolve()
        if not path.is_dir():
            raise ValueError(f"{key} must be an existing directory")
        if path == repository or path in repository.parents or repository in path.parents:
            raise ValueError(f"{key} cannot overlap the repository")
        if path == output or path in output.parents or output in path.parents:
            raise ValueError(f"{key} cannot overlap generated output")
        normalized[key] = str(path)
    return normalized


def _sanitize_provider_config(payload: dict | None) -> dict:
    sampling_defaults, model_profiles = _sanitize_model_parameters(payload)
    providers = {}
    raw_providers = _coerce_dict(payload, "providers")
    for key, entry in raw_providers.items():
        normalized_key = str(key).strip() if isinstance(key, str) else ""
        provider_name = _coerce_optional_str(entry, "name")
        if not normalized_key or _contains_removed_provider(normalized_key) or _contains_removed_provider(provider_name):
            continue
        sanitized_entry = _sanitize_provider_entry(
            normalized_key,
            entry if isinstance(entry, dict) else None,
        )
        had_model_configuration = bool(
            _coerce_optional_str(entry, "model")
            or (isinstance(entry, dict) and isinstance(entry.get("models"), (list, tuple)) and entry.get("models"))
        )
        if had_model_configuration and not sanitized_entry["models"]:
            continue
        providers[normalized_key] = sanitized_entry

    selected_provider = _coerce_optional_str(payload, "selected_provider")
    if selected_provider not in providers:
        selected_provider = next(iter(providers), None)

    return {
        "version": PROVIDERS_VERSION,
        "selected_provider": selected_provider,
        "sampling_defaults": sampling_defaults,
        "model_profiles": model_profiles,
        "providers": providers,
    }


def _build_complete_provider(route: str | None, provider: dict | None) -> dict | None:
    if not route or not isinstance(provider, dict):
        return None
    if provider.get("enabled") is False:
        return None

    api_key = _coerce_optional_str(provider, "api_key")
    base_url = _coerce_optional_str(provider, "base_url") or _default_base_url_for_provider(route)
    model = _coerce_optional_str(provider, "model")
    if not api_key or not base_url:
        return None

    models = _coerce_provider_models(provider, model)
    if not model and models:
        model = models[0]
    complete_provider = {
        "route": route,
        "name": _coerce_optional_str(provider, "name") or route,
        "type": _coerce_provider_type(provider),
        "enabled": True,
        "api_key": api_key,
        "base_url": base_url,
        "model": model or "",
        "models": models,
        "last_refreshed_at": _coerce_optional_str(provider, "last_refreshed_at"),
    }
    # Carried onto the chain entry so the prompt budget can use the real window
    # instead of falling back to the global ceiling.
    for key in ("context_window_tokens", "max_output_tokens"):
        value = _coerce_optional_positive_int(provider, key)
        if value is not None:
            complete_provider[key] = value
    capabilities = _coerce_model_capabilities(provider)
    if capabilities is not None:
        complete_provider["model_capabilities"] = capabilities
    limits = _coerce_model_token_limits(provider)
    if limits is not None:
        complete_provider["model_token_limits"] = limits
    return complete_provider


def _sanitize_migration_state(payload: dict | None) -> dict:
    return {
        "version": MIGRATION_STATE_VERSION,
        "completed": _coerce_bool(payload, "completed", False),
        "source_path": _coerce_optional_str(payload, "source_path"),
        "imported_at": _coerce_optional_str(payload, "imported_at"),
    }


def _load_sanitized_payload(target_file: str | Path, sanitizer) -> dict:
    payload = _read_json_payload(target_file)
    sanitized = sanitizer(payload)
    if payload != sanitized:
        return _write_json_payload(target_file, sanitized)
    return sanitized


def load_settings(settings_file: str | Path | None = None) -> dict:
    with USER_CONFIG_LOCK:
        resolved_settings_file = Path(settings_file) if settings_file else get_settings_file()
        return _load_sanitized_payload(resolved_settings_file, _sanitize_settings)


def save_settings(payload: dict | None, settings_file: str | Path | None = None) -> dict:
    with USER_CONFIG_LOCK:
        if isinstance(payload, dict) and "font_size_percent" in payload and not _valid_font_size_percent(payload["font_size_percent"]):
            raise ValueError(f"font_size_percent must be an integer from {MIN_FONT_SIZE_PERCENT} to {MAX_FONT_SIZE_PERCENT}")
        if isinstance(payload, dict) and "reduce_transparency" in payload and not isinstance(payload["reduce_transparency"], bool):
            raise ValueError("reduce_transparency must be a boolean")
        if isinstance(payload, dict) and "chinese_font_family" in payload and payload["chinese_font_family"] not in CHINESE_FONT_FAMILIES:
            raise ValueError("chinese_font_family must name a supported Chinese font")
        if isinstance(payload, dict) and "sleep_chart_mode" in payload and payload["sleep_chart_mode"] not in SLEEP_CHART_MODES:
            raise ValueError("sleep_chart_mode must be total, segments, monthly, or rolling")
        resolved_settings_file = Path(settings_file) if settings_file else get_settings_file()
        return _write_json_payload(resolved_settings_file, _sanitize_settings(payload))


def load_provider_config(providers_file: str | Path | None = None) -> dict:
    with USER_CONFIG_LOCK:
        resolved_providers_file = Path(providers_file) if providers_file else get_providers_file()
        return _load_sanitized_payload(resolved_providers_file, _sanitize_provider_config)


def save_provider_config(payload: dict | None, providers_file: str | Path | None = None) -> dict:
    with USER_CONFIG_LOCK:
        resolved_providers_file = Path(providers_file) if providers_file else get_providers_file()
        return _write_json_payload(resolved_providers_file, _sanitize_provider_config(payload))


def get_model_parameter_config(providers_file: str | Path | None = None) -> dict:
    """Read model parameters without rewriting the provider file."""
    with USER_CONFIG_LOCK:
        resolved_providers_file = Path(providers_file) if providers_file else get_providers_file()
        sanitized = _sanitize_provider_config(_read_json_payload(resolved_providers_file))
        return {
            "sampling_defaults": sanitized["sampling_defaults"],
            "model_profiles": sanitized["model_profiles"],
        }


def _ordered_provider_routes(provider_config: dict, providers: dict) -> list[str]:
    route = _coerce_optional_str(provider_config, "selected_provider")
    candidate_routes = []
    if route:
        candidate_routes.append(route)
    candidate_routes.extend(candidate for candidate in providers if candidate not in candidate_routes)
    return candidate_routes


def get_provider_chain_config(providers_file: str | Path | None = None) -> list[dict]:
    provider_config = load_provider_config(providers_file=providers_file)
    providers = provider_config.get("providers")
    if not isinstance(providers, dict):
        return []

    chain = []
    for candidate_route in _ordered_provider_routes(provider_config, providers):
        active_provider = _build_complete_provider(candidate_route, providers.get(candidate_route))
        if active_provider:
            chain.append(active_provider)

    return chain


def get_active_provider_config(providers_file: str | Path | None = None) -> dict | None:
    chain = get_provider_chain_config(providers_file=providers_file)
    if chain:
        return chain[0]

    return None


def _build_special_provider_config_unlocked(
    *,
    kind: str,
    settings_file: str | Path | None = None,
    providers_file: str | Path | None = None,
) -> dict:
    settings = load_settings(settings_file=settings_file)
    mode = _coerce_special_provider_mode(settings, prefix=kind)
    model_default = DEFAULT_VOICE_MODEL if kind == "voice" else ""
    model = _coerce_optional_str(settings, f"{kind}_model") or model_default

    route = kind
    name = "Voice Provider" if kind == "voice" else "Image Provider"
    base_url = ""
    api_key = ""

    if mode == PROVIDER_MODE_INHERIT_AI:
        provider = get_active_provider_config(providers_file=providers_file)
        if provider:
            route = provider["route"]
            name = provider.get("name") or route
            base_url = provider.get("base_url") or ""
            api_key = provider.get("api_key") or ""
    else:
        base_url = _coerce_optional_str(settings, f"{kind}_base_url") or ""
        api_key = _coerce_optional_str(settings, f"{kind}_api_key") or ""

    missing = []
    if not base_url:
        missing.append(f"{kind}_base_url")
    if not api_key:
        missing.append(f"{kind}_api_key")
    if not model:
        missing.append(f"{kind}_model")

    return {
        "mode": mode,
        "route": route,
        "name": name,
        "base_url": base_url,
        "api_key": api_key,
        "model": model,
        "complete": not missing,
        "missing": missing,
    }


def _build_special_provider_config(
    *,
    kind: str,
    settings_file: str | Path | None = None,
    providers_file: str | Path | None = None,
) -> dict:
    with USER_CONFIG_LOCK:
        return _build_special_provider_config_unlocked(
            kind=kind,
            settings_file=settings_file,
            providers_file=providers_file,
        )


def get_voice_provider_config(
    settings_file: str | Path | None = None,
    providers_file: str | Path | None = None,
) -> dict:
    return _build_special_provider_config(
        kind="voice",
        settings_file=settings_file,
        providers_file=providers_file,
    )


def get_image_provider_config(
    settings_file: str | Path | None = None,
    providers_file: str | Path | None = None,
) -> dict:
    return _build_special_provider_config(
        kind="image",
        settings_file=settings_file,
        providers_file=providers_file,
    )


def load_migration_state(migration_state_file: str | Path | None = None) -> dict:
    with USER_CONFIG_LOCK:
        resolved_migration_state_file = (
            Path(migration_state_file) if migration_state_file else get_migration_state_file()
        )
        return _load_sanitized_payload(resolved_migration_state_file, _sanitize_migration_state)


def save_migration_state(payload: dict | None, migration_state_file: str | Path | None = None) -> dict:
    with USER_CONFIG_LOCK:
        resolved_migration_state_file = (
            Path(migration_state_file) if migration_state_file else get_migration_state_file()
        )
        return _write_json_payload(resolved_migration_state_file, _sanitize_migration_state(payload))
