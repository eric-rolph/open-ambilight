"""Build the independent Followspot download from a production Vite build."""

from zipfile import ZIP_DEFLATED, ZipFile

from follow_osc import DIST, static_files

ROOT = DIST.parent
START = """Open Ambilight Followspot
==========================

Extract the entire archive. With Python 3.11 or newer, open a terminal in
this directory and run

    python scripts/follow_osc.py

Open http://127.0.0.1:5198/follow.html in a recent Chrome browser.
Press Ctrl+C in the terminal to stop the desk.

No Node installation or Studio project is required. OSC starts disabled.
The sample works offline. Camera and video tracking download the pose
model from Google on first use. Test it before taking the machine offline.

See docs/followspot.md and docs/follow-osc.md for calibration and routing.
Source and license information at https://github.com/eric-rolph/open-ambilight
"""


def main():
    assets = static_files(DIST)
    if not any(name.endswith(".wasm") for name in assets):
        raise ValueError("Missing vision runtime. Check the Followspot build graph.")
    target = DIST / "Open-Ambilight-Followspot.zip"
    with ZipFile(target, "w", compression=ZIP_DEFLATED, compresslevel=5) as archive:
        archive.writestr("START.txt", START)
        for name in (
            "scripts/follow_osc.py",
            "docs/followspot.md",
            "docs/follow-osc.md",
            "LICENSE",
            "public/Apache-2.0.txt",
        ):
            archive.write(ROOT / name, name)
        for package, label in (("@fontsource-variable/inter", "Inter"), ("lucide", "Lucide")):
            archive.write(ROOT / "node_modules" / package / "LICENSE", f"licenses/{label}.txt")
        for name, (_, data) in sorted(assets.items()):
            archive.writestr("dist" + name, data)
    print(f"{target.name} packaged with {len(assets)} assets")


if __name__ == "__main__":
    main()
