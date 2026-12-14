"""Shared token-budget resolution and deterministic row selection helpers."""

from __future__ import annotations

import json
import math
from collections.abc import Callable, Iterable
from typing import Any


def estimate_tokens(text: str, tokenizer: Callable[[str], int] | None = None) -> int:
    """Estimate tokens conservatively for text sent to a model."""
    if tokenizer is not None:
        try:
            return max(1, int(tokenizer(text)))
        except (TypeError, ValueError, RuntimeError):
            pass

    return max(1, math.ceil(len(str(text)) / 3))


def estimate_message_tokens(messages: list[dict]) -> int:
    """Use the same complete-message estimate at planning and transport boundaries."""
    return estimate_tokens(json.dumps(messages, ensure_ascii=False, separators=(",", ":")))


# Only used when the actual route/model supplies neither an input nor a context limit.
VANTAGE_RECOMMENDED_CONTEXT_TOKENS = 250_000
DEFAULT_OUTPUT_RESERVE_TOKENS = 32_768
DEFAULT_PROTOCOL_OVERHEAD_TOKENS = 2_048


def resolve_prompt_budget(
    *,
    context_window_tokens: int | None = None,
    max_input_tokens: int | None = None,
    output_reserve_tokens: int | None = None,
    max_output_tokens: int | None = None,
    protocol_overhead_tokens: int = DEFAULT_PROTOCOL_OVERHEAD_TOKENS,
) -> dict[str, Any]:
    """Calculate the same usable input allowance for planning, sending and reporting."""
    context = context_window_tokens
    recommendation = context is None and max_input_tokens is None
    if recommendation:
        context = VANTAGE_RECOMMENDED_CONTEXT_TOKENS
    reserve = output_reserve_tokens
    if reserve is None:
        reserve = DEFAULT_OUTPUT_RESERVE_TOKENS
        if context is not None:
            reserve = min(reserve, max(1, context // 4))
    if max_output_tokens is not None:
        reserve = min(reserve, max_output_tokens)
    # A dedicated input limit already excludes the output window. Never subtract
    # the reply from it; also obey the combined window if the service exposes both.
    usable = [max_input_tokens] if max_input_tokens is not None else []
    if context is not None:
        usable.append(context - reserve)
    return {
        "context_window_tokens": context_window_tokens,
        "ceiling_tokens": context if context is not None else max_input_tokens,
        "output_reserve_tokens": reserve,
        "protocol_overhead_tokens": protocol_overhead_tokens,
        "input_budget_tokens": max(0, min(usable) - protocol_overhead_tokens),
        "source": "vantage_recommendation" if recommendation else "provider_model",
    }


def select_rows_by_budget(
    rows: Iterable[dict[str, Any]],
    *,
    budget_tokens: int,
    tokenizer: Callable[[str], int] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Select complete rows in priority/date order without exceeding a budget."""
    candidates = []
    for index, row in enumerate(rows):
        candidate = dict(row)
        priority = candidate.pop("priority", 1_000_000)
        date_value = str(candidate.get("date") or candidate.get("日期") or "")
        serialized = json.dumps(candidate, ensure_ascii=False, separators=(",", ":"), default=str)
        candidates.append((int(priority), date_value, index, candidate, estimate_tokens(serialized, tokenizer)))

    candidates.sort(key=lambda item: (item[0], -_date_sort_key(item[1]), item[2]))
    remaining = max(0, int(budget_tokens))
    selected = []
    estimated_tokens = 0

    for _, _, _, candidate, row_tokens in candidates:
        if row_tokens > remaining:
            continue
        selected.append(candidate)
        remaining -= row_tokens
        estimated_tokens += row_tokens

    return selected, {
        "budget_tokens": max(0, int(budget_tokens)),
        "estimated_tokens": estimated_tokens,
        "included_row_count": len(selected),
        "omitted_row_count": len(candidates) - len(selected),
        "selection_strategy": "priority_then_newest_first",
    }


def _date_sort_key(value: str) -> int:
    """Provide a stable sortable value without making date parsing mandatory."""
    digits = "".join(char for char in value if char.isdigit())
    try:
        return int(digits or 0)
    except ValueError:
        return 0
