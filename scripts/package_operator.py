"""Package the built public Studio with a curated set of stand-alone operator tools."""
import json
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED

from rig_discovery import demo

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
PACKAGE = DIST / "Open-Ambilight-Operator.zip"
TOOLS = """operator_view studio_assets rig_discovery rdm_manage rdmnet_manage rdm_watch
           console_session console_input console_stream show_protocols idn_monitor idn_preview clock_send"""
GUIDES = """offline-studio rig-discovery rdm-management console-session console-input idn-preview equipment-qualification
            automatic-standby independent-player control-coverage gdtf-breaks gdtf-planning
            ofl-archives mvr-interoperability profile-exchange ilda idn-monitor timecode-studio midi-input"""
SHELL = """index.html follow.html classic.html walls.html reference-review.html studio.svg manifest.json
           favicon.svg icons.svg assets/favicon.svg studio-precache.js sw.js Apache-2.0.txt
           extras/Interaction.maxpat extras/touchdesigner_level.py
           third-party-notices.txt Open-Ambilight-Player.zip"""
START = """Open Ambilight  |  Operator kit

Extract the entire folder. Open a terminal here with Python 3.11+ and run

    python scripts/operator_view.py

Open the printed address if your browser doesn't appear. Ctrl+C stops the viewer.
Only the static viewer starts. It uses the same browser storage as a local Studio
at this address. Save any work before opening the sample.

Open Show file and check Offline ready. See docs/offline-studio.md for
verifying the cache and rehearsing while disconnected.

Practice without equipment
  1. On the Protocols tab choose RDM practice, or inspect practice.json.
     Try Sensor watch for a simulated history of one responder.
  2. Expand Prepare an RDM change. Select a fixture, edit its label and save
     a draft. For a command-line review see docs/rdm-management.md. Simulated
     inventories cannot be commissioned.
  3. Under Console feedback try either example. See docs/console-session.md
     for Eos channel review and the grandMA3 whole-patch comparison.
  4. Switch to Laser cues and choose View sample. Save and reopen a capture.
     For the optional read-only monitor see docs/idn-preview.md.
  5. Try Timecode Studio for clock handoff. See docs/timecode-studio.md.
     clock_send.py inspects only unless explicitly instructed to send.
     Sending timecode can trigger equipment. Keep rehearsals isolated.
  6. Choose Fixture profiles for GDTF and OFL, or Laser artwork for offline
     ILDA exchange. See docs/profile-exchange.md and docs/ilda.md.

Limits
  This kit includes selected helpers, not the full local bridge or source tree.
  Services such as physical output and system audio require separate setup.
  Network helpers run only when explicitly started. Live commissioning changes
  real devices. Read the corresponding guide and verify authorization first.
  Keep reports, drafts and credentials outside dist, which the viewer serves.
  The separate Player ZIP in dist requires Node.js 22+. See docs/automatic-standby.md.
  No native console login, laser output or pyrotechnic output is provided.

Full source, test suites and guides
  https://github.com/eric-rolph/open-ambilight
"""


def bundle():
    if demo() != json.loads((ROOT / "src/studio/practiceInventory.json").read_text(encoding="utf-8")):
        raise ValueError("Update the Studio practice inventory to match rig_discovery.demo()")
    assets = json.loads((DIST / "studio-precache.js").read_text(encoding="utf-8")
                        .split("=", 1)[1].strip().removesuffix(";"))
    files = {"dist/" + name for name in SHELL.split()}
    for name in assets["assets"]:
        if "dist/" + name in files:
            continue
        if not re.fullmatch(r"assets/(?:[\w.-]+\.(?:js|css|woff2|wasm)|nightfall-extended-[\w-]+\.mp3)", name):
            raise ValueError(f"Review new asset before packaging: {name}")
        files.add("dist/" + name)
    files.update("scripts/" + name + ".py" for name in TOOLS.split())
    files.update("docs/" + name + ".md" for name in GUIDES.split())
    files.add("LICENSE")
    with ZipFile(PACKAGE, "w", compression=ZIP_DEFLATED) as kit:
        for name in sorted(files):
            source = ROOT / name
            if source.resolve(strict=True) != source:
                raise ValueError(f"Unexpected symlink: {name}")
            kit.write(source, name)
        kit.writestr("START.txt", START)
        kit.writestr("practice.json", json.dumps(demo(), indent=2) + "\n")
    print(f"{PACKAGE.name} · {PACKAGE.stat().st_size:,} bytes")


if __name__ == "__main__":
    bundle()
