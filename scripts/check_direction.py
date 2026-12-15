"""Run the real Studio score route, then stage, reload and sample an editable Nightfall draft."""
import argparse
import json
from pathlib import Path
import subprocess
import time
if __package__:
    from . import ai_director, model_routes
else:
    import ai_director, model_routes


def studio(*args, score=None):
    child = subprocess.run(
        ['node', 'node_modules/jiti/lib/jiti-cli.mjs', 'scripts/check_direction.ts', *args],
        input=json.dumps(score), text=True, encoding='utf-8', capture_output=True, timeout=55,
        cwd=Path(__file__).resolve().parents[1],
    )
    if child.returncode:
        raise ValueError('The Studio score failed staging, reload or output checks.')
    return json.loads(child.stdout)


def check(provider, model, cloud=False, output=None, color_arc=False, variation=1):
    book = model_routes.RouteBook()
    choice = {'provider': provider, 'model': model}
    config = {'choices': [choice], 'allowCloud': cloud}
    route = book.configure({'action': 'select', **config})
    try:
        evidence = studio('context')
        evidence['variation'] = variation
        start = time.monotonic()
        reply = book.request({'route': route['route'], 'input': evidence}, ai_director.direct, ai_director.ModelError)
        elapsed = round(time.monotonic() - start, 3)
        if reply['fallback'] or reply['used'] != route['choices'][0]:
            raise ValueError('Unexpected provider or fallback.')
        target = [str(Path(output).resolve())] if output else []
        if color_arc:
            target.append('--color-arc')
        measurements = studio(*target, score=reply['result'])
        return dict(route=reply['used'], seconds=elapsed, variation=variation, concept=reply['result'], **measurements)
    finally:
        book.clear()


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--model', required=True)
    p.add_argument('--color-arc', action='store_true', help='Apply the reversible Studio Color arc harmony to the generated concept before staging.')
    p.add_argument('--provider', default='lmstudio')
    p.add_argument('--variation', type=int, default=1, help='Use a new number to request a fresh interpretation.')
    p.add_argument('--allow-cloud', action='store_true',
                   help='Allow the selected hosted account to receive the built-in Nightfall music measurements, title, brief and rig counts. Charges may apply.')
    p.add_argument('--output', help='Save a new editable draft. Existing files are never overwritten.')
    args = p.parse_args()
    if args.output and Path(args.output).exists():
        p.error('Choose an unused output filename.')
    try:
        report = check(args.provider, args.model, args.allow_cloud, args.output, args.color_arc, args.variation)
        print(json.dumps(report, indent=2))
        if report['issues']:
            raise SystemExit('Review the reported direction issues.')
    except (ValueError, OSError, subprocess.TimeoutExpired, ai_director.ModelError,
            model_routes.api.ProviderError) as exc:
        raise SystemExit(f'Direction check failed: {exc}') from None
