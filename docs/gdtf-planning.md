# GDTF planning profiles

Use a portable MVR for exchanging a plotted rig and the production ZIP for restoring Studio programming. Each generated GDTF describes one mode. The fixture name and short name start with an OA fingerprint so editors that index types by name can distinguish two modes of the same device, even when they shorten the name. This matters for the 64- and 8-cell Pixelator segments in Nightfall.

## What moves with Nightfall

Both Red Rocks variants have 400 fixtures, 21 scenic pieces and seven embedded fixture types. Counts below include all instances. A paired parameter uses two DMX slots. A fully reserved slot has a `NoFeature` logical channel. Partial reserves count the slots on other channels containing one or more `NoFeature` function intervals. Neither count measures hardware qualification.

| Rig | Universes | DMX slots | Fully reserved v1 | Fully reserved v2 | Fully reserved v3 | Partial reserves v3 | Coarse/fine pairs v3 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Extended | 101 | 40,440 | 8,208 | 1,872 | 696 | 1,080 | 3,624 |
| Compact | 93 | 37,344 | 5,520 | 960 | 408 | 840 | 1,392 |

These are versions of the Studio writer. All three use GDTF 1.2. Current profiles include twelve wheel declarations across the seven types. Repeated ranges for indexed, rotating and stepped looks link to the same one-based wheel slots. Each profile carries the relevant feature groups, activation groups and parent attributes. The exports contain 31,368 channel sets across the Extended rig and 10,944 in Compact. Repeated units and timing steps contribute to these counts.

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

Each type includes an original static GLB icon, a primitive fallback and three SVG 1.1 projections. The GLB hangs below its local origin. The top, front and side symbols use millimetres and explicit insertion offsets. Profiles, washes, bars, strip segments and simple units use schematic shapes. Long strips display a limited number of marks. Use the DMX map for cell counts. The icon dimensions describe graphics only. Obtain measured models and approved drawings for physical clearances, mounting or load planning.

## Regression checks

Run `npm test -- src/studio/__tests__/portablePlot.test.ts src/studio/__tests__/mvrTouring.test.ts` and `python scripts/check_portable_mvr.py` with the dependencies listed in that script. Independent readers verify fixture UUIDs, patch addresses, footprints and origins. A scene writer moves one fixture 250 mm and removes Studio metadata before the return import. The comparison expects 400 fixtures, one move, the same scenic count and no other patch changes. These tests do not establish rendering or playback parity across console brands.

For a linked Studio MVR the original personality is restored only if the fixture ID, linked file, mode and complete nested archive agree. This includes the original and second planning formats. A changed icon also invalidates the trusted link. Other readable profiles enter the external review path with output disabled. The writer omits redundant default attributes on repeated cells so the unlinked Nightfall import stays within the existing 16 MiB expanded declaration limit.

Run `npm test -- src/studio/__tests__/patchFunctions.test.ts` to compare the two earlier formats against archived checksums for both rigs, check every wheel and attribute reference, and verify the exported timing values against a checksum of the published time column.
