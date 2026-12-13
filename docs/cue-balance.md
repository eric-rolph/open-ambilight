# Cue balance and color stories

Press **M** in Studio or choose **Show file → Cue balance**. Start with the [festival drop](https://eric-rolph.github.io/open-ambilight/?show=balance&cue=9) or the [120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=balance&rig=strip&cue=9). These examples have their own browser saves.

## Rehearse a color story

1. Choose **All fixtures** to grade the full look. Choose **Pixel fixtures** to leave the moving heads and spots alone. The zone list shows how many fixtures lit up at least once during three samples.
2. Choose **Color story**. Try **Prism** for the first drop. The lower row shows proposed colors. Select a swatch to inspect the corresponding cue. The numbered row above shows the current draft.
3. Select **All looks**, **Current look**, or set **Range** in the zone inspector and choose the first and last looks. A range must include the previewed look. Set the strength and choose **Preview story**. Each colored cue receives a separate hue and saturation edit. The whole pass has a single undo.
4. Press **A** for Before / After. **Space** starts or pauses the rehearsal. The speaker enables audio. **Follow** continues through the song with incoming cue fades. Outside Follow, playback loops the selected look at full cue mix. Moving a fader during Follow returns to a loop so the edit stays on that cue.
5. Adjust a specific look, then **Apply edits**. **Show** downloads the current preview as a Studio show file, including changes you haven't applied yet. Keep the audio file separately.

You can change all eight chapter hues. Move a slider or enter degrees in the **Chapter colors** panel. The number beside each hue counts looks in that chapter. In the Windows launcher, try “Blue intro, violet build, magenta drop, amber breakdown and a gold finale.” Choose **Draft** and adjust the model's choices before **Preview story**. This request sends your description, zone, tempo, chapter counts and estimated mean hues to the local model.

Copy the `arc` line to reuse a progression on another zone or stage. The values are opening, groove, build, suspension, drop, breakdown, climax and afterglow in that order. For example, paste `arc 220 195 270 200 330 40 50 225`, then choose **Preview story**. The chapter values guide the progression. Strength, position in a phrase, existing colors and later visits to a chapter influence individual looks.

The four progressions use the Director's chapter tags, then familiar cue names and finally position in the song. Repeated sections vary in hue. The rail estimates color from routed layer swatches, blend, brightness and existing adjustments. Animation, clipping and audio can change the rendered result. Inspect the stage and meter before saving.

| Story | Opening | Build and release | Finish |
| --- | --- | --- | --- |
| Polar fire | Deep blue | Indigo tension into orange | Gold, then blue |
| Prism | Violet | Blue, a brief yellow-green suspension, then pink | Warm finale into violet |
| Midnight orchid | Purple | Magenta changes to green | Gold and orchid |
| Ember & gold | Red | Copper and amber | Yellow to ember |

Stories preserve gain. They skip black, neutral white, muted routes and looks without colored signal in the palette estimate. A color story edits the selected zone. A white beam in a multicolor cue stays white. A tinted beam can still change. Choose a narrower zone to protect it.

## Transfer the same look to a different stage

Open [Silhouette on the guest rig](https://eric-rolph.github.io/open-ambilight/?show=balance). On a fresh save, choose **Pixel fixtures → Trim to source**. The 88-fixture reference is 7.2% mean pixel level. The 400-fixture guest rig reads 30.6%. A 24% pixel gain gives 7.4% on the guest rig and leaves the 192 heads unchanged. **Source** shows the smaller rig, **Before** the guest rig as opened, and **After** your edits.

For your own show, use [Rig transfer](rig-transfer.md) and run the render check. Select the bar or row for a cue or playback step and choose **Balance look**. **Keep edits** returns to the transfer and runs the check again. Transfer undo restores the previous draft. Save the destination show to retain these grades. The map file carries fixture assignments only.

Trim searches lower whole-number gains for a close match to the reference's overall pixel mean. It can only reduce signal in the selected zone on the current look. It cannot create missing light or make two different rigs look identical. Check that the zone is the one you want to reduce.

## Read the meters

- **Fixture mean** gives each fixture an equal vote. Use it to check whether a soloist's lighting has changed. The table separates heads and spots from pixel fixtures.
- **Pixel mean** gives each pixel an equal vote across the rig. A large dark video wall can make this number very low during an intentional solo. Compare cues 8 and 12 before raising anything.
- **Zone share** measures the selected zone's contribution to the sum of pixel levels. Zones overlap. A matrix may belong to All fixtures, Pixel fixtures, Matrices and Center stage.
- **Full scale** counts zone samples with at least one channel at 255. This can be intentional. **Zone peak** is the highest sampled channel.
- **Fixtures** lists the current zone in descending level order. Search by number or name to isolate a row for inspection. Selecting a fixture highlights it in the preview. Edits still target the zone named above the faders. **CSV** exports all zone and fixture readings for the look.

Each sample uses the maximum RGB channel of each pixel at 3%, 38% and 82% of the cue, with muted fixtures counted as dark. A fixture counts as lit if any sample exceeds 2 on the 0–255 scale. The meter uses the loaded file or a generated Nightfall signal. It excludes the incoming fade and any simultaneous busking. These readings describe digital signal. They cannot predict illuminance, beam throw or perceived brightness in a venue.

Choose a playback in the cue stack selector to edit its steps independently. Playback steps use the stored fader and an isolated loop of up to four seconds. Multiply filters are shown using Replace for visibility. Their live blend remains Multiply. Rehearse the complete layered result in Live before relying on it.

## Direct the edit

Gain and saturation run from 0 to 200%. Hue runs from −180° to 180°. Values on overlapping zones multiply for gain and saturation and add for hue. **Reset** clears the selected zone only. **Copy** and **Paste** move the three settings together. Drag the hue ring to set an offset. Use **−30°**, **+30°** or **Opposite** for relative changes across a range.

In the Windows launcher with [local AI enabled](../STUDIO.md#local-model-setup), try “Keep the heads, dim the wall to 20%” or “Give the video wall a richer, cooler tone without changing its brightness.” Click **Draft**, check the editable command and choose **Preview**. The balance assistant sees the brief, selected scope, zone identifiers, counts, sampled tint and levels and the current look's settings. For a range the measurement comes from the previewed look. It has no image of the performer or stage. Specify the fixture family or position that should change.

Hosted Studio supports the same editable commands. Set the range or playback first. Use one line per zone. For example, on cue 17 use

```text
balance cue 17 matrix gain 20
balance cue 17 strip saturation 125 hue -25
```

Or select playback 4, step 2 and enter

```text
balance playback 4 step 2 heads gain 65
```

The [Show assistant](show-assistant.md) also accepts balance lines alongside other programming. Native JSON, production archives, scene and playback packages retain settings. Production ZIPs include `lighting/balance.csv` when grades are present. Older releases may ignore them. Recheck group membership after moving to another rig.

## Verification

Build Studio and run `python scripts/smoke_balance.py http://127.0.0.1:5191/` against the local server with Python Playwright and Chrome. The isolated browser is muted and sends no device frames.
