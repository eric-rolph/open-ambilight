# Nightfall touring patch

[Open Touring modes](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=touring&panel=modes) · [Audit every channel](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=touring&panel=coverage&tab=patch) · [Compare the generic version](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=generic)

Fresh Nightfall, the home demo and the Red Rocks seat study use the extended patch. Existing browser saves keep their rig. The Touring link has a separate autosave. Other studies can still use the generic patch.

## Try a change

1. Open **Patch → Touring modes** on the 400-unit Nightfall recording. Choose **Compact**, **Extended** or change one bank. Each manufacturer link opens the chart or manual. A mode change reallocates all seven banks from universe 1. Check the address change count, cell order, patch and routing before applying.
2. Select **Preview DMX aim** to show the motor targets used for ordinary lighting output. Audience sweeps belong to the design view. Changing this preview alone keeps manual addresses. It does not send any packets.
3. Choose **Channel audit** to download every assigned slot, role, state and available source references. **Save show** exports the current draft without changing the open project. **Apply patch** updates the project and supports Undo.
4. In **Patch → Equipment** check which units support a move. Try `cue 1 layer 1 lens focus 63%, iris 75%` in the Assistant. Review changes and edit lens focus in **Movement & optics**. Focus is normalized motor travel. Real focus distance, mounting orientation, beam shape and color need fixture-specific verification.
5. When reusing the rig for a different song, Director leaves the original demo gobo moves out of the new draft. **Keep cues** or applying an edit replaces the score. Undo restores the previous score. **Remove demo wheel cues** in Touring modes clears the unedited sample moves explicitly. A modified or protected wheel score needs separate review. A transfer preserves equivalent stationary positions across modes, warns about missing moves and refuses an incompatible protected wheel move.

## What the patch contains

| Bank | Count | Modeled product | Extended slots each | Compact slots each | Extended universes |
| --- | ---: | --- | ---: | ---: | --- |
| Overhead | 96 | Ayrton Rivale Profile V117 | 65 | 42 | 1–14 |
| Side towers | 48 | Vari-Lite VL3600 Profile IP | 54 | 49 | 15–20 |
| Rock wash | 24 | CHAUVET Professional Rogue R2X Wash | 15 | 15 | 21 |
| Floor beams | 24 | Elation Proteus Lucius | 68 | 43 | 22–25 |
| Pixel rails | 48 | GLP impression X4 Bar 20, SPixH or SPix | 89 | 88 | 26–35 |
| Wall | 128 | ENTTEC Pixelator Mini, 64 RGB cells per segment | 192 | 192 | 36–99 |
| Apron | 32 | ENTTEC Pixelator Mini, 8 RGB cells per segment | 24 | 24 | 100–101 |

The example combines 192 heads and 48 bars with 160 [logical RGB decoder segments](pixel-decoder.md). Those segments occupy 66 dedicated 128-pixel runs. They describe pixel addressing only. The decoder count, processor, cabinet model and geometry of a real venue remain unspecified. The bars expand from 16 RGB to 20 RGBW cells. The renderer samples 9,600 positions including the single-cell heads.

The [fixture charts](touring-fixtures.md) define the reserved footprint. The extended patch has 40,440 assigned slots across 101 universes. 37,176 respond to mapped controls, 744 hold settings, 240 carry fixed or gated values and 2,280 send zero. Of the mapped slots, 120 provide [fine aperture travel](touring-fixtures.md#fine-aperture-travel). **Off means zero**, which can have a device-specific function. Compact reserves 37,344 slots on 93 universes. The generic comparison reserves 29,184 on 58. A fixture needs a contiguous block, and each bank here starts on its own universe. Dividing the total by 512 understates the routing requirement.

All 192 heads map pan. With the bars, 240 units map tilt and zoom. The 168 profile units add lens focus, iris, frost, [native blade motors](touring-fixtures.md#native-blade-motors), [gobo orientation and spin](touring-fixtures.md#programming-rotating-gobos) and two independent prism drives. The 48 [VL3600 heads](vl3600.md) also offer stepped motion and VLFX animation. Enable **Match preview to patch** to see the [combined gobo patterns](touring-fixtures.md#programming-rotating-gobos) on each profile. The preview uses up to two patterns on a Rivale and three on a Lucius or VL3600. Arbitrary glass, projected blade calibration and accurate macro previews remain outside this demo's capabilities. Review the [protocol audit](control-coverage.md), [OFL archive import](ofl-archives.md) and [single-universe USB option](dmx-usb-pro.md) before specifying an interface.

This is a proposed rig. Power fields are planning placeholders derived from the [Rivale](https://www.ayrton.eu/produit/rivale-profile/), [Rogue](https://www.chauvetprofessional.com/wp-content/uploads/2019/10/Rogue_R2X_Wash_UM_Rev9.pdf#page=74), [Lucius](https://www.elationlighting.com/products/proteus-lucius) and [X4 Bar](https://glp.de/files/products/impression-x4-bar-20-product-data/impression_X4_Bar_20_User_Manual_v1.8_EN.pdf#page=33) figures. The [VL3600 current table](https://vari-lite.s3.eu-west-1.amazonaws.com/manuals/vl3600-profile-ip-series-users.pdf#page=9) gives 12.66 A at 120 V, about 1,520 VA. The app uses that number as a rough estimate in its watts field. It is not measured real power. Verify supply, inrush, circuits, supports and loads separately with the venue team.

## Repeat the software checks

On Windows, after installing dependencies, use a scratch folder for the capture (about 427 MB). The last command uses UDP on 127.0.0.1 only.

```powershell
node_modules/.bin/jiti.cmd scripts/rehearse_rig.ts production report.json capture.oad
python scripts/check_wire.py capture.oad --output wire.json
python scripts/check_rig_loopback.py capture.oad report.json --output loopback.json
npm test -- nightfallRig
```

The measured Nightfall rehearsal sampled 7,309 frames at 40 Hz across 32 cues in 182.72 seconds. The virtual receiver found zero decoded mismatches, missing cues or blackout errors. The fault test deliberately dropped 93 frames. The in-memory protocol check exercised timeouts, stale frames, malformed packets and stream termination. The separate UDP check compared 3,309,568 slot bytes from one sampled frame per cue on both protocols. All matched. These checks leave sustained network delivery, gateway behavior, latency, firmware, physical output and recovery at the venue unverified.

The automated tests also cover the three smaller patch comparisons. They count occupied universes using each mode's full chart footprint.

| Comparison | Generic slots | Profile slots | Generic universes | Profile universes |
| --- | ---: | ---: | ---: | ---: |
| 88 Rivale Extended | 704 | 5,720 | 2 | 13 |
| 120 X4 Bar 20 SPixH and 12 JDC1 Easy | 7,632 | 10,812 | 15 | 25 |
| 32 Lucius Extended | 256 | 2,176 | 1 | 5 |

The JDC1 comparison maps tilt and grouped plates. Its white center beam stays off. Laser and pyrotechnic cues remain simulation and handoff material only.
