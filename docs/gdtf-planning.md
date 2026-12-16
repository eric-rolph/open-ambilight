# GDTF planning profiles

Use a portable MVR for exchanging a plotted rig and the production ZIP for restoring Studio programming. Each generated GDTF describes one mode. The fixture name and short name start with an OA fingerprint so editors that index types by name can distinguish two modes of the same device, even when they shorten the name. This matters for the 64- and 8-cell Pixelator segments in Nightfall.

## What moves with Nightfall

Both Red Rocks variants have 400 fixtures, 21 scenic pieces and seven embedded fixture types. Counts below include all instances. A paired parameter uses two DMX slots. A fully reserved slot has a `NoFeature` logical channel. Partial reserves count the slots on other channels containing one or more `NoFeature` function intervals. Neither count measures hardware qualification.

| Rig | Universes | DMX slots | Fully reserved v1 | Fully reserved v2 | Fully reserved v3/v4 | Partial reserves v3/v4 | Coarse/fine pairs v3/v4 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Extended | 101 | 40,440 | 8,208 | 1,872 | 696 | 1,080 | 3,624 |
| Compact | 93 | 37,344 | 5,520 | 960 | 408 | 840 | 1,392 |

These are versions of the Studio writer. All four use GDTF 1.2. Version 4 keeps version 3’s channel functions and adds motor geometry. Current profiles include twelve wheel declarations across the seven types. Repeated ranges for indexed, rotating and stepped looks link to the same one-based wheel slots. Each profile carries the relevant feature groups, activation groups and parent attributes. The exports contain 31,368 channel sets across the Extended rig and 10,944 in Compact. Repeated units and timing steps contribute to these counts.

The writer uses the [GDTF specification](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md) and checks each catalog slot against its stored factory assignment before supplying mode-specific data. A similarly named custom profile does not inherit these mappings.

| Source | Covered modes | Selected details |
| --- | --- | --- |
| [Ayrton Rivale Profile V117](https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf) | 42, 65 | Framing, indexed and fixed gobos, index and rotation intervals, dual prisms, frost, iris, CTO and animation rotation |
| [Elation Proteus Lucius](https://assets.centryngroup.com/dl/files/ElationProteusLucius_DMXTraits.pdf) | 43, 68 | Two rotating gobo wheels, fixed wheel, linear and circular prisms, animation insertion, framing rotation with the neutral interval |
| [Vari-Lite VL3600 Profile IP](https://vari-lite.s3.eu-west-1.amazonaws.com/graphics/technical/documents/vl3600-profile-ip-dmx.pdf) | 49, 54 | Wheel selectors, VLFX, selector-dependent 16-bit index and rotation, framing, dual frost and timing defaults |
| [CHAUVET Professional Rogue R2X Wash rev. 5](https://chauvetprofessional.com/wp-content/uploads/2019/10/Rogue_R2X_Wash_DMX_Chart_Rev5.pdf) | 15 | Pan and tilt speed, 16-bit axes and dimmer, RGBW, zoom, distinct steady shutter intervals |
| [GLP impression X4 Bar 20 v1.8](https://glp.de/files/products/impression-x4-bar-20-product-data/impression_X4_Bar_20_User_Manual_v1.8_EN.pdf) | SPix 88, SPixH 89 | Twenty separate RGBW cells, reversed zoom travel, tilt, CTO, shutter and mode-specific intensity precision |

Channel sets use chart boundaries. The Studio wheel preset byte is often inside a range and would be incorrect as its starting point. Current cue and preset selections stay in Studio. The profiles use documented home values where available, including the different 16-bit pan, tilt, focus and zoom homes on the three moving profiles. Other neutral settings, such as the chosen steady-open byte on a Rogue, are Studio planning defaults.

## Effects and timing

- Rivale and Lucius include focus-distance presets in metres, gobo-specific shake bands and color and gobo wheel rotation. The two-byte focus preset identifies the nominal distance selected by the coarse byte. The manufacturer charts do not quantify the fine adjustment. Rivale also declares continuous axis rotation with a stopped default and CTP filter travel in percent. Use the [V117 chart](https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf) for the ninth fixed-gobo selection. The [product overview](https://www.ayrton.eu/produit/rivale-profile/) describes eight fixed positions, so verify the installed wheel.
- Lucius color, framing and combined prism/gobo macros use the preset numbers from the [manufacturer chart](https://assets.centryngroup.com/dl/files/ElationProteusLucius_DMXTraits.pdf). Rogue includes 34 numbered color presets and documented transitions. These are selection labels. The profiles provide no artwork, measured color coordinates or guessed preset contents.
- VL3600 wheel mode channels distinguish selection paths, spins, shakes and available twist ranges. Extended mode includes all five timing curves from [pages 11–12](https://vari-lite.s3.eu-west-1.amazonaws.com/graphics/technical/documents/vl3600-profile-ip-dmx.pdf#page=11). DMX 0 denotes full speed, 1–53 advance by 0.2 seconds per step, 54–254 have irregular plateaus from 11 to 310 seconds, and 255 follows cue data. The latter is the default. The lane called Focus Timing governs pan and tilt. The [GLP chart](https://glp.de/files/products/impression-x4-bar-20-product-data/impression_X4_Bar_20_User_Manual_v1.8_EN.pdf#page=26) specifies a 0–2 second crossfade on both bar modes.

Angles use degrees. Travel, index and relative speed without measured calibration use unitless ranges. Beam endpoints from the local fixture catalog are approximate. Where the standard lacks an exact attribute, the writer uses the extension mechanism in [Annex A](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md#annex-a-normative-attribute-definitions). Third-party applications may display CTP, Color1WheelShake, OpticsTiming, ColorTiming, BeamTiming and GoboTiming as custom parameters.

Service, calibration, dimmer mode, fan, programmer, special and reserved controls remain unassigned. So do strobe, pulse, blackout and unsupported intervals on partially mapped channels. Exporting these declarations leaves the runtime output map unchanged. Verify firmware, operating mode, console interpretation, defaults and parked values independently before equipment use.

## CAD symbols

Modes with both Pan and Tilt use three original GLB parts. The base stays fixed. Pan drives the nested Yoke axis around local Z. Tilt drives the Head axis around local X and the lens travels with it. The axis channels and their InitialFunction references use the corresponding geometry names. The [GDTF reader](equipment-mesh.md) checks that both Nightfall variants have 192 articulated fixtures across four modes.

The housing is a schematic profile or a shorter wash symbol for a mode with a dedicated white emitter. The profile uses 400 triangles and the wash uses 352. Each part has its own primitive fallback and top, front and side SVG 1.1 projections, in millimetres with explicit pivot offsets. The lens is a cylinder. Its angle uses the narrow end of the mapped zoom range or 25° for a fixed lens. One representative aperture serves a head, even on multi-cell equipment. These planning symbols omit measured photometry and electrical ratings.

Single-axis bars, strip segments and simple units retain the single static GLB and three plan symbols. Long strips display a limited number of marks. Use the DMX map for cell counts. The dimensions describe graphics only. Obtain measured models and approved drawings for physical clearances, mounting or load planning.

## Inspect a channel without sending data

Open **Equipment**, select a fixture and find **Test fixture slots · offline**. Enter fixture-relative slot numbers, starting at 1. For a VL3600 Profile IP in 54-channel mode, try `20=40 21=128 22=0`. The two-byte position is 32768 and the selector requests indexing. Change 20 to 41 for the stop interval, then 22 to 13 for forward rotation. Removing a byte leaves that input unknown. Clear the field to return to the complete map.

Imported profiles use their own declarations. Reviewed catalog fixtures expose **GDTF planning functions** from the same writer used for exchange. These include unmapped functions and descriptive intervals. The inspector does not alter the patch, authorize output or establish physical behavior. A selector can reference a channel or a named function on that channel, including nested qualified selections. Ambiguous selectors, cycles, conflicting intervals, mixed masters, missing declarations and unsupported virtual channels stay unresolved. The direct-mixing import path separately accepts RGB or RGBW behind one explicitly parked, open virtual wheel with exhaustive complementary functions. An unrelated selector cannot unlock a channel.

## Regression checks

Run `npm test -- src/studio/__tests__/portablePlot.test.ts src/studio/__tests__/mvrTouring.test.ts` and `python scripts/check_portable_mvr.py` with the dependencies listed in that script. Independent readers verify fixture UUIDs, patch addresses, footprints and origins. A scene writer moves one fixture 250 mm and removes Studio metadata before the return import. The comparison expects 400 fixtures, one move, the same scenic count and no other patch changes. These tests do not establish rendering or playback parity across console brands.

For a linked Studio MVR the original personality is restored only if the fixture ID, linked file, mode and every nested file agree. Recompressed profiles with identical contents retain their controls and enter review with output disabled. Studio also checks archived versions 1, 2 and 3, including renamed copies in the CAD revision workflow. A changed icon invalidates the link. Other readable profiles enter the external review path with output disabled. The writer omits redundant default attributes on repeated cells so the unlinked Nightfall import stays within the existing 16 MiB expanded declaration limit.

Run `npm test -- src/studio/__tests__/patchFunctions.test.ts` to compare the three earlier formats against archived checksums for both rigs, check every wheel and attribute reference, and verify the exported timing values against a checksum of the published time column.

### Checking a returned Nightfall plot

For a trusted return of the current 400-fixture Nightfall plot, run `python scripts/check_portable_mvr.py --returned "path/to/return.mvr"`. Add `--variant compact` for the 93-universe rig. A separate XML reader builds the expected channel description from a fresh Studio export. Each returned UUID must match the original patch and the declarations Studio parsed from the returned GDTF. Checks include byte significance, geometry, logical attributes, physical bounds, defaults, master conditions, function and set ranges, and wheel slots. The generated round trips also check the merged personality against the original fixture and deliberately swap two bytes and alter a mode limit to verify both errors are detected.

| Current Nightfall rig | Addressed bytes | Functions | Conditional functions | Channel sets |
| --- | ---: | ---: | ---: | ---: |
| Extended | 40,440 | 46,344 | 768 | 31,368 |
| Compact | 37,344 | 44,160 | 768 | 10,944 |

Counts include every fixture instance across seven planning files. Conditional functions are a subset of functions. The external check covers patch and declarations. It makes no assertion about CAD edits, proprietary console data, optical behavior or command execution on the fixture.
