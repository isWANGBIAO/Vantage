from unittest.mock import Mock, patch

import pytest
import requests

from src.services.llm_client import LLMClient


def make_client():
    client = LLMClient.__new__(LLMClient)
    client.model_parameter_config = {"sampling_defaults": {}, "model_profiles": {}}
    client.providers = [
        {"route": route, "base_url": f"https://{route}.invalid/v1", "model": names[0],
         "models": names, "headers": {},
         "model_token_limits": {name: {"context_window_tokens": size} for name, size in zip(names, sizes, strict=True)}}
        for route, names, sizes in [
            ("main", ["large"], [1_048_576]), ("backup", ["small", "large-backup"], [128_000, 800_000]),
        ]
    ]
    return client


def test_action_plan_failed_primary_skips_undersized_fallback_before_posting():
    client = make_client()
    result = Mock()
    result.json.return_value = {"choices": [{"message": {"content": "ok"}}]}
    messages = [{"role": "user", "content": "x" * 900_000}]
    with patch.object(client, "_build_session_recorder", return_value=None), patch(
        "src.services.llm_client.requests.post", side_effect=[requests.HTTPError("unavailable"), result]
    ) as post:
        reply = client.chat(messages, model="large", provider_route="main", source="action_plan", stream=False)
    assert reply["model"] == "large-backup"
    assert [call.kwargs["json"]["model"] for call in post.call_args_list] == ["large", "large-backup"]


def test_no_request_sent_when_no_route_can_hold_complete_messages():
    client = make_client()
    with patch("src.services.llm_client.requests.post") as post, pytest.raises(requests.RequestException, match="skipped before sending"):
        client._post_with_failover({"messages": []}, estimated_input_tokens=1_100_000)
    post.assert_not_called()


def test_action_plan_transmits_the_capped_explicit_output_reservation():
    client = make_client()
    client.model_parameter_config["sampling_defaults"] = {"max_tokens": 16_000}
    client.providers[0]["model_token_limits"]["large"]["max_output_tokens"] = 8_000
    with patch("src.services.llm_client.requests.post") as post:
        client._post_with_failover({"messages": [], "max_tokens": 16_000}, estimated_input_tokens=100)
    assert post.call_args.kwargs["json"]["max_tokens"] == 8_000
