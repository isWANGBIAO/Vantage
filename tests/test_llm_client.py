import io
import os
import unittest
from contextlib import redirect_stdout
from unittest.mock import Mock, patch

from src.services import llm_client


class LLMClientTests(unittest.TestCase):
    def test_prompt_budget_uses_smallest_known_context_window_across_provider_chain(self):
        client = object.__new__(llm_client.LLMClient)
        client.providers = [
            {
                "route": "primary",
                "model": "large-model",
                "models": ["large-model"],
                "context_window_tokens": 200_000,
                "max_output_tokens": 32_000,
            },
            {
                "route": "fallback",
                "model": "small-model",
                "models": ["small-model"],
                "context_window_tokens": 100_000,
                "max_output_tokens": 16_000,
            },
        ]

        resolved = client.get_prompt_budget(requested_provider_route="primary")

        self.assertEqual(resolved["context_window_tokens"], 100_000)
        self.assertEqual(resolved["source"], "provider_chain")
        self.assertEqual(resolved["candidate_routes"], ["primary", "fallback"])

        client.providers[0]["models"].append("override-model")
        budget = client.get_prompt_budget(requested_provider_route="primary", requested_model="override-model")
        self.assertEqual(budget["candidate_models"], ["override-model", "small-model"])

    def setUp(self):
        self._provider_chain_patch = patch.object(
            llm_client.user_config,
            "get_provider_chain_config",
            return_value=[],
            create=True,
        )
        self._provider_chain_patch.start()

    def tearDown(self):
        self._provider_chain_patch.stop()

    def _env(self):
        return {
            "CLIPROXYAPI_BASE_URL": "http://127.0.0.1:8317/v1",
            "CLIPROXYAPI_API_KEY": "unit-test-key",
            "CLIPROXYAPI_MODEL": "gpt-5.1",
            "CLIPROXYAPI_SECONDARY_BASE_URL": "http://127.0.0.1:8045/v1",
            "CLIPROXYAPI_SECONDARY_API_KEY": "secondary-key",
            "CLIPROXYAPI_SECONDARY_MODEL": "secondary-chat-model",
            "CLIPROXYAPI_FALLBACK_BASE_URL": "https://api.siliconflow.cn/v1",
            "CLIPROXYAPI_FALLBACK_API_KEY": "fallback-key",
            "CLIPROXYAPI_FALLBACK_MODEL": "Pro/deepseek-ai/DeepSeek-V3.2",
            "AI_TEMPERATURE": "0.6",
        }

    def _models_response(self, model_ids):
        response = Mock()
        response.raise_for_status.return_value = None
        models = []
        for model_id in model_ids:
            if isinstance(model_id, dict):
                models.append(model_id)
            else:
                models.append({"id": model_id})
        response.json.return_value = {"data": models}
        return response

    def _make_client(self, discovered_models=None, discovery_error=None):
        client_cls = getattr(llm_client, "LLMClient", None)
        self.assertIsNotNone(client_cls, "LLMClient should be exported from src.services.llm_client")
        if discovery_error is not None:
            get_patch = patch.object(llm_client.requests, "get", side_effect=discovery_error)
        else:
            if discovered_models is None:
                discovered_models = ["gpt-5.2", "gpt-5.2-codex", "gpt-5.1", "gpt-5"]
            get_patch = patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(discovered_models),
            )

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=[], create=True),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            get_patch,
        ):
            return client_cls()

    def test_primary_provider_auto_selects_latest_non_codex_model(self):
        client = self._make_client(
            discovered_models=["gpt-5.1-codex", "gpt-5", "gpt-5.2", "gpt-5.1", "gpt-5.2-codex"],
        )

        self.assertEqual(client.providers[0]["model"], "gpt-5.2")

    def test_prompt_warning_uses_only_the_actual_route_and_exact_model_limits(self):
        client = self._make_client(discovered_models=[
            {"id": "large", "max_model_len": 1_000_000},
            {"id": "small", "context_length": 128_000, "max_input_tokens": 96_000},
            {"id": "no-info", "max_output_tokens": 1024, "max_model_len": True},
        ])
        client.model_parameter_config = {}
        primary = client.providers[0]
        secondary = client.providers[1]
        secondary["context_window_tokens"] = 400_000
        secondary["max_output_tokens"] = 64_000
        limit = client.get_prompt_warning_limit
        with patch.object(llm_client.requests, "get", side_effect=AssertionError("unexpected discovery")):
            self.assertEqual(limit(provider_route=primary["route"], model="large"), 1_000_000)
            self.assertEqual(limit(provider_route=primary["route"], model="small"), 96_000)
            self.assertEqual(limit(provider_route=secondary["route"], model="large"), 400_000)
            self.assertIsNone(limit(provider_route=primary["route"], model="no-info"))
            self.assertIsNone(limit(provider_route=primary["route"], model="pro/large"))
            self.assertIsNone(limit(provider_route=None, model="large"))
            self.assertIsNone(limit(provider_route=secondary["route"], model=None))

    def test_deepseek_models_context_window_drives_action_plan_warning(self):
        from src.scripts.run_prompt import _build_prompt_context_limit_metadata

        model = "deepseek-flash"
        for fields, expected_limit in (
            ({"context_window": 1_048_576}, 1_048_576),
            ({"context_window": 1_048_576, "context_length": 200_000}, 200_000),
            ({"context_window": 200_000, "context_length": 1_048_576}, 200_000),
        ):
            with self.subTest(fields=fields):
                client = self._make_client(discovered_models=[
                    {"id": model, "max_output_tokens": 393_216, **fields},
                ])
                client.model_parameter_config = {}
                route = client.providers[0]["route"]
                self.assertEqual(client.providers[0]["model_token_limits"][model], {
                    "context_window_tokens": expected_limit,
                })
                metadata = _build_prompt_context_limit_metadata(
                    client=client, model=model, provider_route=route, prompt_tokens=252_507,
                )
                self.assertEqual(metadata["prompt_token_limit"], expected_limit)
                self.assertEqual(metadata["prompt_token_limit_source"], "provider_model")
                self.assertEqual(metadata["prompt_context_warning"] is not None, 252_507 > expected_limit)

    def test_prompt_warning_reserves_requested_output_only_from_a_context_window(self):
        client = self._make_client(discovered_models=[
            {"id": "small", "max_input_tokens": 98_000, "context_length": 128_000},
            {"id": "input-only", "metadata": {"max_input_tokens": 50_000}},
        ])
        client.model_parameter_config = {"model_profiles": {"*": {"max_tokens": 16_000}}}
        primary = client.providers[0]
        limit = client.get_prompt_warning_limit
        self.assertEqual(limit(provider_route=primary["route"], model="input-only"), 50_000)
        primary["context_window_tokens"] = 100_000
        self.assertEqual(limit(provider_route=primary["route"], model="small"), 84_000)
        # Never subtract a reply allowance from an input-only limit a second time.
        self.assertEqual(limit(provider_route=primary["route"], model="input-only"), 50_000)

    def test_primary_provider_prefers_base_model_over_mini_variant_for_same_version(self):
        client = self._make_client(
            discovered_models=["gpt-5.2", "gpt-5.3-codex-spark", "gpt-5.4", "gpt-5.4-mini"],
        )

        self.assertEqual(client.providers[0]["model"], "gpt-5.4")
        self.assertEqual(
            client.providers[0]["models"][:3],
            ["gpt-5.4", "gpt-5.4-mini", "gpt-5.3-codex-spark"],
        )

    def test_primary_provider_uses_configured_model_when_discovery_fails(self):
        client = self._make_client(discovery_error=llm_client.requests.RequestException("discovery failed"))

        self.assertEqual(client.providers[0]["model"], "gpt-5.1")

    def test_builds_provider_chain_from_cliproxyapi_config(self):
        client = self._make_client()
        providers = getattr(client, "providers", None)

        self.assertIsNotNone(providers, "LLMClient should expose ordered providers")
        self.assertEqual(
            [provider["route"] for provider in providers],
            ["cliproxyapi_primary", "cliproxyapi_secondary", "siliconflow_fallback"],
        )
        self.assertEqual(
            [provider["base_url"] for provider in providers],
            [
                "http://127.0.0.1:8317/v1",
                "http://127.0.0.1:8045/v1",
                "https://api.siliconflow.cn/v1",
            ],
        )
        self.assertEqual(
            [provider["model"] for provider in providers],
            ["gpt-5.2", "secondary-chat-model", "Pro/deepseek-ai/DeepSeek-V3.2"],
        )
        self.assertEqual(providers[0]["models"], ["gpt-5.2", "gpt-5.2-codex", "gpt-5.1", "gpt-5"])

    def test_user_provider_config_overrides_environment_chain_without_exposing_key(self):
        user_provider = {
            "route": "cliproxyapi",
            "base_url": "https://user-config.invalid/v1",
            "api_key": "sk-user-secret",
            "model": "gpt-5.4",
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=[user_provider], create=True),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=user_provider),
            patch.object(llm_client.requests, "get", return_value=self._models_response(["gpt-5.4"])),
        ):
            client = llm_client.LLMClient()

        self.assertEqual(len(client.providers), 1)
        self.assertEqual(client.providers[0]["route"], "cliproxyapi")
        self.assertEqual(client.providers[0]["base_url"], "https://user-config.invalid/v1")
        self.assertEqual(client.providers[0]["headers"]["Authorization"], "Bearer sk-user-secret")
        catalog = client.get_model_catalog()
        self.assertNotIn("api_key", catalog[0])
        self.assertNotIn("headers", catalog[0])

    def test_user_provider_chain_uses_all_enabled_providers_without_environment_chain(self):
        user_providers = [
            {
                "route": "local",
                "name": "Local Proxy",
                "type": "openai-compatible",
                "base_url": "http://127.0.0.1:8317/v1",
                "api_key": "sk-local",
                "model": "gpt-5.5",
                "models": ["gpt-5.5", "gpt-5.4"],
            },
            {
                "route": "cloud",
                "name": "Cloud Proxy",
                "type": "openai-compatible",
                "base_url": "https://cloud.invalid/v1",
                "api_key": "sk-cloud",
                "model": "gpt-5.4",
                "models": ["gpt-5.4"],
            },
        ]

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=user_providers, create=True),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=user_providers[0]),
            patch.object(llm_client.requests, "get", return_value=self._models_response(["gpt-5.5", "gpt-5.4"])),
        ):
            client = llm_client.LLMClient()

        self.assertEqual([provider["route"] for provider in client.providers], ["local", "cloud"])
        self.assertEqual(client.providers[0]["models"][:2], ["gpt-5.5", "gpt-5.4"])
        self.assertEqual(client.providers[1]["model"], "gpt-5.4")

    def test_user_provider_without_model_discovers_model_without_repo_env(self):
        user_provider = {
            "route": "custom",
            "name": "custom",
            "type": "openai-compatible",
            "base_url": "http://127.0.0.1:8317/v1",
            "api_key": "local-proxy-key",
            "model": "",
            "models": [],
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.dict(os.environ, {}, clear=True),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=[user_provider], create=True),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=user_provider),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.5", "gpt-5.4", "gpt-5.4-mini"]),
            ) as mock_get,
        ):
            client = llm_client.LLMClient()

        self.assertEqual(client.providers[0]["route"], "custom")
        self.assertEqual(client.providers[0]["model"], "gpt-5.5")
        self.assertEqual(client.providers[0]["models"][:2], ["gpt-5.5", "gpt-5.4"])
        self.assertEqual(mock_get.call_args.args[0], "http://127.0.0.1:8317/v1/models")

    def test_primary_environment_provider_without_model_uses_model_discovery(self):
        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.dict(
                os.environ,
                {
                    "CLIPROXYAPI_BASE_URL": "http://127.0.0.1:8317/v1",
                    "CLIPROXYAPI_API_KEY": "local-proxy-key",
                },
                clear=True,
            ),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=[], create=True),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.5", "gpt-5.4"]),
            ),
        ):
            client = llm_client.LLMClient()

        self.assertEqual(client.providers[0]["route"], "cliproxyapi_primary")
        self.assertEqual(client.providers[0]["model"], "gpt-5.5")

    def test_ordered_providers_prioritizes_requested_provider_route_when_models_overlap(self):
        client = self._make_client()
        client.providers = [
            {
                "route": "local",
                "base_url": "http://127.0.0.1:8317/v1",
                "model": "gpt-5.5",
                "models": ["gpt-5.5"],
                "headers": {},
            },
            {
                "route": "cloud",
                "base_url": "https://cloud.invalid/v1",
                "model": "gpt-5.5",
                "models": ["gpt-5.5"],
                "headers": {},
            },
        ]

        ordered = client._ordered_providers(
            requested_model="gpt-5.5",
            requested_provider_route="cloud",
        )

        self.assertEqual([provider["route"] for provider in ordered], ["cloud", "local"])

    def test_requested_provider_ignores_stale_model_removed_from_its_catalog(self):
        client = self._make_client()
        client.providers = [
            {
                "route": "custom",
                "base_url": "http://10.32.6.192:30000/v1",
                "model": "Qwen3.8-27B",
                "models": ["Qwen3.8-27B"],
                "headers": {},
                "model_capabilities": {"Qwen3.8-27B": None},
            },
        ]
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None

        with patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post:
            _, used_model, used_route = client._post_with_failover(
                {"messages": [{"role": "user", "content": "ping"}]},
                stream=False,
                timeout=12,
                requested_model="DeepSeek-V4-Flash-0731",
                requested_provider_route="custom",
            )

        self.assertEqual(used_model, "Qwen3.8-27B")
        self.assertEqual(used_route, "custom")
        self.assertEqual(mock_post.call_args.kwargs["json"]["model"], "Qwen3.8-27B")

    def test_fallback_provider_uses_own_model_after_requested_provider_fails(self):
        client = self._make_client()
        client.providers = [
            {
                "route": "custom",
                "base_url": "http://127.0.0.1:8317/v1",
                "model": "gpt-5.5",
                "models": ["gpt-5.5"],
                "headers": {},
            },
            {
                "route": "SJTU",
                "base_url": "https://models.sjtu.edu.cn/api/v1",
                "model": "qwen3vl",
                "models": ["qwen3vl", "deepseek-chat"],
                "headers": {},
            },
        ]
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None

        with patch.object(
            llm_client.requests,
            "post",
            side_effect=[llm_client.requests.HTTPError("temporary custom failure"), fake_response],
        ) as mock_post:
            response, used_model, used_route = client._post_with_failover(
                {"messages": [{"role": "user", "content": "ping"}]},
                stream=False,
                timeout=12,
                requested_model="gpt-5.5",
                requested_provider_route="custom",
            )

        self.assertIs(response, fake_response)
        self.assertEqual(used_model, "qwen3vl")
        self.assertEqual(used_route, "SJTU")
        self.assertEqual(
            [call.kwargs["json"]["model"] for call in mock_post.call_args_list],
            ["gpt-5.5", "qwen3vl"],
        )

    def test_retries_without_unsupported_stream_options_on_same_provider(self):
        client = self._make_client()
        client.providers = [
            {
                "route": "custom",
                "base_url": "http://127.0.0.1:8317/v1",
                "model": "gpt-5.5",
                "models": ["gpt-5.5"],
                "headers": {},
            },
        ]
        unsupported_error = llm_client.requests.HTTPError("unsupported request field")
        unsupported_error.response = Mock()
        unsupported_error.response.status_code = 422
        unsupported_error.response.text = (
            '{"detail":[{"loc":["body","stream_options"],'
            '"msg":"Extra inputs are not permitted","type":"extra_forbidden"}]}'
        )
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None

        with patch.object(
            llm_client.requests,
            "post",
            side_effect=[unsupported_error, fake_response],
        ) as mock_post:
            response, used_model, used_route = client._post_with_failover(
                {
                    "messages": [{"role": "user", "content": "ping"}],
                    "stream": True,
                    "stream_options": {"include_usage": True},
                },
                stream=True,
                timeout=12,
                requested_model="gpt-5.5",
                requested_provider_route="custom",
            )

        self.assertIs(response, fake_response)
        self.assertEqual(used_model, "gpt-5.5")
        self.assertEqual(used_route, "custom")
        self.assertEqual(len(mock_post.call_args_list), 2)
        first_payload = mock_post.call_args_list[0].kwargs["json"]
        second_payload = mock_post.call_args_list[1].kwargs["json"]
        self.assertEqual(first_payload["stream_options"], {"include_usage": True})
        self.assertNotIn("stream_options", second_payload)
        self.assertEqual(first_payload["model"], second_payload["model"])

    def test_retries_local_custom_provider_after_startup_connection_refused(self):
        client = self._make_client()
        client.providers = [
            {
                "route": "custom",
                "base_url": "http://127.0.0.1:8317/v1",
                "model": "gpt-5.5",
                "models": ["gpt-5.5"],
                "headers": {},
            },
            {
                "route": "SJTU",
                "base_url": "https://models.sjtu.edu.cn/api/v1",
                "model": "qwen3vl",
                "models": ["qwen3vl"],
                "headers": {},
            },
        ]
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None

        connection_error = llm_client.requests.ConnectionError(
            "Failed to establish a new connection: [WinError 10061] connection refused"
        )

        with (
            patch.object(
                llm_client.requests,
                "post",
                side_effect=[connection_error, fake_response],
            ) as mock_post,
            patch.object(llm_client.time, "sleep", return_value=None) as mock_sleep,
        ):
            response, used_model, used_route = client._post_with_failover(
                {"messages": [{"role": "user", "content": "ping"}]},
                stream=False,
                timeout=12,
                requested_model="gpt-5.5",
                requested_provider_route="custom",
            )

        self.assertIs(response, fake_response)
        self.assertEqual(used_model, "gpt-5.5")
        self.assertEqual(used_route, "custom")
        self.assertEqual(
            [call.args[0] for call in mock_post.call_args_list],
            [
                "http://127.0.0.1:8317/v1/chat/completions",
                "http://127.0.0.1:8317/v1/chat/completions",
            ],
        )
        mock_sleep.assert_called_once()

    def test_retries_next_primary_model_after_model_error(self):
        client = self._make_client(discovered_models=["gpt-5.2", "gpt-5.1", "gpt-5"])
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None

        model_error = llm_client.requests.HTTPError("model rejected")
        model_error.response = Mock()
        model_error.response.text = '{"error":{"message":"unknown provider for model"}}'

        with patch.object(
            llm_client.requests,
            "post",
            side_effect=[model_error, fake_response],
        ) as mock_post:
            response, used_model, used_route = client._post_with_failover(
                {"messages": [{"role": "user", "content": "ping"}]},
                stream=False,
                timeout=12,
            )

        self.assertIs(response, fake_response)
        self.assertEqual(used_model, "gpt-5.1")
        self.assertEqual(used_route, "cliproxyapi_primary")
        self.assertEqual(
            [call.kwargs["json"]["model"] for call in mock_post.call_args_list],
            ["gpt-5.2", "gpt-5.1"],
        )

    def test_code_variant_models_are_detected(self):
        client = self._make_client(
            discovered_models=["gpt-5.3", "gpt-5.3-code-x", "gpt-5.2-codex", "gpt-5.2", "gpt-5.1-code"],
        )

        self.assertEqual(client.providers[0]["model"], "gpt-5.3")
        self.assertEqual(
            client.providers[0]["models"][:2],
            ["gpt-5.3", "gpt-5.3-code-x"],
        )
        self.assertIn("gpt-5.2", client.providers[0]["models"])
        self.assertIn("gpt-5.2-codex", client.providers[0]["models"])
        self.assertIn("gpt-5.1-code", client.providers[0]["models"])

    def test_retries_secondary_provider_after_primary_failure(self):
        client = self._make_client()
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None

        with patch.object(
            llm_client.requests,
            "post",
            side_effect=[llm_client.requests.RequestException("primary failed"), fake_response],
        ) as mock_post:
            response, used_model, used_route = client._post_with_failover(
                {"messages": [{"role": "user", "content": "ping"}]},
                stream=False,
                timeout=12,
            )

        self.assertIs(response, fake_response)
        self.assertEqual(used_model, "secondary-chat-model")
        self.assertEqual(used_route, "cliproxyapi_secondary")
        self.assertEqual(
            [call.args[0] for call in mock_post.call_args_list],
            [
                "http://127.0.0.1:8317/v1/chat/completions",
                "http://127.0.0.1:8045/v1/chat/completions",
            ],
        )

    def test_retries_same_primary_model_after_five_extra_transient_eof_attempts(self):
        client = self._make_client(discovered_models=["gpt-5.4", "gpt-5.4-mini"])
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None

        transient_error = llm_client.requests.HTTPError("upstream eof")
        transient_error.response = Mock()
        transient_error.response.status_code = 500
        transient_error.response.text = '{"error":{"message":"unexpected EOF","type":"server_error","code":"internal_server_error"}}'

        with patch.object(
            llm_client.requests,
            "post",
            side_effect=[
                transient_error,
                transient_error,
                transient_error,
                transient_error,
                transient_error,
                fake_response,
            ],
        ) as mock_post:
            response, used_model, used_route = client._post_with_failover(
                {"messages": [{"role": "user", "content": "ping"}]},
                stream=False,
                timeout=12,
            )

        self.assertIs(response, fake_response)
        self.assertEqual(used_model, "gpt-5.4")
        self.assertEqual(used_route, "cliproxyapi_primary")
        self.assertEqual(
            [call.args[0] for call in mock_post.call_args_list],
            [
                "http://127.0.0.1:8317/v1/chat/completions",
                "http://127.0.0.1:8317/v1/chat/completions",
                "http://127.0.0.1:8317/v1/chat/completions",
                "http://127.0.0.1:8317/v1/chat/completions",
                "http://127.0.0.1:8317/v1/chat/completions",
                "http://127.0.0.1:8317/v1/chat/completions",
            ],
        )
        self.assertEqual(
            [call.kwargs["json"]["model"] for call in mock_post.call_args_list],
            ["gpt-5.4", "gpt-5.4", "gpt-5.4", "gpt-5.4", "gpt-5.4", "gpt-5.4"],
        )

    def test_chat_includes_reasoning_effort_when_configured(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(
                os.environ,
                {
                    **self._env(),
                    "AI_REASONING_EFFORT": "xhigh",
                },
                clear=True,
            ),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            client.chat([{"role": "user", "content": "ping"}], stream=False)

        self.assertEqual(mock_post.call_args.kwargs["json"]["reasoning_effort"], "xhigh")

    def test_non_streaming_chat_uses_long_timeout_for_slow_large_prompts(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            client.chat([{"role": "user", "content": "ping"}], stream=False)

        self.assertEqual(llm_client.SYNC_REQUEST_TIMEOUT_SECONDS, 1200)
        self.assertEqual(mock_post.call_args.kwargs["timeout"], 1200)

    def test_chat_includes_priority_service_tier_for_supported_gpt_proxy_model(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }
        user_provider = {
            "route": "custom",
            "name": "Local GPT Proxy",
            "type": "openai-compatible",
            "base_url": "http://127.0.0.1:8317/v1",
            "api_key": "custom-key",
            "model": "gpt-5.5",
            "models": ["gpt-5.5", "gpt-5.4", "deepseek-v4-pro"],
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=[user_provider], create=True),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=user_provider),
            patch.dict(
                os.environ,
                {
                    **self._env(),
                    "AI_REASONING_EFFORT": "xhigh",
                },
                clear=True,
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            result = client.chat(
                [{"role": "user", "content": "ping"}],
                stream=False,
                model="gpt-5.5",
                provider_route="custom",
                service_tier="priority",
            )

        used_request = mock_post.call_args.kwargs["json"]
        self.assertEqual(used_request["service_tier"], "priority")
        self.assertEqual(result["service_tier"], "priority")

    def test_chat_omits_priority_service_tier_for_unsupported_model(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }
        user_provider = {
            "route": "deepseek",
            "name": "DeepSeek",
            "type": "openai-compatible",
            "base_url": "https://api.deepseek.com/v1",
            "api_key": "deepseek-key",
            "model": "deepseek-v4-pro",
            "models": ["deepseek-v4-pro"],
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=[user_provider], create=True),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=user_provider),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            result = client.chat(
                [{"role": "user", "content": "ping"}],
                stream=False,
                model="deepseek-v4-pro",
                provider_route="deepseek",
                service_tier="priority",
            )

        used_request = mock_post.call_args.kwargs["json"]
        self.assertNotIn("service_tier", used_request)
        self.assertIsNone(result["service_tier"])

    def test_chat_omits_reasoning_effort_when_model_lacks_support(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }
        models = [
            {"id": "gpt-5.2", "supported_parameters": ["reasoning_effort", "max_tokens"]},
            {"id": "gpt-5.1", "supported_parameters": ["max_tokens", "temperature"]},
        ]

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(
                os.environ,
                {
                    **self._env(),
                    "AI_REASONING_EFFORT": "xhigh",
                },
                clear=True,
            ),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(models),
            ),
            patch.object(
                llm_client.requests,
                "post",
                return_value=fake_response,
            ) as mock_post,
        ):
            client = llm_client.LLMClient()
            result_payload = client._post_with_failover(
                {"model": "gpt-5.1", "reasoning_effort": "xhigh", "messages": [{"role": "user", "content": "ping"}]},
                stream=False,
                timeout=12,
                requested_model="gpt-5.1",
            )

            used_request = mock_post.call_args.kwargs["json"]
            self.assertNotIn("reasoning_effort", used_request)
            self.assertEqual(result_payload[1], "gpt-5.1")

    def test_chat_includes_reasoning_effort_when_model_supports_it(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }
        models = [
            {"id": "gpt-5.2", "supported_parameters": ["reasoning_effort", "max_tokens"]},
            {"id": "gpt-5.1", "supported_parameters": ["max_tokens", "temperature"]},
        ]

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(
                os.environ,
                {
                    **self._env(),
                    "AI_REASONING_EFFORT": "xhigh",
                },
                clear=True,
            ),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(models),
            ),
            patch.object(
                llm_client.requests,
                "post",
                return_value=fake_response,
            ) as mock_post,
        ):
            client = llm_client.LLMClient()
            result_payload = client._post_with_failover(
                {"model": "gpt-5.2", "reasoning_effort": "xhigh", "messages": [{"role": "user", "content": "ping"}]},
                stream=False,
                timeout=12,
                requested_model="gpt-5.2",
            )

            used_request = mock_post.call_args.kwargs["json"]
        self.assertEqual(used_request["reasoning_effort"], "xhigh")
        self.assertEqual(result_payload[1], "gpt-5.2")

    def test_chat_maps_max_reasoning_to_xhigh_for_gpt_models(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(
                os.environ,
                {
                    **self._env(),
                    "AI_REASONING_EFFORT": "max",
                },
                clear=True,
            ),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response([
                    {"id": "gpt-5.2", "supported_parameters": ["reasoning_effort", "max_tokens"]},
                ]),
            ),
            patch.object(
                llm_client.requests,
                "post",
                return_value=fake_response,
            ) as mock_post,
        ):
            client = llm_client.LLMClient()
            client.chat([{"role": "user", "content": "ping"}], stream=False)

        used_request = mock_post.call_args.kwargs["json"]
        self.assertEqual(used_request["reasoning_effort"], "xhigh")

    def test_chat_maps_deepseek_v4_reasoning_to_official_thinking_payload(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done", "reasoning_content": "thought"}}],
            "usage": {},
        }
        deepseek_provider = {
            "route": "deepseek",
            "name": "DeepSeek",
            "type": "openai-compatible",
            "base_url": "https://api.deepseek.com/v1",
            "api_key": "deepseek-key",
            "model": "deepseek-v4-pro",
            "models": ["deepseek-v4-pro"],
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=[deepseek_provider], create=True),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(
                os.environ,
                {
                    **self._env(),
                    "AI_REASONING_EFFORT": "xhigh",
                },
                clear=True,
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            result = client.chat([{"role": "user", "content": "ping"}], stream=False)

        used_request = mock_post.call_args.kwargs["json"]
        self.assertEqual(used_request["reasoning_effort"], "max")
        self.assertEqual(used_request["thinking"], {"type": "enabled"})
        self.assertEqual(result["reasoning_effort"], "max")

    def test_chat_maps_deepseek_flash_to_official_thinking_payload(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done", "reasoning_content": "thought"}}],
            "usage": {},
        }
        deepseek_provider = {
            "route": "DeepSeek",
            "name": "DeepSeek",
            "type": "openai-compatible",
            "base_url": "https://api.deepseek.com",
            "api_key": "deepseek-key",
            "model": "deepseek-flash",
            "models": ["deepseek-flash"],
        }
        model_parameter_config = {
            "sampling_defaults": {"temperature": 1, "top_p": 0.95, "top_k": 20},
            "model_profiles": {
                "deepseek-flash": {
                    "omit_parameters": [
                        "temperature",
                        "top_p",
                        "top_k",
                        "presence_penalty",
                        "frequency_penalty",
                    ],
                    "extra": {"thinking": {"type": "enabled"}},
                    "reasoning_tiers": ["high", "max"],
                    "reasoning_aliases": {"xhigh": "max"},
                }
            },
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(
                llm_client.user_config,
                "get_model_parameter_config",
                return_value=model_parameter_config,
                create=True,
            ),
            patch.object(
                llm_client.user_config,
                "get_provider_chain_config",
                return_value=[deepseek_provider],
                create=True,
            ),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.object(llm_client.requests, "get", return_value=self._models_response([])),
            patch.dict(os.environ, {**self._env(), "AI_REASONING_EFFORT": "xhigh"}, clear=True),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            result = client.chat([{"role": "user", "content": "ping"}], stream=False)

        used_request = mock_post.call_args.kwargs["json"]
        self.assertEqual(used_request["thinking"], {"type": "enabled"})
        for omitted in ("temperature", "top_p", "top_k", "presence_penalty", "frequency_penalty"):
            self.assertNotIn(omitted, used_request)
        self.assertEqual(used_request["reasoning_effort"], "max")
        self.assertEqual(result["reasoning_effort"], "max")

    def test_current_deepseek_flash_name_is_recognized_as_deepseek_v4(self):
        client = llm_client.LLMClient.__new__(llm_client.LLMClient)
        deepseek_provider = {"route": "DeepSeek", "name": "DeepSeek"}
        custom_provider = {"route": "custom", "name": "wintop"}

        # The current official name must be recognized for any provider.
        for provider in (deepseek_provider, custom_provider):
            for model in (
                "deepseek-flash",
                "DeepSeek-Flash",
                "deepseek-flash-vision-exp",
                "deepseek-ai/deepseek-flash",
            ):
                self.assertTrue(client._is_deepseek_v4_model(provider, model), model)

        # The legacy prefix still resolves for DeepSeek-hosted providers only.
        self.assertTrue(client._is_deepseek_v4_model(deepseek_provider, "deepseek-flash-0731"))
        self.assertTrue(client._is_deepseek_v4_model(deepseek_provider, "deepseek-v4-pro"))
        self.assertFalse(client._is_deepseek_v4_model(custom_provider, "deepseek-chat"))
        self.assertFalse(client._is_deepseek_v4_model(deepseek_provider, "deepseek-chat"))
        self.assertFalse(client._is_deepseek_v4_model(deepseek_provider, "glm-5.3-flash"))
        self.assertFalse(client._is_deepseek_v4_model(deepseek_provider, "gpt-5.2"))

    def test_reasoning_effort_is_resolved_from_configured_tiers(self):
        client = llm_client.LLMClient.__new__(llm_client.LLMClient)
        client.model_parameter_config = {
            "model_profiles": {
                "aliased-*": {
                    "reasoning_tiers": ["high", "max"],
                    "reasoning_aliases": {"xhigh": "max"},
                },
                "narrow-*": {"reasoning_tiers": ["high", "max"]},
                "wide-*": {"reasoning_tiers": ["low", "medium", "high", "xhigh"]},
            }
        }
        provider = {"route": "custom", "name": "wintop"}

        # An explicit alias wins over clamping.
        self.assertEqual(
            client._normalize_reasoning_effort_for_model(provider, "aliased-1", "xhigh"),
            "max",
        )
        # A level the model offers is kept as-is.
        self.assertEqual(
            client._normalize_reasoning_effort_for_model(provider, "narrow-1", "max"),
            "max",
        )
        # An unsupported level degrades to the nearest lower offered level.
        self.assertEqual(
            client._normalize_reasoning_effort_for_model(provider, "narrow-1", "medium"),
            "high",
        )
        # A level below the whole list cannot degrade further, so it floors.
        self.assertEqual(
            client._normalize_reasoning_effort_for_model(provider, "narrow-1", "low"),
            "high",
        )
        # An unknown level falls back to the first offered level.
        self.assertEqual(
            client._normalize_reasoning_effort_for_model(provider, "narrow-1", "banana"),
            "high",
        )
        # Unknown models use the documented default tiers.
        self.assertEqual(
            client._normalize_reasoning_effort_for_model(provider, "unknown-model", "max"),
            "xhigh",
        )
        self.assertEqual(
            client._normalize_reasoning_effort_for_model(provider, "wide-1", "high"),
            "high",
        )

    def test_reasoning_tiers_fall_back_when_profile_is_missing_or_empty(self):
        client = llm_client.LLMClient.__new__(llm_client.LLMClient)
        client.model_parameter_config = {
            "model_profiles": {"empty-*": {"reasoning_tiers": []}}
        }
        provider = {"route": "custom", "name": "wintop"}

        self.assertEqual(
            client._reasoning_tiers_for_model("nothing-matches"),
            list(llm_client.user_config.DEFAULT_REASONING_TIERS),
        )
        self.assertEqual(
            client._reasoning_tiers_for_model("empty-1"),
            list(llm_client.user_config.DEFAULT_REASONING_TIERS),
        )
        self.assertEqual(
            client._clamp_reasoning_effort_to_tiers("high", []),
            "high",
        )

    def test_chat_maps_qwen38_high_reasoning_to_xhigh(self):
        client = self._make_client()
        client.providers = [
            {
                "route": "custom",
                "name": "wintop",
                "type": "openai-compatible",
                "base_url": "http://10.32.6.192:30000/v1",
                "model": "Qwen3.8-27B",
                "models": ["Qwen3.8-27B"],
                "headers": {},
                "model_capabilities": {"Qwen3.8-27B": None},
            },
        ]
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }

        with patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post:
            result = client.chat(
                [{"role": "user", "content": "ping"}],
                stream=False,
                model="Qwen3.8-27B",
                provider_route="custom",
                reasoning_effort="high",
            )

        self.assertEqual(mock_post.call_args.kwargs["json"]["reasoning_effort"], "xhigh")
        self.assertEqual(result["reasoning_effort"], "xhigh")

    def test_qwen38_uses_official_thinking_sampling_defaults(self):
        client = self._make_client()
        provider = {
            "route": "custom",
            "name": "wintop",
            "type": "openai-compatible",
        }

        adapted = client._apply_provider_payload_overrides(
            {
                "temperature": 0.6,
                "top_p": 0.7,
                "frequency_penalty": 0.5,
                "reasoning_effort": "xhigh",
            },
            provider,
            "Qwen3.8-27B",
        )

        self.assertEqual(adapted["temperature"], 1.0)
        self.assertEqual(adapted["top_p"], 0.95)
        self.assertEqual(adapted["top_k"], 20)
        self.assertEqual(adapted["presence_penalty"], 0.0)
        self.assertNotIn("frequency_penalty", adapted)
        self.assertEqual(
            adapted["chat_template_kwargs"],
            {"enable_thinking": True, "preserve_thinking": True},
        )

    def test_glm53_uses_official_sampling_and_bounded_output_defaults(self):
        client = self._make_client()
        provider = {
            "route": "glm53_local",
            "name": "wintop GLM-5.3-Flash",
            "type": "openai-compatible",
            "base_url": "http://10.32.6.192:8012/v1",
        }

        adapted = client._apply_provider_payload_overrides(
            {
                "temperature": 0.6,
                "top_p": 0.7,
                "frequency_penalty": 0.5,
                "reasoning_effort": "xhigh",
            },
            provider,
            "GLM-5.3-Flash-EXL3-4bpw",
        )

        self.assertEqual(adapted["temperature"], 1.0)
        self.assertEqual(adapted["top_p"], 0.95)
        self.assertNotIn("frequency_penalty", adapted)
        self.assertEqual(adapted["reasoning_effort"], "high")
        self.assertEqual(adapted["max_tokens"], 32768)

    def test_chat_uses_versioned_deepseek_v4_server_sampling_defaults(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done", "reasoning_content": "thought"}}],
            "usage": {},
        }
        deepseek_provider = {
            "route": "custom",
            "name": "wintop",
            "type": "openai-compatible",
            "base_url": "http://wintop.example/v1",
            "api_key": "custom-key",
            "model": "DeepSeek-V4-Flash-0731",
            "models": ["DeepSeek-V4-Flash-0731"],
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=[deepseek_provider], create=True),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            result = client.chat([{"role": "user", "content": "ping"}], stream=False)

        used_request = mock_post.call_args.kwargs["json"]
        self.assertEqual(used_request["model"], "DeepSeek-V4-Flash-0731")
        self.assertEqual(used_request["reasoning_effort"], "high")
        self.assertEqual(used_request["thinking"], {"type": "enabled"})
        self.assertNotIn("temperature", used_request)
        self.assertNotIn("top_p", used_request)
        self.assertNotIn("frequency_penalty", used_request)
        self.assertEqual(result["reasoning_effort"], "high")

    def test_versioned_deepseek_v4_matching_is_exact(self):
        client = llm_client.LLMClient.__new__(llm_client.LLMClient)
        custom_provider = {"route": "custom", "name": "wintop"}

        self.assertTrue(
            client._is_deepseek_v4_model(custom_provider, "DeepSeek-V4-Flash-0731")
        )
        self.assertTrue(
            client._is_deepseek_v4_model(
                custom_provider,
                "deepseek-ai/DeepSeek-V4-Flash-0731",
            )
        )
        self.assertFalse(
            client._is_deepseek_v4_model(custom_provider, "DeepSeek-V4-Flash-07310")
        )

    def test_chat_uses_generic_json_sampling_for_non_target_models(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(llm_client.requests, "get", return_value=self._models_response(["gpt-5.2"])),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            client.chat([{"role": "user", "content": "ping"}], stream=False)

        used_request = mock_post.call_args.kwargs["json"]
        self.assertEqual(used_request["temperature"], 1.0)
        self.assertEqual(used_request["top_p"], 0.95)
        self.assertEqual(used_request["top_k"], 20)

    def test_chat_uses_json_sampling_defaults_for_ordinary_models(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(llm_client.user_config, "get_provider_chain_config", return_value=[]),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.object(llm_client.requests, "get", return_value=self._models_response(["gpt-5.2"])),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            client.chat([{"role": "user", "content": "ping"}], stream=False)

        used_request = mock_post.call_args.kwargs["json"]
        self.assertEqual(used_request["temperature"], 1.0)
        self.assertEqual(used_request["top_p"], 0.95)
        self.assertEqual(used_request["top_k"], 20)

    def test_chat_does_not_send_default_output_token_limit(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response([
                    {"id": "gpt-5.2", "supported_parameters": ["reasoning_effort", "max_tokens"]},
                ]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            client.chat([{"role": "user", "content": "ping"}], stream=False)

        used_request = mock_post.call_args.kwargs["json"]
        self.assertNotIn("max_tokens", used_request)
        self.assertNotIn("max_completion_tokens", used_request)

    def test_chat_maps_siliconflow_deepseek_reasoning_effort_to_thinking_controls(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done", "reasoning_content": "thought"}}],
            "usage": {},
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(
                os.environ,
                {
                    **self._env(),
                    "AI_REASONING_EFFORT": "xhigh",
                },
                clear=True,
            ),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(
                llm_client.requests,
                "post",
                return_value=fake_response,
            ) as mock_post,
        ):
            client = llm_client.LLMClient()
            response, used_model, used_route = client._post_with_failover(
                {
                    "model": "Pro/deepseek-ai/DeepSeek-V3.2",
                    "reasoning_effort": "xhigh",
                    "messages": [{"role": "user", "content": "ping"}],
                },
                stream=False,
                timeout=12,
                requested_model="Pro/deepseek-ai/DeepSeek-V3.2",
            )

        self.assertIs(response, fake_response)
        self.assertEqual(used_model, "Pro/deepseek-ai/DeepSeek-V3.2")
        self.assertEqual(used_route, "siliconflow_fallback")
        used_request = mock_post.call_args.kwargs["json"]
        self.assertTrue(used_request["enable_thinking"])
        self.assertEqual(used_request["thinking_budget"], 8192)
        self.assertNotIn("reasoning_effort", used_request)

    def test_chat_maps_siliconflow_deepseek_medium_reasoning_effort_to_2048_budget(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(
                os.environ,
                {
                    **self._env(),
                    "AI_REASONING_EFFORT": "medium",
                },
                clear=True,
            ),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(
                llm_client.requests,
                "post",
                return_value=fake_response,
            ) as mock_post,
        ):
            client = llm_client.LLMClient()
            client._post_with_failover(
                {
                    "model": "deepseek-ai/DeepSeek-V3.2",
                    "reasoning_effort": "medium",
                    "messages": [{"role": "user", "content": "ping"}],
                },
                stream=False,
                timeout=12,
                requested_model="deepseek-ai/DeepSeek-V3.2",
            )

        used_request = mock_post.call_args.kwargs["json"]
        self.assertEqual(used_request["thinking_budget"], 2048)
        self.assertTrue(used_request["enable_thinking"])
        self.assertNotIn("reasoning_effort", used_request)

    def test_chat_defaults_reasoning_effort_to_medium(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {},
        }

        env = self._env()
        env.pop("AI_REASONING_EFFORT", None)

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, env, clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            client.chat([{"role": "user", "content": "ping"}], stream=False)

        self.assertEqual(mock_post.call_args.kwargs["json"]["reasoning_effort"], "medium")

    def test_streaming_chat_uses_small_iter_lines_chunk_size(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.iter_lines.return_value = [
            b'data: {"choices":[{"delta":{"content":"A"}}]}',
            b'data: [DONE]',
        ]

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            result = client.chat(
                [{"role": "user", "content": "ping"}],
                stream=True,
                print_callback=lambda *_: None,
            )

        self.assertEqual(result["content"], "A")
        fake_response.iter_lines.assert_called_once_with(chunk_size=1)

    def test_streaming_chat_uses_ten_minute_read_timeout(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.iter_lines.return_value = [
            b'data: {"choices":[{"delta":{"content":"A"}}]}',
            b'data: [DONE]',
        ]

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
        ):
            client = llm_client.LLMClient()
            client.chat(
                [{"role": "user", "content": "ping"}],
                stream=True,
                print_callback=lambda *_: None,
            )

        self.assertEqual(mock_post.call_args.kwargs["timeout"], 600)

    def test_streaming_chat_emits_selected_model_metadata_before_content(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.iter_lines.return_value = [
            b'data: {"choices":[{"delta":{"content":"A"}}]}',
            b'data: [DONE]',
        ]
        events = []

        def capture_event(tag, content):
            events.append((tag, content))

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(
                llm_client.requests,
                "post",
                side_effect=[llm_client.requests.RequestException("primary failed"), fake_response],
            ),
        ):
            client = llm_client.LLMClient()
            result = client.chat(
                [{"role": "user", "content": "ping"}],
                stream=True,
                print_callback=capture_event,
            )

        self.assertEqual(result["model"], "secondary-chat-model")
        self.assertEqual(result["provider_route"], "cliproxyapi_secondary")
        self.assertGreaterEqual(len(events), 3)
        self.assertEqual(
            events[0],
            (
                "metadata",
                {
                    "model": "secondary-chat-model",
                    "provider_route": "cliproxyapi_secondary",
                    "requested_model": "gpt-5.2",
                    "requested_provider_route": "cliproxyapi_primary",
                    "fallback_used": True,
                    "reasoning_effort": "medium",
                },
            ),
        )
        self.assertEqual(events[1], ("content", "A"))
        self.assertEqual(events[2], ("done", ""))

    def test_streaming_chat_without_callback_does_not_print_metadata_event(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.iter_lines.return_value = [
            b'data: {"choices":[{"delta":{"content":"A"}}]}',
            b'data: [DONE]',
        ]
        stdout = io.StringIO()

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
            redirect_stdout(stdout),
        ):
            client = llm_client.LLMClient()
            client.chat(
                [{"role": "user", "content": "ping"}],
                stream=True,
                print_callback=None,
            )

        output = stdout.getvalue()
        self.assertIn('STREAM_CONTENT:"A"', output)
        self.assertNotIn("STREAM_METADATA:", output)

    def test_sync_chat_records_completed_call_with_session_recorder(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "choices": [{"message": {"content": "done"}}],
            "usage": {
                "prompt_tokens": 12,
                "completion_tokens": 4,
                "total_tokens": 16,
                "prompt_tokens_details": {"cached_tokens": 5},
                "completion_tokens_details": {"reasoning_tokens": 2},
                "provider_extra": {"kept": True},
            },
            "system_fingerprint": "fp-sync",
        }
        recorder = Mock()

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
            patch.object(llm_client, "SessionRecorder", return_value=recorder),
        ):
            client = llm_client.LLMClient()
            result = client.chat(
                [{"role": "user", "content": "ping"}],
                stream=False,
                source="chat",
                entrypoint="src/scripts/run_prompt.py",
            )

        self.assertEqual(result["content"], "done")
        recorder.record_request_started.assert_called_once()
        recorder.record_message_snapshot.assert_called_once()
        recorder.record_request_completed.assert_called_once()
        recorder.record_token_count.assert_called_once()
        started_kwargs = recorder.record_request_started.call_args.kwargs
        self.assertEqual(started_kwargs["metadata"]["sent_context_message_count"], 1)
        self.assertEqual(started_kwargs["metadata"]["stable_prefix_message_count"], 0)
        self.assertIn("full_prompt_hash", started_kwargs["metadata"])
        self.assertIn("stable_prefix_hash", started_kwargs["metadata"])
        completed_kwargs = recorder.record_request_completed.call_args.kwargs
        self.assertEqual(completed_kwargs["usage"]["total_tokens"], 16)
        self.assertEqual(completed_kwargs["usage"]["prompt_tokens_details"]["cached_tokens"], 5)
        self.assertEqual(completed_kwargs["response"]["system_fingerprint"], "fp-sync")
        self.assertEqual(completed_kwargs["model"], "gpt-5.2")
        self.assertEqual(completed_kwargs["provider_route"], "cliproxyapi_primary")
        self.assertFalse(completed_kwargs["fallback_used"])
        self.assertIsNone(completed_kwargs["first_token_latency"])
        self.assertIsNone(result["first_token_latency"])
        sent_payload = mock_post.call_args.kwargs["json"]
        self.assertNotIn("prompt_cache_key", sent_payload)
        self.assertNotIn("prompt_cache_retention", sent_payload)
        self.assertNotIn("cache_control", sent_payload)

    def test_streaming_chat_records_completed_call_with_session_recorder(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.iter_lines.return_value = [
            b'data: {"id":"chunk-1","choices":[{"delta":{"content":"A"}}],"usage":null,"system_fingerprint":"fp-stream"}',
            b'data: {"id":"chunk-2","choices":[{"delta":{},"finish_reason":"stop"}],"usage":null}',
            b'data: {"id":"chunk-3","choices":[],"usage":{"prompt_tokens":8,"completion_tokens":2,"total_tokens":10,"prompt_tokens_details":{"cached_tokens":3},"completion_tokens_details":{"reasoning_tokens":1}}}',
            b'data: {"id":"chunk-4","choices":[],"usage":null}',
            b'data: [DONE]',
        ]
        recorder = Mock()

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response) as mock_post,
            patch.object(llm_client, "SessionRecorder", return_value=recorder),
        ):
            client = llm_client.LLMClient()
            result = client.chat(
                [{"role": "user", "content": "ping"}],
                stream=True,
                print_callback=lambda *_: None,
                source="chat",
                entrypoint="src/scripts/run_prompt.py",
            )

        self.assertEqual(result["content"], "A")
        self.assertEqual(result["stream_completed"], True)
        self.assertEqual(result["stream_terminal_event"], "done")
        self.assertEqual(result["finish_reason"], "stop")
        self.assertEqual(
            mock_post.call_args.kwargs["json"]["stream_options"],
            {"include_usage": True},
        )
        recorder.record_request_started.assert_called_once()
        recorder.record_message_snapshot.assert_called_once()
        recorder.record_request_completed.assert_called_once()
        recorder.record_token_count.assert_called_once()
        recorder.record_response_chunk.assert_any_call(
            call_id=recorder.record_request_completed.call_args.kwargs["call_id"],
            chunk={
                "id": "chunk-1",
                "choices": [{"delta": {"content": "A"}}],
                "usage": None,
                "system_fingerprint": "fp-stream",
            },
        )
        completed_kwargs = recorder.record_request_completed.call_args.kwargs
        self.assertEqual(completed_kwargs["usage"]["total_tokens"], 10)
        self.assertEqual(completed_kwargs["usage"]["prompt_tokens_details"]["cached_tokens"], 3)
        self.assertEqual(completed_kwargs["usage"]["completion_tokens_details"]["reasoning_tokens"], 1)
        self.assertEqual(completed_kwargs["content"], "A")
        self.assertIsNotNone(completed_kwargs["first_token_latency"])
        self.assertIsNotNone(result["first_token_latency"])

    def test_streaming_chat_accepts_stop_finish_reason_without_done_sentinel(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.iter_lines.return_value = [
            b'data: {"id":"chunk-1","choices":[{"delta":{"content":"complete"}}]}',
            b'data: {"id":"chunk-2","choices":[{"delta":{},"finish_reason":"stop"}]}',
        ]
        recorder = Mock()

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response),
            patch.object(llm_client, "SessionRecorder", return_value=recorder),
        ):
            client = llm_client.LLMClient()
            result = client.chat(
                [{"role": "user", "content": "ping"}],
                stream=True,
                print_callback=lambda *_: None,
                source="chat",
                entrypoint="src/scripts/run_prompt.py",
            )

        self.assertEqual(result["content"], "complete")
        self.assertTrue(result["stream_completed"])
        self.assertEqual(result["stream_terminal_event"], "finish_reason")
        self.assertEqual(result["finish_reason"], "stop")
        recorder.record_request_completed.assert_called_once()
        recorder.record_request_failed.assert_not_called()

    def test_streaming_chat_marks_stream_without_terminal_event_as_failed(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.iter_lines.return_value = [
            b'data: {"id":"chunk-1","choices":[{"delta":{"content":"partial"}}]}',
        ]
        recorder = Mock()

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response),
            patch.object(llm_client, "SessionRecorder", return_value=recorder),
        ):
            client = llm_client.LLMClient()
            with self.assertRaises(llm_client.StreamIncompleteError):
                client.chat(
                    [{"role": "user", "content": "ping"}],
                    stream=True,
                    print_callback=lambda *_: None,
                    source="chat",
                    entrypoint="src/scripts/run_prompt.py",
                )

        recorder.record_request_completed.assert_not_called()
        recorder.record_token_count.assert_not_called()
        recorder.record_request_failed.assert_called_once()
        failed_kwargs = recorder.record_request_failed.call_args.kwargs
        self.assertIn("terminal event", str(failed_kwargs["error"]))

    def test_streaming_chat_marks_length_finish_reason_as_failed(self):
        fake_response = Mock()
        fake_response.raise_for_status.return_value = None
        fake_response.iter_lines.return_value = [
            b'data: {"id":"chunk-1","choices":[{"delta":{"content":"partial"}}]}',
            b'data: {"id":"chunk-2","choices":[{"delta":{},"finish_reason":"length"}]}',
            b'data: [DONE]',
        ]
        recorder = Mock()

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(llm_client.requests, "post", return_value=fake_response),
            patch.object(llm_client, "SessionRecorder", return_value=recorder),
        ):
            client = llm_client.LLMClient()
            with self.assertRaises(llm_client.StreamIncompleteError):
                client.chat(
                    [{"role": "user", "content": "ping"}],
                    stream=True,
                    print_callback=lambda *_: None,
                    source="chat",
                    entrypoint="src/scripts/run_prompt.py",
                )

        recorder.record_request_completed.assert_not_called()
        recorder.record_request_failed.assert_called_once()
        failed_kwargs = recorder.record_request_failed.call_args.kwargs
        self.assertIn("finish_reason=length", str(failed_kwargs["error"]))

    def test_sync_chat_records_failed_call_with_session_recorder(self):
        recorder = Mock()

        with (
            patch.object(llm_client.Config, "load_env", return_value=None),
            patch.object(llm_client.user_config, "get_active_provider_config", return_value=None),
            patch.dict(os.environ, self._env(), clear=True),
            patch.object(
                llm_client.requests,
                "get",
                return_value=self._models_response(["gpt-5.2", "gpt-5.1", "gpt-5"]),
            ),
            patch.object(
                llm_client.requests,
                "post",
                side_effect=llm_client.requests.RequestException("network down"),
            ),
            patch.object(llm_client, "SessionRecorder", return_value=recorder),
        ):
            client = llm_client.LLMClient()
            with self.assertRaises(llm_client.requests.RequestException):
                client.chat(
                    [{"role": "user", "content": "ping"}],
                    stream=False,
                    source="chat",
                    entrypoint="src/scripts/run_prompt.py",
                )

        recorder.record_request_started.assert_called_once()
        recorder.record_request_failed.assert_called_once()
        failed_kwargs = recorder.record_request_failed.call_args.kwargs
        self.assertIn("network down", str(failed_kwargs["error"]))


if __name__ == "__main__":
    unittest.main()
