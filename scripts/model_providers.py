"""Studio's model catalog and bounded, direct provider transports.

Only process configuration can add an endpoint. The browser selects an ID.
No project setting, model reply or redirect can supply a destination.
"""

from dataclasses import dataclass
from http.client import HTTPConnection, HTTPException, HTTPSConnection
import json
import os
import re
import time
from urllib.parse import urlencode, urlsplit

if __package__:
    from . import cue_worker
else:
    import cue_worker


class ProviderError(Exception):
    """Safe to display. Never include keys, provider bodies or raw exceptions."""


@dataclass(frozen=True)
class _Provider:
    id: str
    name: str
    base: str
    env: str
    local: bool = False
    custom: bool = False


_PROVIDERS = (
    _Provider("lmstudio", "LM Studio", "http://127.0.0.1:1234/v1", "LM_STUDIO_API_KEY", True),
    _Provider("ollama", "Ollama", "http://127.0.0.1:11434/v1", "", True),
    _Provider("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "OPENROUTER_API_KEY"),
    _Provider("openai", "OpenAI", "https://api.openai.com/v1", "OPENAI_API_KEY"),
    _Provider("anthropic", "Anthropic", "https://api.anthropic.com/v1", "ANTHROPIC_API_KEY"),
    _Provider(
        "gemini",
        "Google Gemini",
        "https://generativelanguage.googleapis.com/v1beta",
        "GEMINI_API_KEY",
    ),
    _Provider("mistral", "Mistral", "https://api.mistral.ai/v1", "MISTRAL_API_KEY"),
    _Provider("groq", "Groq", "https://api.groq.com/openai/v1", "GROQ_API_KEY"),
    _Provider("xai", "xAI", "https://api.x.ai/v1", "XAI_API_KEY"),
    _Provider("deepseek", "DeepSeek", "https://api.deepseek.com/v1", "DEEPSEEK_API_KEY"),
    _Provider("together", "Together AI", "https://api.together.ai/v1", "TOGETHER_API_KEY"),
)
_MODEL_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,254}")
_CF_MODEL = re.compile(r"@cf/[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.+-]*")
_MAX_CATALOG = 8 * 1024 * 1024
_MAX_REPLY = 512 * 1024
_MAX_REQUEST = 1024 * 1024


def valid_model(provider, model):
    if not isinstance(model, str) or len(model) > 255:
        return False
    return bool(
        _CF_MODEL.fullmatch(model)
        or (provider != cue_worker.ID and _MODEL_ID.fullmatch(model))
    )


def _custom(identifier, name, base):
    if (
        not isinstance(identifier, str)
        or not re.fullmatch(r"[a-z][a-z0-9_]{0,31}", identifier)
        or not isinstance(name, str)
        or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9 ._()-]{0,47}", name)
        or not isinstance(base, str)
        or len(base) > 512
        or not re.fullmatch(
            r"https?://(?:[a-zA-Z0-9.-]+|\[::1\])(?::[0-9]+)?(?:/[\w.-]+)*/?",
            base,
            re.ASCII,
        )
    ):
        return None
    try:
        url = urlsplit(base)
        port = url.port
    except ValueError:
        return None
    if port == 0 or any(part in {".", ".."} for part in url.path.split("/")):
        return None
    local = url.hostname in {"127.0.0.1", "::1"}
    if url.scheme != "https" and not local:
        return None
    return _Provider(
        identifier,
        name,
        base.rstrip("/"),
        "OPEN_AMBILIGHT_" + identifier.upper() + "_API_KEY",
        local,
        True,
    )


def _catalog():
    entries = {p.id: p for p in _PROVIDERS}
    worker = _custom(cue_worker.ID, "Cloudflare Cue Worker", os.getenv(cue_worker.ENV))
    if worker and not worker.local and worker.base.startswith("https://"):
        entries[worker.id] = _Provider(worker.id, worker.name, worker.base, cue_worker.ENV)
    custom = _custom("custom", "Custom endpoint", os.getenv("OPEN_AMBILIGHT_CUSTOM_BASE_URL"))
    if custom:
        entries["custom"] = custom
    try:
        extras = json.loads(os.getenv("OPEN_AMBILIGHT_PROVIDERS_JSON", "[]"))
    except (ValueError, RecursionError):
        extras = []
    if isinstance(extras, list):
        for row in extras[:32]:
            if isinstance(row, dict) and set(row) == {"id", "name", "base"}:
                p = _custom(row["id"], row["name"], row["base"])
                if p and p.id not in ("custom", cue_worker.ID) and p.id not in entries:
                    entries[p.id] = p
    return entries


def endpoint_identity(provider: str) -> str:
    """Full private endpoint, including path, for detecting a configuration change."""
    entry = _catalog().get(provider)
    return entry.base if entry else ""


def providers() -> list[dict]:
    """Read metadata without making any requests, even for configured accounts."""
    return [
        {
            "id": p.id,
            "name": p.name,
            "local": p.local,
            "env": p.env,
            "configured": p.local or bool(os.getenv(p.env, "").strip()),
            # Even an administrator-controlled path may contain a service token.
            "base": (
                "Private launcher endpoint" if p.id == cue_worker.ID
                else urlsplit(p.base)._replace(path="").geturl() if p.custom
                else p.base
            ),
        }
        for p in _catalog().values()
    ]


def _account(provider, key, timeout):
    if not isinstance(provider, str) or provider not in (entries := _catalog()):
        raise ProviderError("Choose a recognized model provider.")
    if type(timeout) not in (int, float) or not 0 < timeout <= 150:
        raise ProviderError("Choose a provider timeout up to 150 seconds.")
    if not isinstance(key, str):
        raise ProviderError("Check the provider key.")
    p = entries[provider]
    if p.id == cue_worker.ID:
        if key:
            raise ProviderError("The cue worker uses only the launcher configuration.")
        return p, "", time.monotonic() + timeout
    key = key.strip() or (os.getenv(p.env, "").strip() if p.env else "")
    if not key and not p.local:
        raise ProviderError("Add a key for " + p.name + " first.")
    if key and not re.fullmatch(r"[!-~]{1,4096}", key):
        raise ProviderError("Check the provider key.")
    return p, key, time.monotonic() + timeout


def _remaining(deadline):
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise ProviderError("The provider timed out.")
    return seconds


def _headers(p, key, listing):
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if p.id == "anthropic":
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
    elif p.id == "gemini" and listing:
        headers["x-goog-api-key"] = key
    elif key:
        headers["Authorization"] = "Bearer " + key
    return headers


def _request(p, key, deadline, path, body=None):
    # http.client connects to exactly the configured host, with normal TLS
    # certificate and hostname verification. No proxy or redirect handling.
    endpoint = urlsplit(p.base)
    connection = HTTPSConnection if endpoint.scheme == "https" else HTTPConnection
    limit = _MAX_REPLY if body is not None else _MAX_CATALOG
    conn = connection(endpoint.hostname, endpoint.port, timeout=_remaining(deadline))
    try:
        encoded = None
        if body is not None:
            encoded = json.dumps(body, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
            if len(encoded) > _MAX_REQUEST:
                raise ProviderError("The model request is too large. Choose fewer cues.")
        conn.request(
            "POST" if body is not None else "GET",
            path,
            encoded,
            _headers(p, key, body is None),
        )
        if conn.sock:
            conn.sock.settimeout(_remaining(deadline))
        with conn.getresponse() as response:
            if response.status != 200:
                reason = {
                    400: "Check that the selected chat model accepts structured JSON.",
                    401: "Check the provider key.",
                    402: "Check your provider credit.",
                    403: "Check provider permissions.",
                    404: "Check the selected model and endpoint.",
                    429: "The provider is rate limiting requests.",
                }.get(response.status, "Check availability and try again.")
                raise ProviderError(f"{p.name} returned HTTP {response.status}. {reason}")
            declared = response.length
            if declared is not None and declared > limit:
                raise ProviderError("The provider response exceeds the size limit.")
            raw = bytearray()
            while len(raw) <= limit:
                wait = _remaining(deadline)
                if conn.sock:
                    conn.sock.settimeout(wait)
                chunk = response.read1(min(65536, limit + 1 - len(raw)))
                if not chunk:
                    break
                raw.extend(chunk)
            if len(raw) > limit:
                raise ProviderError("The provider response exceeds the size limit.")
            if declared is not None and len(raw) != declared:
                raise ProviderError("The provider response was cut short.")
            _remaining(deadline)
            return json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_fields)
    except TimeoutError:
        raise ProviderError(p.name + " timed out.") from None
    except (OSError, HTTPException):
        raise ProviderError("Cannot connect to " + p.name + ". Check the service and connection.") from None
    except (ValueError, TypeError, RecursionError):
        raise ProviderError(p.name + " returned unreadable JSON.") from None
    finally:
        conn.close()


def _listed(p, row):
    if not isinstance(row, dict):
        return None
    if p.id == "ollama":
        name = row.get("name") or row.get("model")
        if (
            row.get("remote_host")
            or row.get("remote_model")
            or (isinstance(name, str) and re.search(r"(?:^|[:/-])cloud(?:[:/.-]|$)", name, re.I))
        ):
            return None
        return name
    if p.id == "gemini":
        name = row.get("name")
        methods = row.get("supportedGenerationMethods", [])
        if isinstance(name, str) and isinstance(methods, list) and "generateContent" in methods:
            return name.removeprefix("models/")
        return None
    if row.get("type") in (
        "embedding",
        "embeddings",
        "image",
        "audio",
        "rerank",
        "transcription",
    ):
        return None
    if row.get("active") is False:
        return None
    caps = row.get("capabilities")
    if isinstance(caps, dict) and caps.get("completion_chat") is False:
        return None
    architecture = row.get("architecture")
    if isinstance(architecture, dict):
        output = architecture.get("output_modalities")
        if isinstance(output, list) and "text" not in output:
            return None
    return row.get("id")


def _models(p, key, deadline):
    if p.id == cue_worker.ID:
        packet = _request(p, "", deadline, urlsplit(p.base).path + "/health")
        if not isinstance(packet, dict) or packet.get("ok") is not True:
            raise ProviderError("The cue worker did not report ready.")
        # Classic exposes health, not a model catalog.
        return [cue_worker.DEFAULT_MODEL]
    path = urlsplit(p.base).path + "/models"
    params = {}
    if p.id == "ollama":
        path = "/api/tags"
    elif p.id == "gemini":
        params["pageSize"] = 1000
    elif p.id == "anthropic":
        params["limit"] = 1000
    ids = set()
    cursors = set()
    for _ in range(12):
        packet = _request(p, key, deadline, path + ("?" + urlencode(params) if params else ""))
        if isinstance(packet, list):
            rows = packet  # Together AI also serves a top-level array.
        elif isinstance(packet, dict):
            rows = packet.get("models" if p.id in ("gemini", "ollama") else "data")
        else:
            rows = None
        if not isinstance(rows, list):
            raise ProviderError(p.name + " returned an unreadable model list.")
        for row in rows:
            name = _listed(p, row)
            if (
                valid_model(p.id, name)
                and not (key and (name == key or len(key) >= 8 and key in name))
            ):
                ids.add(name)
            if len(ids) > 10000:
                raise ProviderError("The model catalog exceeds the size limit.")
        if p.id == "anthropic" and isinstance(packet, dict) and packet.get("has_more"):
            field, cursor = "after_id", packet.get("last_id")
        elif p.id == "gemini" and isinstance(packet, dict) and packet.get("nextPageToken"):
            field, cursor = "pageToken", packet["nextPageToken"]
        else:
            return sorted(ids, key=lambda s: (s.casefold(), s))
        if not isinstance(cursor, str) or not re.fullmatch(r"[ -~]{1,2048}", cursor) or cursor in cursors:
            raise ProviderError("The provider returned an invalid model page.")
        params[field] = cursor
        cursors.add(cursor)
    raise ProviderError("The model catalog contains too many pages.")


def models(provider: str, key: str = "", timeout: float = 8) -> list[str]:
    """Fetch fresh IDs without sending project data or generating a completion."""
    return _models(*_account(provider, key, timeout))


def _portable(schema):
    """Keep the object shape. Unsupported constraints remain in the instructions."""
    if isinstance(schema, list):
        return [_portable(v) for v in schema]
    if isinstance(schema, dict):
        out = {}
        for k, v in schema.items():
            if k in {"minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems"}:
                continue
            # Simple cue patterns are portable. Command grammars can contain
            # lookarounds, backreferences or large unions that providers reject.
            if k == "pattern" and (len(v) > 512 or "(?" in v or re.search(r"\\[1-9bB]", v)):
                continue
            out[k] = _portable(v)
        return out
    return schema


def _chat(p, model, payload):
    # LM Studio's constrained decoder consumes the exact existing wire schema.
    # Replacing the model never mutates the caller's local or fallback request.
    path = urlsplit(p.base).path
    if p.id == "lmstudio":
        return path + "/chat/completions", {**payload, "model": model}
    messages = payload["messages"]
    fmt = payload["response_format"]
    schema = fmt["json_schema"]["schema"]
    budget = payload.get("max_tokens", 1800)
    if not isinstance(messages, list) or not messages or not isinstance(schema, dict):
        raise ValueError
    if any(
        m["role"] not in ("system", "user", "assistant") or not isinstance(m["content"], str)
        for m in messages
    ):
        raise ValueError
    system = "\n".join(m["content"] for m in messages if m["role"] == "system")
    turns = [{"role": m["role"], "content": m["content"]} for m in messages if m["role"] != "system"]
    if not turns:
        raise ValueError
    # These schemas use regexes for cue-specific numeric and palette limits.
    # Some hosted decoders reject regexes or array limits. Always communicate
    # the full contract. Each director validates the result again locally.
    system += (
        "\nReturn one JSON object only. All field names, patterns, ranges and "
        "array lengths must satisfy this JSON Schema:\n"
        + json.dumps(schema, ensure_ascii=False, separators=(",", ":"))
    )
    if p.id == "anthropic":
        return path + "/messages", {
            "model": model,
            "system": system,
            "messages": turns,
            "max_tokens": budget,
            "output_config": {"format": {"type": "json_schema", "schema": _portable(schema)}},
        }
    if p.id == "gemini":
        path += "/openai"
    body = {
        "model": model,
        "messages": [{"role": "system", "content": system}, *turns],
        "stream": False,
        "response_format": fmt,
    }
    if p.id == "openai":
        # Newer reasoning models reject max_tokens and fixed temperatures.
        body["max_completion_tokens"] = budget
    else:
        body["max_tokens"] = budget
        if "temperature" in payload:
            body["temperature"] = payload["temperature"]
    if p.id in {"deepseek", "gemini", "groq", "mistral", "together", "xai"}:
        body["response_format"] = {"type": "json_object"}
    elif p.id in {"openrouter", "openai"}:
        body["response_format"] = {
            "type": "json_schema",
            "json_schema": {**fmt["json_schema"], "schema": _portable(schema)},
        }
    return path + "/chat/completions", body


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError
    return fields


def _answer(p, packet, secret):
    if p.id == "anthropic":
        if packet.get("stop_reason") not in (None, "end_turn", "stop_sequence"):
            raise ProviderError("Claude did not complete the requested JSON response.")
        text = "".join(block["text"] for block in packet["content"] if block.get("type") == "text")
    else:
        choice = packet["choices"][0]
        if choice.get("finish_reason") == "length":
            raise ProviderError("The model ran out of response tokens. Try a shorter brief.")
        if choice.get("finish_reason") not in (None, "stop") or choice["message"].get("refusal"):
            raise ProviderError("The model did not complete the requested JSON response.")
        text = choice["message"]["content"]
    value = json.loads(text, object_pairs_hook=_unique_fields)
    if not isinstance(value, dict):
        raise ValueError
    # Reject non-finite values, invalid Unicode, and a credential reflected
    # inside model output even when the outer response used JSON escapes.
    clean = json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(secret) >= 8 and json.dumps(secret)[1:-1].encode() in clean:
        raise ValueError
    return value


def complete(provider: str, model: str, payload: dict, key: str = "", timeout: float = 45) -> dict:
    """Make one completion against an explicitly chosen endpoint and model."""
    p, secret, deadline = _account(provider, key, timeout)
    if not valid_model(provider, model):
        raise ProviderError("Choose a valid chat model ID.")
    try:
        if p.id == cue_worker.ID:
            if payload.get("response_format", {}).get("json_schema", {}).get("name") != "lighting_score":
                raise ProviderError(cue_worker.SCOPE_ERROR)
            prompt = json.loads(payload["messages"][-1]["content"])
            if "revision" in prompt:
                # Re-asking for the same cached sheet cannot improve its score.
                raise ProviderError("Choose another variation or a fallback for this cue sheet.")
            body = cue_worker.request(model, prompt)
            packet = _request(p, "", deadline, urlsplit(p.base).path + "/api/cue", body)
            return cue_worker.score(model, prompt, packet)
        if p.id == "ollama" and model not in _models(p, secret, deadline):
            raise ProviderError("Choose a locally installed Ollama model from the refreshed list.")
        path, body = _chat(p, model, payload)
        packet = _request(p, secret, deadline, path, body)
        return _answer(p, packet, secret)
    except (
        ValueError,
        TypeError,
        KeyError,
        IndexError,
        AttributeError,
        RecursionError,
    ):
        raise ProviderError(p.name + " returned an incomplete or unreadable lighting score.") from None
