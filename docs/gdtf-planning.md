# GDTF planning profiles

Use a portable MVR for exchanging a plotted rig and the production ZIP for restoring Studio programming. Each generated GDTF describes one mode. The fixture name and short name start with an OA fingerprint so editors that index types by name can distinguish two modes of the same device, even when they shorten the name. This matters for the 64- and 8-cell Pixelator segments in Nightfall.

## What moves with Nightfall

Both Red Rocks variants have 400 fixtures, 21 scenic pieces and seven embedded fixture types. Counts below include all instances. A paired parameter uses two DMX slots. A fully reserved slot has a `NoFeature` logical channel. Partial reserves count the slots on other channels containing one or more `NoFeature` function intervals. Neither count measures hardware qualification.

| Rig | Universes | DMX slots | Fully reserved before | Fully reserved now | Partial reserves | Coarse/fine pairs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Extended | 101 | 40,440 | 8,208 | 1,872 | 1,344 | 3,408 |
| Compact | 93 | 37,344 | 5,520 | 960 | 1,056 | 1,392 |

The writer uses the [GDTF specification](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md) and checks each catalog slot against its stored factory assignment before supplying mode-specific data. A similarly named custom profile does not inherit these mappings.

| Source | Covered modes | Selected details |
| --- | --- | --- |
| [Ayrton Rivale Profile V117](https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf) | 42, 65 | Framing, indexed and fixed gobos, index and rotation intervals, dual prisms, frost, iris, CTO and animation rotation |
| [Elation Proteus Lucius](https://assets.centryngroup.com/dl/files/ElationProteusLucius_DMXTraits.pdf) | 43, 68 | Two rotating gobo wheels, fixed wheel, linear and circular prisms, animation insertion, framing rotation with the neutral interval |
| [Vari-Lite VL3600 Profile IP](https://vari-lite.s3.eu-west-1.amazonaws.com/graphics/technical/documents/vl3600-profile-ip-dmx.pdf) | 49, 54 | Wheel selectors, VLFX, selector-dependent 16-bit index and rotation, framing, dual frost and timing defaults |
| [CHAUVET Professional Rogue R2X Wash rev. 5](https://chauvetprofessional.com/wp-content/uploads/2019/10/Rogue_R2X_Wash_DMX_Chart_Rev5.pdf) | 15 | Pan and tilt speed, 16-bit axes and dimmer, RGBW, zoom, distinct steady shutter intervals |
| [GLP impression X4 Bar 20 v1.8](https://glp.de/files/products/impression-x4-bar-20-product-data/impression_X4_Bar_20_User_Manual_v1.8_EN.pdf) | SPix 88, SPixH 89 | Twenty separate RGBW cells, reversed zoom travel, tilt, CTO, shutter and mode-specific intensity precision |

Channel sets use chart boundaries. The Studio wheel preset byte is often inside a range and would be incorrect as its starting point. Current cue and preset selections stay in Studio. The profiles use documented home values where available, including the different 16-bit pan, tilt, focus and zoom homes on the three moving profiles. Other neutral settings, such as the chosen steady-open byte on a Rogue, are Studio planning defaults.

Angles use degrees and documented CTO percentages use percent. Travel, index and relative speed without measured calibration use unitless ranges. Beam endpoints from the local fixture catalog are approximate. A channel set names a selection without supplying the manufacturer's artwork or a measured optical model. Strobe, pulse, service and unsupported ranges remain unassigned. Some profiles also park continuous axis rotation, autofocus, calibration, macros, timing or effects controls. Exporting these declarations leaves the runtime output map unchanged. Verify the actual firmware, operating mode, console interpretation, defaults and parked values independently before equipment use.

## CAD symbols

Each type includes an original static GLB icon, a primitive fallback and three SVG 1.1 projections. The GLB hangs below its local origin. The top, front and side symbols use millimetres and explicit insertion offsets. Profiles, washes, bars, strip segments and simple units use schematic shapes. Long strips display a limited number of marks. Use the DMX map for cell counts. The icon dimensions describe graphics only. Obtain measured models and approved drawings for physical clearances, mounting or load planning.

## Regression checks

Run `npm test -- src/studio/__tests__/portablePlot.test.ts src/studio/__tests__/mvrTouring.test.ts` and `python scripts/check_portable_mvr.py` with the dependencies listed in that script. Independent readers verify fixture UUIDs, patch addresses, footprints and origins. A scene writer moves one fixture 250 mm and removes Studio metadata before the return import. The comparison expects 400 fixtures, one move, the same scenic count and no other patch changes. These tests do not establish rendering or playback parity across console brands.

For a linked Studio MVR the original personality is restored only if the fixture ID, linked file, mode and complete nested archive agree. This includes the original planning format. A changed icon also invalidates the trusted link. Other readable profiles enter the external review path with output disabled. The new writer omits redundant default attributes on repeated cells so the unlinked Nightfall import stays within the existing 16 MiB expanded declaration limit.
