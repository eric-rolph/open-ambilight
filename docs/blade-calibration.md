# Calibrating the blade preview

**Equipment → Blade calibration** fits a single head's projected image to a reference drawing or measurements. It works with the six [native A/B modes](touring-fixtures.md#native-blade-motors) of Rivale Profile, Proteus Lucius and VL3600 Profile IP. It starts disabled. The example uses a 1 m disk, linear travel and nominal module stops. It is illustrative, with no manufacturer measurement claim.

## Working from a reference

1. Choose a head. Use a flat reference image perpendicular to the beam with a known scale, fixed zoom and open iris. Name the source and record the open diameter in millimetres. Include the lens, zoom or drawing revision in the name if relevant.
2. In the projected image, measure clockwise from the top. Assign each numbered blade to its nearest cardinal edge. Record the shared angular offset at neutral. The two stop angles are signed **changes from neutral**. For example, a −5° neutral with stops at −65° and +53° gives −60° and +58° changes. Reverse their signs if module motion runs the other way.
3. Read each blade in its neutral local coordinates. At the top edge, extend the projected edge line to the left and right edges of the square enclosing the open disk. Measure inward from the top of the square at each station. Enter each motor's full displacement in millimetres. A precedes B clockwise by default. Select **Flip** if A is on the right. The same convention rotates around the other three edges. Keep measurements attached to their motor letters when flipping.
4. Optional half-travel readings let each end bend away from linear interpolation. Each must fall between zero and that end's full displacement. For example, a full displacement of 800 mm and midpoint of 300 mm gives 150 mm at 25% and 550 mm at 75%. Leave a midpoint empty to interpolate straight from zero.
5. Check the diagram with individual blades, an angled edge, all four edges or the selected cue's tracked endpoint. The two sliders affect this diagram only. Select **Use for this fixture and mode** and **Apply** to retain the data. Uncheck and apply to clear it.

## Playback and exchange

Use **Cues → Tracking → Blades** for actual programming. With a matching calibration and a native pose, the image follows native motor travel, including a fully open instruction. In the absence of either, generic frame cuts keep their previous behavior. A replacement mode leaves the old data inactive. Applying a fit for a new mode replaces it.

WebGL and Canvas share the resulting four clipping planes. The model clips the beam and surface image, dims lens and ambient spill by the open area and suppresses a closed gate. It also works on received console poses. Calibration never rewrites a cue or changes control bytes.

The source and measurements travel with show JSON, Studio rig bundles, Studio fixture CSV and the Studio extension in MVR, and appear in the Equipment review JSON. External MVR readers may discard the extension.

The fit assumes straight independent edges, a circular aperture, piecewise linear travel and constant geometry across zoom settings. The diagram shows open area, not luminous flux. It excludes mechanical coupling, backlash, blade collisions, lens distortion and timing lag. Verify the image against independent measurements before relying on it for rehearsal decisions.

## Repeatable offline checks

Against a locally served build, run `python scripts/smoke_equipment.py` and `python scripts/smoke_blade_projection.py` with the loopback URL as the first argument. Repeat the projection check with `--canvas` for the fallback renderer. The test imports synthetic open, half-cut and closed poses for 96 heads on the 400-fixture rig and compares the stage image brightness. It checks the rendering path without connecting to hardware. The unit tests in `bladeCalibration.test.ts` also compare the projected edges and outgoing packets for all six modes.
