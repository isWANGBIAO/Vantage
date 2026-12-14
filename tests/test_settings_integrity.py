"""Strict, non-destructive settings HTTP contracts using synthetic configuration."""

import pytest
import requests
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.backend import settings
from src.core.config import Config
from src.services.automation_catalog import get_operation
from src.services.vantage_client import ArgumentValidationError, _validate_schema
from src.services.llm_client import LLMClient


@pytest.fixture
def settings_http(tmp_path, monkeypatch):
    for method, directory in {
        "get_data_dir": "data", "get_config_dir": "config", "get_history_dir": "history",
        "get_logs_dir": "logs", "get_plot_dir": "plots", "get_cache_dir": "cache",
        "get_runtime_dir": "runtime", "get_migration_dir": "migration", "get_project_root": "project",
    }.items():
        monkeypatch.setattr(Config, method, staticmethod(lambda directory=directory: tmp_path / directory))
    app = FastAPI()
    app.include_router(settings.router)
    with TestClient(app, raise_server_exceptions=False) as http:
        initial = http.put("/api/v1/settings", json={"action_plan_auto_generate": False, "provider_config": {
            "selected_provider": "primary", "providers": {"primary": {
                "api_key": "synthetic-key", "base_url": "https://example.invalid/v1", "enabled": False,
            }},
        }})
        assert initial.status_code == 200, initial.text
        yield http, tmp_path / "config"


@pytest.mark.parametrize("payload", [
    {"action_plan_auto_generate": "false"}, {"launch_at_login": 1},
    {"font_size_percent": 84}, {"font_size_percent": 151}, {"font_size_percent": 100.5},
    {"font_size_percent": "120"}, {"font_size_percent": True}, {"font_size_percent": None},
    {"reduce_transparency": "false"}, {"reduce_transparency": 1}, {"reduce_transparency": None},
    {"display_language": []}, {"display_language": "invalid"}, {"theme": {}},
    {"theme_mode": "invalid"}, {"voice_provider_mode": "invalid"}, {"voice_base_url": []},
    {"voice_models": [1]}, {"voice_last_refreshed_at": True},
    {"provider_config": {"selected_provider": []}},
    {"provider_config": {"providers": {"primary": {"enabled": "false"}}}},
    {"provider_config": {"providers": {"primary": {"api_key": 123}}}},
    {"provider_config": {"providers": {"primary": {"context_window_tokens": True}}}},
    {"provider_config": {"providers": {"primary": {"model_token_limits": {"model": {"max_input_tokens": True}}}}}},
    {"provider_config": {"providers": {"primary": {"max_output_tokens": 0}}}},
    {"provider_config": {"providers": {"primary": {"type": "unsupported"}}}},
    {"provider_config": {"providers": {"primary": {"models": [None]}}}},
    {"provider_config": {"providers": {"primary": {"unexpected": "ignored-before"}}}},
])
def test_settings_http_rejects_the_same_invalid_types_as_cli_mcp_without_writing(settings_http, payload):
    http, root = settings_http
    before = {path.name: path.read_bytes() for path in root.iterdir()}
    with pytest.raises(ArgumentValidationError):
        _validate_schema(payload, get_operation("settings.update").input_schema)
    response = http.put("/api/v1/settings", json=payload)
    assert response.status_code == 422, response.text
    assert {path.name: path.read_bytes() for path in root.iterdir()} == before


def test_appearance_settings_preserve_each_other_and_unrelated_settings(settings_http):
    http, root = settings_http
    before = (root / "providers.json").read_bytes()
    state = http.get("/api/v1/settings").json()["settings"]
    assert state["font_size_percent"] == 100
    assert state["reduce_transparency"] is False
    for size in (85, 113, 150, 100):
        response = http.put("/api/v1/settings", json={"font_size_percent": size, "reduce_transparency": True})
        assert response.status_code == 200, response.text
        assert response.json()["settings"]["font_size_percent"] == size
        assert http.put("/api/v1/settings", json={"theme": "light"}).status_code == 200
        saved = http.get("/api/v1/settings").json()["settings"]
        assert saved["font_size_percent"] == size
        assert saved["reduce_transparency"] is True
        restored = http.put("/api/v1/settings", json={"reduce_transparency": False}).json()["settings"]
        assert restored["font_size_percent"] == size
        assert restored["reduce_transparency"] is False
        assert restored["action_plan_auto_generate"] is False
    assert (root / "providers.json").read_bytes() == before


@pytest.mark.parametrize("value", [[], {}, None, "invalid", True])
def test_display_language_http_uses_its_catalog_contract_before_writing(settings_http, value):
    http, root = settings_http
    before = {path.name: path.read_bytes() for path in root.iterdir()}
    response = http.put("/api/v1/settings/display-language", json={"display_language": value})
    assert response.status_code == 422, response.text
    assert {path.name: path.read_bytes() for path in root.iterdir()} == before


def test_route_rename_cannot_save_a_mask_as_if_it_were_a_new_routes_credential(settings_http):
    http, root = settings_http
    before = {path.name: path.read_bytes() for path in root.iterdir()}
    response = http.put("/api/v1/settings", json={"provider_config": {
        "selected_provider": "renamed", "providers": {"renamed": {
            "api_key": "********", "base_url": "https://example.invalid/v1", "enabled": True,
        }},
    }})
    assert response.status_code == 422, response.text
    assert "explicit API key" in response.json()["detail"]
    assert {path.name: path.read_bytes() for path in root.iterdir()} == before


@pytest.mark.parametrize("key", ["synthetic-new-key", ""])
def test_route_rename_allows_explicit_new_or_explicitly_cleared_credentials(settings_http, key):
    http, root = settings_http
    response = http.put("/api/v1/settings", json={"provider_config": {
        "selected_provider": "renamed", "providers": {"renamed": {
            "api_key": key, "base_url": "https://example.invalid/v1", "enabled": True,
        }},
    }})
    assert response.status_code == 200, response.text
    import json
    saved = json.loads((root / "providers.json").read_text(encoding="utf-8"))
    assert set(saved["providers"]) == {"renamed"}
    assert saved["providers"]["renamed"]["api_key"] == key


@pytest.mark.parametrize("capabilities", [["temperature", "top_p"], [], None])
def test_persisted_model_capabilities_survive_http_and_control_reasoning(settings_http, monkeypatch, capabilities):
    http, _root = settings_http
    monkeypatch.setattr(Config, "load_env", lambda: None)
    updated = http.put("/api/v1/settings", json={"provider_config": {
        "selected_provider": "primary", "providers": {"primary": {
            "enabled": True, "api_key": "********", "base_url": "https://example.invalid/v1",
            "model": "synthetic-model", "models": ["synthetic-model"],
            "model_capabilities": {"synthetic-model": capabilities},
        }},
    }})
    assert updated.status_code == 200, updated.text
    assert http.get("/api/v1/settings").json()["provider"]["providers"]["primary"]["model_capabilities"] == {
        "synthetic-model": capabilities,
    }
    monkeypatch.setattr(requests, "get", lambda *args, **kwargs: pytest.fail("Configured capabilities must not need discovery"))
    client = LLMClient()
    assert client.get_model_catalog()[0]["model_capabilities"]["synthetic-model"] == capabilities
    sent = []

    def post(_url, **kwargs):
        sent.append(kwargs["json"])
        response = requests.Response()
        response.status_code = 200
        response._content = b'{"choices":[{"message":{"content":"synthetic answer"}}]}'
        return response

    monkeypatch.setattr(requests, "post", post)
    client._post_with_failover(
        {"model": "synthetic-model", "reasoning_effort": "high", "messages": [{"role": "user", "content": "synthetic"}]},
        stream=False, timeout=1, requested_model="synthetic-model", requested_provider_route="primary",
    )
    assert ("reasoning_effort" in sent[0]) is (capabilities is None)


def test_changing_provider_destination_does_not_inherit_cached_capabilities(settings_http):
    http, _root = settings_http
    first = http.put("/api/v1/settings", json={"provider_config": {"providers": {"primary": {
        "model_capabilities": {"synthetic-model": ["temperature"]},
    }}}})
    assert first.status_code == 200, first.text
    moved = http.put("/api/v1/settings", json={"provider_config": {"providers": {"primary": {
        "api_key": "synthetic-other-key", "base_url": "https://other.invalid/v1",
    }}}})
    assert moved.status_code == 200, moved.text
    assert moved.json()["provider"]["providers"]["primary"]["model_capabilities"] == {}


@pytest.mark.parametrize("update", [
    {"api_key": "changed-key"},
    {"api_key": "synthetic-key", "base_url": "https://elsewhere.invalid/v1"},
])
def test_discovered_input_limits_survive_settings_roundtrip_until_endpoint_or_key_changes(settings_http, monkeypatch, update):
    http, _root = settings_http
    monkeypatch.setattr(Config, "load_env", lambda: None)
    response = requests.Response()
    response.status_code = 200
    response._content = b'{"data":[{"id":"synthetic","context_length":700000,"max_input_tokens":600000,"max_output_tokens":8192}]}'
    monkeypatch.setattr(requests, "get", lambda *args, **kwargs: response)
    discovered = LLMClient.discover_models_for_config(route="primary", base_url="https://example.invalid/v1", api_key="synthetic-key")
    limits = {"synthetic": {"context_window_tokens": 700_000, "max_input_tokens": 600_000, "max_output_tokens": 8192}}
    assert discovered["model_token_limits"] == limits
    updated = http.put("/api/v1/settings", json={"provider_config": {"providers": {"primary": {
        "enabled": True, "model": "synthetic", "models": discovered["models"], "model_token_limits": limits,
    }}}})
    assert updated.status_code == 200, updated.text
    assert http.get("/api/v1/settings").json()["provider"]["providers"]["primary"]["model_token_limits"] == limits
    monkeypatch.setattr(requests, "get", lambda *a, **kw: pytest.fail("no extra lookup"))
    assert LLMClient().get_prompt_budget(requested_provider_route="primary", requested_model="synthetic")["input_budget_tokens"] == 600_000 - 2_048
    moved = http.put("/api/v1/settings", json={"provider_config": {"providers": {"primary": update}}})
    assert moved.status_code == 200, moved.text
    assert LLMClient().get_prompt_budget(requested_provider_route="primary", requested_model="synthetic")["source"] == "vantage_recommendation"


def test_inherited_provider_metadata_uses_backend_priority_with_integer_routes(settings_http):
    http, _root = settings_http
    response = http.put("/api/v1/settings", json={"provider_config": {
        "selected_provider": "disabled", "providers": {
            "disabled": {"enabled": False},
            "10": {"api_key": "synthetic-ten", "base_url": "https://ten.invalid/v1"},
            "2": {"api_key": "synthetic-two", "base_url": "https://two.invalid/v1"},
        },
    }})
    assert response.status_code == 200, response.text
    resolved = response.json()["inherited_ai_provider"]
    assert resolved["route"] == "10"
    assert resolved["base_url"] == "https://ten.invalid/v1"
    assert resolved["has_api_key"] is True
    assert "api_key" not in resolved
