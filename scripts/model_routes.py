"""Private per-tab AI routing. Only the launcher talks to model endpoints."""

from dataclasses import dataclass, field
import re
import secrets
import threading
import time

if __package__:
    from . import model_providers as api
else:
    import model_providers as api


@dataclass(frozen=True)
class Endpoint:
    provider: str
    model: str
    key: str = field(repr=False)
    local: bool
    base: str = field(repr=False)

    def public(self):
        return {"provider": self.provider, "model": self.model, "local": self.local}


class RouteBook:
    """Short-lived credentials are scoped to opaque handles, never to the server's default route."""

    idle_limit = 12 * 3600
    max_sessions = 16

    def __init__(self):
        self.lock = threading.Lock()
        self.sessions = {}
        self.scanning = threading.BoundedSemaphore(3)

    def reap(self):
        with self.lock:
            now = time.monotonic()
            for token, (used, _) in tuple(self.sessions.items()):
                if now - used >= self.idle_limit:
                    del self.sessions[token]

    def clear(self):
        with self.lock:
            self.sessions.clear()

    def _route(self, token):
        self.reap()
        with self.lock:
            if not isinstance(token, str) or token not in self.sessions:
                raise ValueError(
                    "AI connection expired. Choose your models again in AI connections."
                )
            _, endpoints = self.sessions[token]
            self.sessions[token] = time.monotonic(), endpoints
            return endpoints

    @staticmethod
    def _entry(selection, catalog, allow_cloud, prior):
        if not isinstance(selection, dict) or selection.keys() - {
            "provider",
            "model",
            "key",
            "reuse",
        }:
            raise ValueError("Choose a provider from the catalog.")
        name = selection.get("provider")
        if not isinstance(name, str) or name not in catalog:
            raise ValueError("Unknown AI provider. Refresh the catalog.")
        info = catalog[name]
        if not info["local"] and allow_cloud is not True:
            raise ValueError("Allow cloud access before contacting this provider.")
        key = selection.get("key", "")
        if name == api.cue_worker.ID and key:
            raise ValueError("The cue worker uses only the launcher configuration.")
        if (
            not isinstance(key, str)
            or len(key) > 4096
            or re.search(r"[^\x21-\x7e]", key)
        ):
            raise ValueError("Check the API key for spaces or invalid characters.")
        if "reuse" in selection:
            slot = selection["reuse"]
            if (
                key
                or type(slot) is not int
                or not 0 <= slot < len(prior)
                or (
                    prior[slot].provider != name
                    or prior[slot].base != api.endpoint_identity(name)
                )
            ):
                raise ValueError("Enter an API key for this provider.")
            key = prior[slot].key
        if not key and not info["configured"] and not info["local"]:
            raise ValueError(
                "Enter a session key or set the provider's environment variable before launching Studio."
            )
        return Endpoint(
            name,
            selection.get("model", ""),
            key,
            info["local"],
            api.endpoint_identity(name),
        )

    def configure(self, data):
        if not isinstance(data, dict):
            raise ValueError("Choose an AI connection action.")
        action = data.get("action")
        if (
            action == "forget"
            and set(data) == {"action", "route"}
            and isinstance(data["route"], str)
        ):
            with self.lock:
                self.sessions.pop(data["route"], None)
            return {"forgotten": True}
        rows = api.providers()
        if data == {"action": "catalog"}:
            return {"providers": rows}
        catalog = {p["id"]: p for p in rows}
        if data.keys() - {"action", "route", "allowCloud", "choices"}:
            raise ValueError("Unexpected connection settings.")
        prior = self._route(data["route"]) if "route" in data else ()
        choices = data.get("choices")
        if not isinstance(choices, list) or len(choices) not in (1, 2):
            raise ValueError("Choose a primary model and optionally one fallback.")
        endpoints = tuple(
            self._entry(x, catalog, data.get("allowCloud"), prior) for x in choices
        )
        if action == "discover" and len(endpoints) == 1:
            e = endpoints[0]
            if not self.scanning.acquire(blocking=False):
                raise ValueError("Model lists are refreshing. Retry in a moment.")
            try:
                return {"models": api.models(e.provider, e.key)}
            finally:
                self.scanning.release()
        if action != "select":
            raise ValueError("Choose a valid connection action.")
        for e in endpoints:
            if not api.valid_model(e.provider, e.model):
                raise ValueError("Choose a model or enter a valid model ID.")
        if len(set((e.provider, e.model) for e in endpoints)) != len(endpoints):
            raise ValueError("Choose a different fallback model.")
        token = secrets.token_urlsafe(32)
        self.reap()
        with self.lock:
            if (
                len(self.sessions) >= self.max_sessions
                and data.get("route") not in self.sessions
            ):
                raise ValueError("Close an unused AI connection and retry.")
            self.sessions.pop(data.get("route"), None)
            self.sessions[token] = time.monotonic(), endpoints
        return {"route": token, "choices": [e.public() for e in endpoints]}

    def request(self, envelope, direct, model_error):
        if (
            not isinstance(envelope, dict)
            or set(envelope) != {"route", "input"}
            or not isinstance(envelope["input"], dict)
        ):
            raise ValueError("Check the AI request.")
        route = self._route(envelope["route"])
        catalog = {p["id"]: p for p in api.providers()}
        deadline = time.monotonic() + 124
        for slot, e in enumerate(route):
            # Route changes in operator configuration must never inherit a previous key.
            current = catalog.get(e.provider)
            if (
                not current
                or api.endpoint_identity(e.provider) != e.base
                or current["local"] != e.local
            ):
                raise ValueError(
                    "Provider configuration changed. Select your models again."
                )

            def complete(payload, endpoint=e):
                self._route(envelope["route"])
                if api.endpoint_identity(endpoint.provider) != endpoint.base:
                    raise ValueError(
                        "Provider endpoint changed. Choose the connection again."
                    )
                remaining = deadline - time.monotonic()
                if remaining < 1:
                    raise model_error("The model time limit was reached.")
                try:
                    return api.complete(
                        endpoint.provider,
                        endpoint.model,
                        payload,
                        endpoint.key,
                        timeout=min(remaining, 45 if len(route) > 1 else 60),
                    )
                except api.ProviderError as exc:
                    raise model_error(str(exc)) from None

            try:
                # Run every schema, scene, command and scope check again on the fallback.
                # Invalid project data raises ValueError and never fans out to another API.
                if e.provider == api.cue_worker.ID and "task" in envelope["input"]:
                    raise model_error(api.cue_worker.SCOPE_ERROR)
                result = direct(envelope["input"], complete=complete, override=e.model)
                return {"result": result, "used": e.public(), "fallback": bool(slot)}
            except model_error as exc:
                if slot + 1 == len(route):
                    prefix = "Primary and fallback failed. " if slot else ""
                    raise model_error(prefix + str(exc)) from None
                self._route(
                    envelope["route"]
                )  # A revoked handle may not initiate a fallback.
        raise model_error("No AI connection available.")
