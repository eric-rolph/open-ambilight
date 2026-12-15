"""Check Sydney's paused 1:29.03 deck for horizontal stripes and a phantom shadow.

Run with Python Playwright, Chrome and Pillow. Optional argument is the Studio base URL.
"""
import argparse
from io import BytesIO
from statistics import mean

from PIL import Image, ImageStat
from playwright.sync_api import expect, sync_playwright


def deck_metrics(image):
    w, h = image.size

    def crop(x1, x2, y1, y2):
        return image.crop((round(x1 * w), round(y1 * h), round(x2 * w), round(y2 * h)))

    # Average across the deck, between risers and spectators. The normalized
    # second difference isolates alternating rows from a gradual lighting fade.
    deck = crop(.32, .68, .745, .894)
    rows = deck.resize((1, deck.height), Image.Resampling.BOX).tobytes()
    brightness = mean(rows)
    stripes = mean(abs(a - 2*b + c) for a, b, c in zip(rows, rows[1:], rows[2:])) / (2 * max(1, brightness))

    # Compare the center to its flanks, then subtract the same comparison
    # above and below. A broad change in the wash should cancel out.
    def dip(top, bottom):
        def light(left, right):
            return ImageStat.Stat(crop(left, right, top, bottom)).mean[0]
        sides = (light(.375, .41) + light(.59, .625)) / 2
        return 1 - light(.446, .554) / max(1, sides)

    shadow = dip(.768, .793) - (dip(.744, .758) + dip(.814, .838)) / 2
    return brightness, stripes, shadow


def capture(browser, base, quality, label):
    page = browser.new_page(viewport={'width': 1884, 'height': 1176}, device_scale_factor=1,
                            reduced_motion='reduce', service_workers='block')
    try:
        page.add_init_script("localStorage.setItem('open-ambilight-visualizer-v1', "
                             f"JSON.stringify({{quality: '{quality}'}}))")
        page.route('https://static.cloudflareinsights.com/**', lambda route: route.abort())
        page.goto(base.rstrip('/') + '/?show=sydney-house&at=89.03', wait_until='domcontentloaded')
        expect(page.locator('#time')).to_have_text('01:29.03', timeout=20000)
        expect(page.locator('#gpu-label')).to_have_text('GPU ' + label, timeout=15000)
        stage = page.locator('#stage-gpu')
        expect(stage).to_be_visible()
        return Image.open(BytesIO(stage.screenshot())).convert('L')
    finally:
        page.context.close()


args = argparse.ArgumentParser(description=__doc__)
args.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
base = args.parse_args().base
failures = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        for quality, label in [('auto', 'Auto'), ('high', 'High'), ('low', 'Performance'), ('cinema', 'Cinema')]:
            image = capture(browser, base, quality, label)
            brightness, stripes, shadow = deck_metrics(image)
            print(f'{label} {image.width}x{image.height}  stripes {stripes:.2%}  shadow {shadow:.2%}')
            if not 10 < brightness < 247:
                failures.append(label + ' blank or clipped deck')
            if stripes > .03:
                failures.append(label + ' striped floor')
            if shadow > .12:
                failures.append(label + ' phantom shadow')
    finally:
        browser.close()
if failures:
    raise SystemExit('Sydney lighting regression: ' + ', '.join(failures))
