# Choreography

Open the [400-fixture stage](https://eric-rolph.github.io/open-ambilight/?show=motion&cue=9) or the [120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=motion&rig=strip&cue=9). Both start at **Electric dawn** in a private, muted preview. To edit your own show, press **J** or click **Motion** beside Layers in Design. You can also click the project name and search for “motion”.

To keep a pool of light on a performer, [draw a focus path](focus-paths.md) using stage coordinates. An active path takes precedence over automatic movement for the assigned heads. You can still shape light levels and optics in Choreography.

## Try the transition into a drop

1. Choose **First ascent** in the cue list. Select a moving layer, choose **Compose → Fit cue** and try **Gather**. The beam fan contracts as the intensity rises. The strip shows changes in color and intensity. Physical pan and zoom only apply to fixtures with those capabilities.
2. Go to **Electric dawn**, choose **Unfold**, then switch **Cue loop** to **Transition**. This gives you up to four beats before the cue and three after its end. Use the speaker for local monitoring. **Original** and **Draft** compare the same time on the stage. The graph stays on your draft.
3. Select **Intensity**. Drag a point or double-click an empty beat. Open **Keys** for exact values. Choose **Smooth** for gradual changes, **Linear** for a constant rate or **Hold** for a cut at the following key. Use **Match last key to first** to close a loop whose endpoints differ.
4. Choose **Trim**, set **Travel** to 70% and click **Trim draft**. This keeps each key's timing and reduces its travel by 30%. The status shows how many values hit their limits and how many layers had no keys. Trim resets its controls after each pass. Use **Undo** to back out a pass.
5. Review **Full song** before applying. **Apply** commits the whole draft in one undoable operation. The download button saves a complete draft show without applying. **Compose → Save shape** exports one reusable curve. To reuse it, choose **Open shape**, select the destination and press **Paste**.

When no text or number control has focus, Space pauses or plays, left and right step between keys, and Shift with left or right changes cue. Ctrl or Cmd with Z undoes a draft edit. Shift with that combination redoes it.

## Try a show style

1. Open **Motion → Looks**. Choose **Live · Bass concert** on the stage or **Holiday · Snow garden** on the strip. **Select song leads** targets one lead layer per cue without changing the draft. Use the **Cues** and **Layers** menus to narrow the selection.
2. Leave **Follow cue sections** selected for a sequence of different patterns. Looks reads section labels such as Build or Drop. For unlabelled cues it uses opening and closing positions and changes in light level. You can also pick a single pattern like **Fine sparkle** and choose **Fit cue** for one pass.
3. Pick a style palette, keep existing colors or click the three swatches to mix your own. **Replace linked colors locally** lets the selection use new colors while other uses of the shared palette stay linked. Leave it unchecked to preserve all color links.
4. Click **Try in draft** and compare **Original** and **Draft**. Adjust the resulting curves in **Keys**, **Trim** or **AI**. Undo and redo are available before **Apply**. A second look replaces the pattern and keys on the new selection. Cue timing, fixture patch and shared library stay intact.

Looks skips locked cues, saved reference passages, marked cues, live overlays, disabled or dark layers and multiply layers. Review existing movements and transitions in the full show. **Double strobe accent** is a manual single-cue option with two intensity peaks per trigger. It has no shutter command and is excluded from automatic styles. Cue loop repeats the preview.

## Follow a real recording

Open [Director](https://eric-rolph.github.io/open-ambilight/#director) and select a music file. **Keep these cues** opens an editable project. **L → Score music** can also analyze a group of recordings on the same rig. A file lets the scanner examine future events. A live PC feed can only react to events it has heard. Keep the recorded live cues before opening Choreography.

The scanner compares the sequence of pitches within beats and the placement of drum attacks. A returning phrase can keep its accent color while the lead trades places with another group. With several detected drops, the last one becomes the climax. Musical sections and repeated phrases are estimates. Review the shape and timing against the waveform.

- **Same phrase** uses the detected family, including related cues in other sections. Editing cue notes does not break the link. The option is unavailable without a family.
- **Same section** uses the opening section label in the cue notes or falls back to the cue name. Use **Range** to restrict a change to specific cue numbers.
- **Lead** follows the generated lead or gather layer and defaults to the top layer. **This number** keeps the layer position across cues. **Same target** matches the target group. Check the selection count before previewing.
- **Score selection** generates movement for each matched section and role. Choosing a specific shape replaces the gesture on each matched layer. **Keys**, the graph and **Reverse** edit just the selected layer. **Trim** changes existing keys in the selected scope and leaves unkeyed layers alone.

File-based projects can store the pickup and a SHA-256 fingerprint. In Design, opening a saved show and selecting the identical recording restores its grid even after a rename. A different recording opens a fresh analysis. This requires browser support for secure hashing. The exported show never contains the audio. Hold Shift while dragging a cue boundary on the main timeline to snap to the beat grid.

## Direct an edit

The hosted editor includes the scanner, automatic scoring and editable commands. With [local Studio and LM Studio](../STUDIO.md#direct-a-song-with-ai), open **AI**, describe a change and click **Draft with AI**. The motion request uses the brief, section, tempo, length, playback mode and selection counts. It does not send audio, fixture names or the full project to the model. Review the returned lines before **Preview on selection**. Tweak keys or trim again before **Apply**.

| Intent | Example |
| --- | --- |
| Design a build | Build a rising 16 beat phrase and narrow the zoom toward the drop. |
| Change just one point | Set key 2 intensity to 65 percent. |
| Keep the hand-drawn pattern | Reduce travel by 30 percent and increase intensity by 10 percent. |
| Adjust optics and color | Raise zoom by 5 degrees and rotate hue by 20 degrees. |

Try this in **Motion commands** on either site.

```text
shape climb 16 once 90
curve level 25 45 70 90 100
curve zoom 40 30 20 10 5
```

A shape starts a fresh phrase. A curve sets five values at the start, quarter, midpoint, three quarters and end. Existing key times remain, with extra keys inserted for missing sample positions. To adjust existing points only, use a separate pass such as `key 2 level 65`. Relative changes also use a separate pass.

```text
scale travel 70
offset hue 20
```

Scale uses percentages of the previous value. Offset adds degrees for zoom and hue, or percentage points for the other lanes. Each trim line addresses a different lane. Unsupported combinations and values outside the command ranges are rejected.

## File and playback details

The optional `choreography` object on a Studio layer stores `beats` (0.125–1024), `loop` and 2–32 strictly ordered `keys`, starting at zero and ending at the phrase length. A standalone `.motion.json` wraps it as `{"format":"open-ambilight/motion/1","shape":...}`. Whole-show exports, set lists and production packages retain the curves. Keep a backup before opening a show in older software.

| Key | Stored value | Meaning |
| --- | --- | --- |
| `at`, `ease` | beats, `smooth`, `linear` or `hold` | Position and interpolation to the next key |
| `level` | 0–1 | Multiplier on the programmed level |
| `hue` | −180 to 180 | Degrees of palette rotation |
| `travel`, `spread`, `phase` | 0–1 | Movement range, pattern width and offset |
| `zoom` | 2–60 | Beam width in degrees, subject to fixture limits |

A cue starts the layer's beat clock. Speed zero freezes path rotation. Positive speed rounds to whole turns per phrase. Other musical responses and the fixture motor model still apply. One-shot curves hold their final values. A new cue can interrupt a longer phrase.

Use Preview to check changes. A working animation does not verify fixture modes, cable assignments, power or response on real hardware. Audience-facing paths and special effects such as lasers and pyrotechnics stay in simulation. See the [production limits](../WORKFLOWS.md) before connecting outputs.

## Reproduce the checks

After `npm run build`, run `python scripts/smoke_relink.py`. With the local site running, `python scripts/smoke_choreography.py` exercises both rig sizes, the graph, file exchange, relative edits, draft history and the phone layout. For a graphics test, use `python scripts/smoke_gpu.py --motion --viewport 1280x800 --dpr 2 --min-fps 60`. The optional `--amd-vulkan` flag selects the integrated AMD driver on the Windows test machine. Record the renderer, quality and internal resolution with each sample.
