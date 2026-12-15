# Fixture inspector

[Inspect Nightfall at 00:42](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=fixtures&at=42) or open **Show file → File exchange → Inspect models**. Work in Preview with output disconnected.

## Choose the right model

| Where to start | What you see |
| --- | --- |
| **Inspect models** | The schematic GDTFs Studio would write into a new MVR for the current patch. |
| **Inspect GDTF** | A local file and its available modes. This leaves the patch alone. Use **Profiles** separately for channel mapping. |
| **Open MVR → Inspect fixture models** | The embedded modes used by the incoming plot, before you accept any changes. |
| **Source models** | The profiles currently linked to the show in this tab. This button appears after linking. |

Drag to orbit, scroll to zoom, or focus the model and use the arrow and plus/minus keys. Isolate the base, yoke, head or optics. **Rest pose** zeros the angles. **Test motion** exercises the simulated pivots. **Separate** temporarily pulls the parts apart. Check model notes for approximations.

**Save posed GLB** writes a static housing mesh in metres with Y up. It bakes the displayed pan and tilt. **JSON** includes the transforms, dimensions and apertures with Z up in the GDTF root frame. The separation slider and lens highlight affect only inspection. These files are for reference. Keep the original GDTF for the articulated model, modes and channel data.

## Try a focus change

1. In Nightfall, choose the Rivale mode, set pan to 90° and tilt to 60°, then select fixture 5 and cue 12. A mode-wide selection covers enabled fixtures with both controls.
2. Choose **Edit in Assistant**. Edit the proposed step or use **Preview steps**. The example reads `cue 12 focus fixtures 5 pan 90 tilt 60`. The current cue’s motion, tracking and crossfade can still alter its final position.
3. Review the fixture and original and proposed values. Apply when ready. **Undo** restores the previous version. The step works locally. A connected Assistant can revise it on request.

Only current patch models can draft changes. An unassigned file cannot target a show, and a tilt beyond ±90° is limited to inspection. Check the fixture's actual range and mounting orientation separately.

## Reopen a show with private models

For a new incoming rig use **Fixtures only** or **Rig + scenery** and check **Use source models on stage**. A replacement can change patch identities and remove cue targets. Save a production ZIP first. External fixtures start disabled.

For a show you already programmed, reopen the production ZIP, then open the original MVR. Choose **Link … models only** to replace the current session's source models while retaining the entire show. This requires a complete inventory match by UUID and control map, or a verified [CAD revision](mvr-interoperability.md#spotlight-return). Addresses and positions may differ. The current show wins. **Unlink models** releases the source links. Linking and unlinking affect only the preview and stay outside Undo.

A production ZIP or a new Studio plot uses planning profiles. Keep the supplier's MVR separately. Use **Update original** to return supported edits with its resources intact. A new tab, a full replacement or a change in fixture mode can require relinking.

## What the stage draws

WebGL 2 uses a common transform for the lens, beam and moving body. A Studio mover is positioned by its tilt pivot. An external unit uses the MVR mount origin and basis. The detailed path handles a single principal beam with resolved axes or independently mapped luminous surfaces. Remaining fixtures, multiple unresolved emitters and split DMX breaks use the ordinary preview. Source geometry is bounded to 48 stage batches, 2,048 instances per batch and a conservative 520,000-triangle drawing budget. The graphics panel reports how many fixtures use detailed models. The fallback preview is schematic.

Chrome rendered the four planning modes for 192 movers in the 400-fixture extended Nightfall rig. The other 208 fixtures kept their existing pixel and bar rendering. In a second test Studio displayed 119 model instances from the installed grandMA3 demo, including 16 LED walls. The demo remained disabled. These are software checks. They do not certify optical output, travel limits, rigging, device timing, throughput on a venue machine or safe operation.

Read [geometry and cell assignment](equipment-read.md), [mesh decoding](equipment-mesh.md) and [planning profile coverage](gdtf-planning.md). Reproduce the browser check with `python scripts/smoke_fixture_models.py http://127.0.0.1:5284/` against a local preview. It exercises all seven modes, pose exports, a single-fixture edit and Undo, recovery from truncation, source linking and four viewport sizes.
