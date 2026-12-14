import importlib
import importlib.util
import json
from pathlib import Path
from unittest.mock import patch

import pytest

from src.core.config import Config


def _load_user_config_module():
    spec = importlib.util.find_spec("src.core.user_config")
    assert spec is not None, "src.core.user_config module should exist for persisted user config models"
    return importlib.import_module("src.core.user_config")


def test_load_settings_creates_default_settings_file(tmp_path):
    user_config = _load_user_config_module()
    config_dir = tmp_path / "config"

    with patch.object(Config, "get_config_dir", return_value=config_dir):
        payload = user_config.load_settings()

    expected = {
        "version": 2,
        "onboarding_completed": False,
        "launch_at_login": False,
        "display_language": "system",
        "theme": "dark",
        "theme_mode": "dark",
        "action_plan_auto_generate": True,
        "action_plan_check_interval_minutes": 60,
        "sleep_chart_mode": "segments",
        "chinese_font_family": "microsoft-yahei",
        "font_size_percent": 100,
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
        "voice_provider_mode": "inherit_ai",
        "voice_base_url": "",
        "voice_api_key": "",
        "voice_model": "FunAudioLLM/SenseVoiceSmall",
        "voice_models": ["FunAudioLLM/SenseVoiceSmall"],
        "voice_last_refreshed_at": None,
        "image_provider_mode": "inherit_ai",
        "image_base_url": "",
        "image_api_key": "",
        "image_model": "",
        "image_models": [],
        "image_last_refreshed_at": None,
    }
    assert payload == expected
    assert json.loads((config_dir / "settings.json").read_text(encoding="utf-8")) == expected


def test_load_provider_config_heals_invalid_fields(tmp_path):
    user_config = _load_user_config_module()
    config_dir = tmp_path / "config"
    config_dir.mkdir(parents=True)
    providers_file = config_dir / "providers.json"
    providers_file.write_text(
        json.dumps(
            {
                "version": "bad",
                "selected_provider": 123,
                "providers": [],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    payload = user_config.load_provider_config(providers_file=providers_file)

    expected = {
        "version": 2,
        "selected_provider": None,
        "sampling_defaults": user_config.DEFAULT_SAMPLING_DEFAULTS,
        "model_profiles": user_config.DEFAULT_MODEL_PROFILES,
        "providers": {},
    }
    assert payload == expected
    assert json.loads(providers_file.read_text(encoding="utf-8")) == expected


@pytest.mark.parametrize("value", [0, 1, 60, 120, 35_791])
def test_action_plan_check_interval_persists_and_reloads(tmp_path, value):
    user_config = _load_user_config_module()
    settings_file = tmp_path / "settings.json"
    user_config.save_settings({"action_plan_check_interval_minutes": value}, settings_file)
    assert user_config.load_settings(settings_file)["action_plan_check_interval_minutes"] == value


@pytest.mark.parametrize("value", [-1, 1.5, True, "60", None, 35_792])
def test_invalid_action_plan_check_interval_uses_default(tmp_path, value):
    user_config = _load_user_config_module()
    result = user_config.save_settings({"action_plan_check_interval_minutes": value}, tmp_path / "settings.json")
    assert result["action_plan_check_interval_minutes"] == 60


def test_body_analysis_settings_round_trip_and_sanitize_types(tmp_path):
    user_config = _load_user_config_module()
    settings_file = tmp_path / "settings.json"
    leg = tmp_path / "leg"
    scalp = tmp_path / "scalp"
    model = tmp_path / "model"
    for directory in (leg, scalp, model):
        directory.mkdir()

    saved = user_config.save_settings({
        "body_analysis_enabled": True,
        "body_analysis_leg_dir": f"  {leg}  ",
        "body_analysis_scalp_dir": str(scalp),
        "body_analysis_model_dir": str(model),
    }, settings_file)
    assert saved["body_analysis_enabled"] is True
    assert saved["body_analysis_leg_dir"] == str(leg)
    assert user_config.load_settings(settings_file)["body_analysis_model_dir"] == str(model)
    assert json.loads(settings_file.read_text(encoding="utf-8"))["body_analysis_scalp_dir"] == str(scalp)

    sanitized = user_config.save_settings({
        "body_analysis_enabled": "true",
        "body_analysis_leg_dir": 123,
        "body_analysis_scalp_dir": "  ",
    }, settings_file)
    assert sanitized["body_analysis_enabled"] is False
    assert sanitized["body_analysis_leg_dir"] == ""
    assert sanitized["body_analysis_scalp_dir"] == ""


def test_body_analysis_report_root_uses_user_history_not_repository(tmp_path):
    user_config = _load_user_config_module()
    repository = tmp_path / "repository"
    repository.mkdir()
    history = tmp_path / "private_history"
    history.mkdir()
    with patch.object(Config, "get_project_root", return_value=repository), \
         patch.object(Config, "get_data_dir", return_value=repository), \
         patch.object(Config, "get_history_dir", return_value=history):
        assert user_config.get_body_analysis_report_root() == history / "body_analysis"


@pytest.mark.parametrize("history_location", ["repository", "repository_child"])
def test_body_analysis_report_root_rejects_repository_overlap(tmp_path, history_location):
    user_config = _load_user_config_module()
    repository = tmp_path / "repository"
    repository.mkdir()
    history = repository if history_location == "repository" else repository / "private_history"
    with patch.object(Config, "get_project_root", return_value=repository), \
         patch.object(Config, "get_history_dir", return_value=history):
        with pytest.raises(ValueError, match="outside the repository"):
            user_config.get_body_analysis_report_root()


def test_complete_provider_keeps_the_configured_token_limits(tmp_path):
    """provider 链必须带上窗口上限，否则预算只能退回全局兜底值。"""
    user_config = _load_user_config_module()
    providers_file = tmp_path / "providers.json"
    user_config.save_provider_config(
        {
            "selected_provider": "main",
            "providers": {
                "main": {
                    "route": "main",
                    "name": "main",
                    "type": "openai-compatible",
                    "enabled": True,
                    "api_key": "key",
                    "base_url": "https://example.invalid/v1",
                    "model": "model-a",
                    "models": ["model-a"],
                    "context_window_tokens": 131072,
                    "max_output_tokens": 32768,
                }
            },
        },
        providers_file,
    )

    chain = user_config.get_provider_chain_config(providers_file)

    assert len(chain) == 1
    assert chain[0]["context_window_tokens"] == 131072
    assert chain[0]["max_output_tokens"] == 32768


def test_complete_provider_omits_absent_token_limits(tmp_path):
    user_config = _load_user_config_module()
    providers_file = tmp_path / "providers.json"
    user_config.save_provider_config(
        {
            "selected_provider": "main",
            "providers": {
                "main": {
                    "route": "main",
                    "name": "main",
                    "type": "openai-compatible",
                    "enabled": True,
                    "api_key": "key",
                    "base_url": "https://example.invalid/v1",
                    "model": "model-a",
                    "models": ["model-a"],
                }
            },
        },
        providers_file,
    )

    chain = user_config.get_provider_chain_config(providers_file)

    assert "context_window_tokens" not in chain[0]
    assert "max_output_tokens" not in chain[0]


def test_load_provider_config_persists_json_model_parameter_defaults_and_profiles(tmp_path):
    user_config = _load_user_config_module()
    providers_file = tmp_path / "config" / "providers.json"

    payload = user_config.load_provider_config(providers_file=providers_file)

    assert payload["sampling_defaults"] == {
        "temperature": 1.0,
        "top_p": 0.95,
        "top_k": 20,
    }
    assert payload["model_profiles"]["qwen3.8-*"]["parameters"] == {
        "temperature": 1.0,
        "top_p": 0.95,
        "top_k": 20,
        "presence_penalty": 0.0,
    }
    assert payload["model_profiles"]["deepseek-v4-*"]["omit_parameters"] == [
        "temperature",
        "top_p",
        "top_k",
        "presence_penalty",
        "frequency_penalty",
    ]
    assert payload["model_profiles"]["minimax-m2.7"]["parameters"] == {
        "temperature": 1.0,
        "top_p": 0.95,
        "top_k": 40,
    }
    assert payload["model_profiles"]["deepseek-reasoner"]["omit_parameters"] == [
        "temperature",
        "top_p",
        "top_k",
        "presence_penalty",
        "frequency_penalty",
    ]


def test_load_provider_config_preserves_optional_context_budget_metadata(tmp_path):
    user_config = _load_user_config_module()
    providers_file = tmp_path / "config" / "providers.json"
    providers_file.parent.mkdir(parents=True)
    providers_file.write_text(
        json.dumps(
            {
                "version": 2,
                "selected_provider": "custom",
                "providers": {
                    "custom": {
                        "name": "Custom",
                        "base_url": "https://example.test/v1",
                        "api_key": "key",
                        "model": "custom-model",
                        "context_window_tokens": 128000,
                        "max_output_tokens": 16000,
                    }
                },
            }
        ),
        encoding="utf-8",
    )

    payload = user_config.load_provider_config(providers_file=providers_file)

    provider = payload["providers"]["custom"]
    assert provider["context_window_tokens"] == 128000
    assert provider["max_output_tokens"] == 16000


def test_load_provider_config_normalizes_legacy_provider_to_v2(tmp_path):
    user_config = _load_user_config_module()
    providers_file = tmp_path / "config" / "providers.json"
    providers_file.parent.mkdir(parents=True, exist_ok=True)
    providers_file.write_text(
        json.dumps(
            {
                "version": 1,
                "selected_provider": "custom",
                "providers": {
                    "custom": {
                        "api_key": "sk-legacy",
                        "base_url": "http://127.0.0.1:8317/v1",
                        "model": "gpt-5.5",
                    }
                },
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    payload = user_config.load_provider_config(providers_file=providers_file)

    assert payload == {
        "version": 2,
        "selected_provider": "custom",
        "sampling_defaults": user_config.DEFAULT_SAMPLING_DEFAULTS,
        "model_profiles": user_config.DEFAULT_MODEL_PROFILES,
        "providers": {
            "custom": {
                "route": "custom",
                "name": "custom",
                "type": "openai-compatible",
                "enabled": True,
                "api_key": "sk-legacy",
                "base_url": "http://127.0.0.1:8317/v1",
                "model": "gpt-5.5",
                "models": ["gpt-5.5"],
                "last_refreshed_at": None,
            }
        },
    }


def test_load_provider_config_removes_deprecated_provider_models(tmp_path):
    user_config = _load_user_config_module()
    removed_name = "gemi" + "ni"
    providers_file = tmp_path / "config" / "providers.json"
    providers_file.parent.mkdir(parents=True, exist_ok=True)
    providers_file.write_text(
        json.dumps(
            {
                "version": 2,
                "selected_provider": "secondary",
                "providers": {
                    "secondary": {
                        "name": "Secondary",
                        "api_key": "sk-secondary",
                        "base_url": "http://127.0.0.1:8045/v1",
                        "model": f"{removed_name}-pro",
                        "models": [f"{removed_name}-pro"],
                    },
                    "mixed": {
                        "name": "Mixed",
                        "api_key": "sk-mixed",
                        "base_url": "http://127.0.0.1:8317/v1",
                        "model": f"{removed_name}-flash",
                        "models": [f"{removed_name}-flash", "gpt-5.5"],
                    },
                },
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    payload = user_config.load_provider_config(providers_file=providers_file)

    assert payload["selected_provider"] == "mixed"
    assert list(payload["providers"]) == ["mixed"]
    assert payload["providers"]["mixed"]["model"] == "gpt-5.5"
    assert payload["providers"]["mixed"]["models"] == ["gpt-5.5"]
    assert removed_name not in providers_file.read_text(encoding="utf-8").lower()


def test_load_migration_state_preserves_corrupt_json_in_migration_dir(tmp_path):
    user_config = _load_user_config_module()
    migration_dir = tmp_path / "migration"

    with patch.object(Config, "get_migration_dir", return_value=migration_dir):
        migration_file = migration_dir / "migration-state.json"
        migration_dir.mkdir(parents=True, exist_ok=True)
        original = b"{not-json"
        migration_file.write_bytes(original)

        with pytest.raises(user_config.ConfigurationReadError, match="invalid JSON"):
            user_config.load_migration_state()

    assert migration_file.read_bytes() == original


def test_load_migration_state_creates_defaults_only_when_file_is_absent(tmp_path):
    user_config = _load_user_config_module()
    migration_dir = tmp_path / "migration"
    migration_file = migration_dir / "migration-state.json"

    with patch.object(Config, "get_migration_dir", return_value=migration_dir):
        payload = user_config.load_migration_state()

    expected = {
        "version": 1,
        "completed": False,
        "source_path": None,
        "imported_at": None,
    }
    assert payload == expected
    assert json.loads(migration_file.read_text(encoding="utf-8")) == expected


def test_save_settings_normalizes_partial_payload(tmp_path):
    user_config = _load_user_config_module()
    settings_file = tmp_path / "config" / "settings.json"

    payload = user_config.save_settings(
        {
            "launch_at_login": True,
        },
        settings_file=settings_file,
    )

    expected = {
        "version": 2,
        "onboarding_completed": False,
        "launch_at_login": True,
        "display_language": "system",
        "theme": "dark",
        "theme_mode": "dark",
        "action_plan_auto_generate": True,
        "voice_provider_mode": "inherit_ai",
        "action_plan_check_interval_minutes": 60,
        "sleep_chart_mode": "segments",
        "chinese_font_family": "microsoft-yahei",
        "font_size_percent": 100,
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
        "voice_base_url": "",
        "voice_api_key": "",
        "voice_model": "FunAudioLLM/SenseVoiceSmall",
        "voice_models": ["FunAudioLLM/SenseVoiceSmall"],
        "voice_last_refreshed_at": None,
        "image_provider_mode": "inherit_ai",
        "image_base_url": "",
        "image_api_key": "",
        "image_model": "",
        "image_models": [],
        "image_last_refreshed_at": None,
    }
    assert payload == expected
    assert json.loads(settings_file.read_text(encoding="utf-8")) == expected


def test_load_settings_repairs_invalid_display_language(tmp_path):
    user_config = _load_user_config_module()
    settings_file = tmp_path / "config" / "settings.json"
    settings_file.parent.mkdir(parents=True, exist_ok=True)
    settings_file.write_text(
        json.dumps(
            {
                "version": 1,
                "onboarding_completed": True,
                "launch_at_login": False,
                "display_language": "fr-FR",
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    payload = user_config.load_settings(settings_file=settings_file)

    expected = {
        "version": 2,
        "onboarding_completed": True,
        "launch_at_login": False,
        "display_language": "system",
        "theme": "dark",
        "theme_mode": "dark",
        "action_plan_auto_generate": True,
        "voice_provider_mode": "inherit_ai",
        "action_plan_check_interval_minutes": 60,
        "sleep_chart_mode": "segments",
        "chinese_font_family": "microsoft-yahei",
        "font_size_percent": 100,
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
        "voice_base_url": "",
        "voice_api_key": "",
        "voice_model": "FunAudioLLM/SenseVoiceSmall",
        "voice_models": ["FunAudioLLM/SenseVoiceSmall"],
        "voice_last_refreshed_at": None,
        "image_provider_mode": "inherit_ai",
        "image_base_url": "",
        "image_api_key": "",
        "image_model": "",
        "image_models": [],
        "image_last_refreshed_at": None,
    }
    assert payload == expected
    assert json.loads(settings_file.read_text(encoding="utf-8")) == expected


@pytest.mark.parametrize("legacy_mode", ["balanced", "prewarm", "power_saver"])
def test_load_settings_migrates_v1_and_discards_background_mode(tmp_path, legacy_mode):
    user_config = _load_user_config_module()
    settings_file = tmp_path / "config" / "settings.json"
    settings_file.parent.mkdir(parents=True, exist_ok=True)
    settings_file.write_text(
        json.dumps(
            {
                "version": 1,
                "onboarding_completed": True,
                "launch_at_login": True,
                "display_language": "zh-CN",
                "theme": "light",
                "theme_mode": "auto",
                "background_mode": legacy_mode,
                "action_plan_auto_generate": False,
                "voice_provider_mode": "custom",
                "voice_base_url": "https://voice.example.invalid/v1",
                "voice_api_key": "sk-voice",
                "voice_model": "sensevoice",
                "voice_models": ["sensevoice", "sensevoice-large"],
                "voice_last_refreshed_at": "2026-05-03T12:00:00+08:00",
                "image_provider_mode": "custom",
                "image_base_url": "https://images.example.invalid/v1",
                "image_api_key": "sk-image",
                "image_model": "image-model",
                "image_models": ["image-model"],
                "image_last_refreshed_at": "2026-05-03T12:01:00+08:00",
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    payload = user_config.load_settings(settings_file=settings_file)
    persisted = json.loads(settings_file.read_text(encoding="utf-8"))

    assert payload["version"] == 2
    assert payload["theme"] == "light"
    assert payload["theme_mode"] == "auto"
    assert payload["display_language"] == "zh-CN"
    assert payload["launch_at_login"] is True
    assert payload["action_plan_auto_generate"] is False
    assert payload["voice_provider_mode"] == "custom"
    assert payload["voice_models"] == ["sensevoice", "sensevoice-large"]
    assert payload["image_provider_mode"] == "custom"
    assert payload["image_model"] == "image-model"
    assert "background_mode" not in payload
    assert persisted == payload


def test_save_settings_accepts_auto_theme_and_voice_provider(tmp_path):
    user_config = _load_user_config_module()
    settings_file = tmp_path / "config" / "settings.json"

    payload = user_config.save_settings(
        {
            "theme": "light",
            "theme_mode": "auto",
            "voice_provider_mode": "custom",
            "voice_base_url": "https://voice.example.invalid/v1",
            "voice_api_key": "sk-voice",
            "voice_model": "FunAudioLLM/SenseVoiceSmall",
            "voice_models": ["FunAudioLLM/SenseVoiceSmall", "sensevoice-large"],
            "voice_last_refreshed_at": "2026-05-03T12:00:00+08:00",
            "action_plan_auto_generate": False,
        },
        settings_file=settings_file,
    )

    assert payload["theme"] == "light"
    assert payload["theme_mode"] == "auto"
    assert payload["voice_provider_mode"] == "custom"
    assert payload["voice_base_url"] == "https://voice.example.invalid/v1"
    assert payload["voice_api_key"] == "sk-voice"
    assert payload["voice_model"] == "FunAudioLLM/SenseVoiceSmall"
    assert payload["voice_models"] == ["FunAudioLLM/SenseVoiceSmall", "sensevoice-large"]
    assert payload["voice_last_refreshed_at"] == "2026-05-03T12:00:00+08:00"
    assert payload["action_plan_auto_generate"] is False


def test_get_voice_provider_config_requires_base_url_key_and_model(tmp_path):
    user_config = _load_user_config_module()
    settings_file = tmp_path / "config" / "settings.json"

    incomplete = user_config.get_voice_provider_config(settings_file=settings_file)
    assert incomplete["complete"] is False
    assert incomplete["missing"] == ["voice_base_url", "voice_api_key"]

    user_config.save_settings(
        {
            "voice_provider_mode": "custom",
            "voice_base_url": "https://voice.example.invalid/v1",
            "voice_api_key": "sk-voice",
            "voice_model": "sensevoice",
        },
        settings_file=settings_file,
    )

    complete = user_config.get_voice_provider_config(settings_file=settings_file)
    assert complete == {
        "mode": "custom",
        "route": "voice",
        "name": "Voice Provider",
        "base_url": "https://voice.example.invalid/v1",
        "api_key": "sk-voice",
        "model": "sensevoice",
        "complete": True,
        "missing": [],
    }


def test_get_image_provider_config_requires_base_url_key_and_model(tmp_path):
    user_config = _load_user_config_module()
    settings_file = tmp_path / "config" / "settings.json"

    incomplete = user_config.get_image_provider_config(settings_file=settings_file)
    assert incomplete["complete"] is False
    assert incomplete["missing"] == ["image_base_url", "image_api_key", "image_model"]

    user_config.save_settings(
        {
            "image_provider_mode": "custom",
            "image_base_url": "https://images.example.invalid/v1",
            "image_api_key": "sk-image",
            "image_model": "image-model",
        },
        settings_file=settings_file,
    )

    complete = user_config.get_image_provider_config(settings_file=settings_file)
    assert complete == {
        "mode": "custom",
        "route": "image",
        "name": "Image Provider",
        "base_url": "https://images.example.invalid/v1",
        "api_key": "sk-image",
        "model": "image-model",
        "complete": True,
        "missing": [],
    }


def test_voice_and_image_provider_config_inherit_ai_provider(tmp_path):
    user_config = _load_user_config_module()
    config_dir = tmp_path / "config"
    settings_file = config_dir / "settings.json"
    providers_file = config_dir / "providers.json"

    user_config.save_settings(
        {
            "voice_provider_mode": "inherit_ai",
            "voice_model": "sensevoice",
            "image_provider_mode": "inherit_ai",
            "image_model": "gpt-image-1",
        },
        settings_file=settings_file,
    )
    user_config.save_provider_config(
        {
            "selected_provider": "custom",
            "providers": {
                "custom": {
                    "api_key": "sk-ai",
                    "base_url": "http://127.0.0.1:8317/v1",
                    "model": "gpt-5.5",
                },
            },
        },
        providers_file=providers_file,
    )

    voice = user_config.get_voice_provider_config(
        settings_file=settings_file,
        providers_file=providers_file,
    )
    image = user_config.get_image_provider_config(
        settings_file=settings_file,
        providers_file=providers_file,
    )

    assert voice["complete"] is True
    assert voice["mode"] == "inherit_ai"
    assert voice["route"] == "custom"
    assert voice["base_url"] == "http://127.0.0.1:8317/v1"
    assert voice["api_key"] == "sk-ai"
    assert voice["model"] == "sensevoice"
    assert image["complete"] is True
    assert image["mode"] == "inherit_ai"
    assert image["route"] == "custom"
    assert image["base_url"] == "http://127.0.0.1:8317/v1"
    assert image["api_key"] == "sk-ai"
    assert image["model"] == "gpt-image-1"


def test_get_active_provider_config_returns_selected_complete_provider(tmp_path):
    user_config = _load_user_config_module()
    providers_file = tmp_path / "config" / "providers.json"
    providers_file.parent.mkdir(parents=True, exist_ok=True)
    providers_file.write_text(
        json.dumps(
            {
                "version": 1,
                "selected_provider": "cliproxyapi",
                "providers": {
                    "cliproxyapi": {
                        "api_key": "sk-demo",
                        "base_url": "https://example.invalid/v1",
                        "model": "gpt-5.4",
                    }
                },
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    provider = user_config.get_active_provider_config(providers_file=providers_file)

    assert provider == {
        "route": "cliproxyapi",
        "name": "cliproxyapi",
        "type": "openai-compatible",
        "enabled": True,
        "api_key": "sk-demo",
        "base_url": "https://example.invalid/v1",
        "model": "gpt-5.4",
        "models": ["gpt-5.4"],
        "last_refreshed_at": None,
    }


def test_get_active_provider_config_falls_back_to_complete_provider_when_selected_is_empty(tmp_path):
    user_config = _load_user_config_module()
    providers_file = tmp_path / "config" / "providers.json"
    providers_file.parent.mkdir(parents=True, exist_ok=True)
    providers_file.write_text(
        json.dumps(
            {
                "version": 1,
                "selected_provider": "cliproxyapi",
                "providers": {
                    "cliproxyapi": {
                        "api_key": "",
                        "base_url": "",
                        "model": "",
                    },
                    "custom": {
                        "api_key": "sk-real",
                        "base_url": "http://127.0.0.1:8317/v1",
                        "model": "gpt-5.2",
                    },
                },
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    provider = user_config.get_active_provider_config(providers_file=providers_file)

    assert provider == {
        "route": "custom",
        "name": "custom",
        "type": "openai-compatible",
        "enabled": True,
        "api_key": "sk-real",
        "base_url": "http://127.0.0.1:8317/v1",
        "model": "gpt-5.2",
        "models": ["gpt-5.2"],
        "last_refreshed_at": None,
    }


def test_get_active_provider_config_accepts_local_proxy_api_key_without_repo_env(tmp_path):
    user_config = _load_user_config_module()
    providers_file = tmp_path / "config" / "providers.json"
    providers_file.parent.mkdir(parents=True, exist_ok=True)
    providers_file.write_text(
        json.dumps(
            {
                "version": 2,
                "selected_provider": "custom",
                "providers": {
                    "custom": {
                        "api_key": "local-proxy-key",
                        "base_url": "",
                        "model": "",
                    },
                },
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    provider = user_config.get_active_provider_config(providers_file=providers_file)

    assert provider == {
        "route": "custom",
        "name": "custom",
        "type": "openai-compatible",
        "enabled": True,
        "api_key": "local-proxy-key",
        "base_url": "http://127.0.0.1:8317/v1",
        "model": "",
        "models": [],
        "last_refreshed_at": None,
    }
    persisted = json.loads(providers_file.read_text(encoding="utf-8"))
    assert persisted["providers"]["custom"]["base_url"] == "http://127.0.0.1:8317/v1"


def test_get_provider_chain_config_orders_selected_and_skips_disabled(tmp_path):
    user_config = _load_user_config_module()
    providers_file = tmp_path / "config" / "providers.json"
    providers_file.parent.mkdir(parents=True, exist_ok=True)
    providers_file.write_text(
        json.dumps(
            {
                "version": 2,
                "selected_provider": "local",
                "providers": {
                    "disabled": {
                        "enabled": False,
                        "api_key": "sk-disabled",
                        "base_url": "https://disabled.invalid/v1",
                        "model": "gpt-disabled",
                    },
                    "cloud": {
                        "enabled": True,
                        "api_key": "sk-cloud",
                        "base_url": "https://cloud.invalid/v1",
                        "model": "gpt-5.4",
                        "models": ["gpt-5.4", "gpt-5.3"],
                    },
                    "local": {
                        "enabled": True,
                        "api_key": "sk-local",
                        "base_url": "http://127.0.0.1:8317/v1",
                        "model": "gpt-5.5",
                        "models": ["gpt-5.5"],
                    },
                },
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    chain = user_config.get_provider_chain_config(providers_file=providers_file)

    assert [provider["route"] for provider in chain] == ["local", "cloud"]
    assert chain[0]["models"] == ["gpt-5.5"]
    assert chain[1]["models"] == ["gpt-5.4", "gpt-5.3"]
