"""
Shared Gemini client with automatic multi-API-key rotation and model fallback.

Reads API keys from backend/.env (or environment variables):
  - GEMINI_API_KEY
  - GEMINI_API_KEY_2, GEMINI_API_KEY_3, ...
  - GEMINI_API_KEYS (optional comma-separated list)
"""
from __future__ import annotations

import logging
import os
import re
import threading
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv
from google import genai
from google.genai import types
from google.genai.errors import APIError

load_dotenv(Path(__file__).resolve().parent / ".env")

logger = logging.getLogger("samajh.gemini")

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
FALLBACK_MODELS = [
    m
    for m in dict.fromkeys(
        [DEFAULT_MODEL, "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.6-flash"]
    )
    if m
]

_KEY_LOCK = threading.Lock()
_ACTIVE_KEY_INDEX = 0
_CLIENTS: dict[str, genai.Client] = {}

_KEY_FAILOVER_CODES = {401, 403, 429}
_MODEL_FAILOVER_CODES = {404, 503}


def get_api_keys() -> list[str]:
    """Return all configured, non-empty Gemini API keys in priority order."""
    keys: list[str] = []

    multi = os.getenv("GEMINI_API_KEYS", "")
    if multi:
        keys.extend(part.strip() for part in multi.split(",") if part.strip())

    primary = os.getenv("GEMINI_API_KEY", "").strip()
    if primary:
        keys.append(primary)

    numbered: list[tuple[int, str]] = []
    for name, val in os.environ.items():
        match = re.fullmatch(r"GEMINI_API_KEY_(\d+)", name)
        if match and val.strip():
            numbered.append((int(match.group(1)), val.strip()))
    numbered.sort(key=lambda item: item[0])
    keys.extend(val for _, val in numbered)

    return list(dict.fromkeys(keys))


def _get_client_for_key(api_key: str, total_keys: int) -> genai.Client:
    with _KEY_LOCK:
        client = _CLIENTS.get(api_key)
        if client is None:
            # Fail fast on rate limits when backup keys are available so rotation is immediate.
            attempts = 1 if total_keys > 1 else 2
            client = genai.Client(
                api_key=api_key,
                http_options=types.HttpOptions(
                    retry_options=types.HttpRetryOptions(attempts=attempts)
                ),
            )
            _CLIENTS[api_key] = client
        return client


def get_active_client() -> genai.Client:
    """Return the currently active Gemini client, or raise RuntimeError if no keys exist."""
    keys = get_api_keys()
    if not keys:
        raise RuntimeError("GEMINI_API_KEY is not set. Add it to backend/.env")
    with _KEY_LOCK:
        idx = _ACTIVE_KEY_INDEX % len(keys)
    return _get_client_for_key(keys[idx], len(keys))


def _ordered_key_indices(total: int) -> list[int]:
    with _KEY_LOCK:
        start = _ACTIVE_KEY_INDEX % total
    return [(start + offset) % total for offset in range(total)]


def _advance_active_key(failed_idx: int, total: int) -> None:
    global _ACTIVE_KEY_INDEX
    with _KEY_LOCK:
        if (_ACTIVE_KEY_INDEX % total) == failed_idx and total > 1:
            _ACTIVE_KEY_INDEX = (failed_idx + 1) % total


def _candidate_models(model: Optional[str]) -> list[str]:
    if not model:
        return list(FALLBACK_MODELS)
    return [m for m in dict.fromkeys([model, *FALLBACK_MODELS]) if m]


def generate_with_fallback(
    contents: Any,
    config: Optional[types.GenerateContentConfig] = None,
    model: Optional[str] = None,
    *,
    retry_models_on_429: bool = True,
) -> Any:
    """Call Gemini synchronously, rotating across API keys on 429/auth errors and models on 404/503."""
    keys = get_api_keys()
    if not keys:
        raise RuntimeError("GEMINI_API_KEY is not set. Add it to backend/.env")

    last_exc: Optional[Exception] = None
    for model_name in _candidate_models(model):
        saw_rate_limit = False
        for key_idx in _ordered_key_indices(len(keys)):
            client = _get_client_for_key(keys[key_idx], len(keys))
            try:
                return client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
            except APIError as exc:
                last_exc = exc
                code = getattr(exc, "code", None)
                if code in _KEY_FAILOVER_CODES:
                    saw_rate_limit = True
                    logger.warning(
                        "API key #%d failed (%s) on %s; rotating key",
                        key_idx + 1,
                        code,
                        model_name,
                    )
                    _advance_active_key(key_idx, len(keys))
                    continue
                if code in _MODEL_FAILOVER_CODES:
                    logger.warning("Model %s unavailable (%s); trying fallback", model_name, code)
                    break
                raise
        if saw_rate_limit and not retry_models_on_429:
            break

    assert last_exc is not None
    raise last_exc


async def agenerate_with_fallback(
    contents: Any,
    config: Optional[types.GenerateContentConfig] = None,
    model: Optional[str] = None,
) -> Any:
    """Async version of generate_with_fallback for FastAPI async routes."""
    keys = get_api_keys()
    if not keys:
        raise RuntimeError("GEMINI_API_KEY is not set. Add it to backend/.env")

    last_exc: Optional[Exception] = None
    for model_name in _candidate_models(model):
        for key_idx in _ordered_key_indices(len(keys)):
            client = _get_client_for_key(keys[key_idx], len(keys))
            try:
                return await client.aio.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
            except APIError as exc:
                last_exc = exc
                code = getattr(exc, "code", None)
                if code in _KEY_FAILOVER_CODES:
                    logger.warning(
                        "API key #%d failed (%s) on %s; rotating key",
                        key_idx + 1,
                        code,
                        model_name,
                    )
                    _advance_active_key(key_idx, len(keys))
                    continue
                if code in _MODEL_FAILOVER_CODES:
                    logger.warning("Model %s unavailable (%s); trying fallback", model_name, code)
                    break
                raise

    assert last_exc is not None
    raise last_exc
