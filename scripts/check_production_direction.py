"""Probe a local structured-output model with synthetic lighting and video cues only."""

import argparse
import json
from pathlib import Path
import subprocess
import time

if __package__:
    from . import ai_director, model_routes
else:
    import ai_director
    import model_routes


ROOT = Path(__file__).resolve().parents[1]


def studio(*args, payload=None):
    result = subprocess.run(
        ["node", "node_modules/jiti/lib/jiti-cli.mjs", "scripts/check_production_direction.ts", *args],
        cwd=ROOT,
        input=json.dumps(payload),
        capture_output=True,
        encoding="utf-8",
        timeout=30,
    )
    if result.returncode:
        raise ValueError(
            "Studio could not verify the synthetic production draft. Check npm ci and the model output."
        )
    return json.loads(result.stdout)


def check(provider, model):
    book = model_routes.RouteBook()
    connection = {"choices": [{"provider": provider, "model": model}], "allowCloud": False}
    try:
        if model not in book.configure({"action": "discover", **connection})["models"]:
            raise ValueError("Choose an installed chat model from the local catalog.")
        route = book.configure({"action": "select", **connection})["route"]
        context = studio("context")
        start = time.monotonic()
        reply = book.request({"route": route, "input": context}, ai_director.direct, ai_director.ModelError)
        seconds = round(time.monotonic() - start, 3)
        if reply["fallback"] or reply["used"] != {"provider": provider, "model": model, "local": True}:
            raise ValueError("Unexpected model route.")
        return {"provider": provider, "model": model, "seconds": seconds, **studio(payload=reply["result"])}
    finally:
        book.clear()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=("lmstudio", "ollama"), default="lmstudio")
    parser.add_argument("--model", required=True, help="Installed local model ID from AI connections")
    args = parser.parse_args()
    try:
        print(json.dumps(check(args.provider, args.model), indent=2))
    except (
        ai_director.ModelError,
        model_routes.api.ProviderError,
        ValueError,
        OSError,
        subprocess.TimeoutExpired,
    ) as exc:
        raise SystemExit(f"Production check failed: {exc}") from None
