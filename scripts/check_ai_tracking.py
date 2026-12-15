"""Exercise a chosen Studio provider against a synthetic, in-memory cue stack."""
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
BRIEFS = {
    "aim": ("head", "Cue 2 only, set fixture 1 pan to -15 degrees; "
            "Track fixture 1 tilt to 12 degrees from cue 2; Track fixture 1 zoom to 18 degrees from cue 2"),
    "optics": ("head", "Track fixture 1 indexed gobo slot 2 reverse at 33% from cue 2; "
               "Track fixture 1 blade 4 B to 23% from cue 2; Track fixture 1 module turn to -25% from cue 2"),
    "pattern": ("head", "Track fixture 1 gobo dots from cue 2; Release fixture 1 gobo at cue 4"),
    "level": ("strip", "Track fixture 2 cell 3 at 40% from cue 2"),
    "color": ("strip", "Track fixture 2 cell 3 color blue from cue 2"),
    "playback": ("head", "executor 1 step 1 fixture 1 pan 38 track"),
    "fan": ("strip", "executor 1 step 1 fixture 2 cells 4-6 level 20% to 80% track"),
    "assertion": ("strip", "executor 1 step 2 assert fixture 2 cell 5 level"),
}


def studio(*args, commands=None):
    """Both context and verdict come from Studio's TypeScript implementation."""
    result = subprocess.run(
        ["node", "node_modules/jiti/lib/jiti-cli.mjs", "scripts/check_ai_tracking.ts", *args],
        cwd=ROOT, input=json.dumps(commands), capture_output=True, encoding="utf-8", timeout=30,
    )
    if result.returncode and not result.stdout:
        raise ValueError("Could not start the Studio check. Install dependencies with npm ci.")
    report = json.loads(result.stdout)
    if result.returncode:
        raise ValueError("Studio check failed during " + report.get("failed", "setup"))
    return report


def check(provider, model, cloud=False):
    book = model_routes.RouteBook()
    if provider == model_routes.api.cue_worker.ID:
        raise ValueError("The cue worker scores sections only. Use check_direction.py.")
    connection = {"choices": [{"provider": provider, "model": model}], "allowCloud": cloud}
    if model not in book.configure({"action": "discover", **connection})["models"]:
        raise ValueError("Model not in the selected provider catalog." if cloud else
                         "Model not in the local catalog. Choose an installed chat model.")
    selection = book.configure({"action": "select", **connection})
    route = selection["route"]
    expected = selection["choices"][0]
    try:
        context = studio("context")
        commands = {}
        seconds = {}
        for name, (target, brief) in BRIEFS.items():
            start = time.monotonic()
            try:
                reply = book.request(
                    {"route": route, "input": {"task": "plan", "brief": brief, "context": context[target]}},
                    ai_director.direct, ai_director.ModelError,
                )
            except (ai_director.ModelError, ValueError) as exc:
                raise ValueError(f"{name} request failed: {exc}") from None
            if reply["fallback"] or reply["used"] != expected:
                raise ValueError("Unexpected model route.")
            commands[name] = reply["result"]["commands"]
            seconds[name] = round(time.monotonic() - start, 3)
        return {**expected, "seconds": seconds, **studio(commands=commands)}
    finally:
        book.clear()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", default="lmstudio")
    parser.add_argument("--model", required=True, help="Model ID from AI connections")
    parser.add_argument("--allow-cloud", action="store_true",
                        help="Allow only the named provider to receive synthetic fixture context and briefs. Charges may apply.")
    args = parser.parse_args()
    try:
        print(json.dumps(check(args.provider, args.model, args.allow_cloud), indent=2))
    except (ai_director.ModelError, model_routes.api.ProviderError, ValueError, OSError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(f"Tracking check failed: {exc}") from None


if __name__ == "__main__":
    main()
