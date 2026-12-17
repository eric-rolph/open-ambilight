"""Qualify wall drafts on Nightfall with an installed local model and no device connections."""
import argparse
import json
import subprocess
import time
from pathlib import Path

if __package__:
    from . import ai_director, model_routes
else:
    import ai_director
    import model_routes


def studio(action, payload=None):
    result = subprocess.run(
        ["node", "node_modules/jiti/lib/jiti-cli.mjs", "scripts/check_wall_direction.ts", action],
        cwd=Path(__file__).resolve().parents[1], input=json.dumps(payload), capture_output=True,
        encoding="utf-8", timeout=60,
    )
    if result.returncode:
        raise ValueError("Studio wall rehearsal failed. " + result.stderr[:512])
    return json.loads(result.stdout)


def check(provider, model):
    connection = {"choices": [{"provider": provider, "model": model}], "allowCloud": False}
    book = model_routes.RouteBook()
    try:
        if model not in book.configure({"action": "discover", **connection})["models"]:
            raise ValueError("Choose an installed chat model from the local catalog.")
        route = book.configure({"action": "select", **connection})["route"]
        replies, seconds = [], []
        for request in studio("context"):
            start = time.monotonic()
            reply = book.request({"route": route, "input": request}, ai_director.direct, ai_director.ModelError)
            if reply["fallback"] or reply["used"] != {"provider": provider, "model": model, "local": True}:
                raise ValueError("Unexpected model route.")
            replies.append(reply["result"])
            seconds.append(round(time.monotonic() - start, 3))
        return {"provider": provider, "model": model, "seconds": seconds, **studio("verify", replies)}
    finally:
        book.clear()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=("lmstudio", "ollama"), default="lmstudio")
    parser.add_argument("--model", required=True, help="Installed local model ID from AI connections")
    args = parser.parse_args()
    print(json.dumps(check(args.provider, args.model), indent=2))
