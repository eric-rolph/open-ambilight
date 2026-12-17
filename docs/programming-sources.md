# Programming sources

Use **Design → Sources** beside Shared palettes for the current layer, or **Cues → Sources** for a cue. Choose the main stack or a playback, the cue or step, then the layer or cue settings. The dialog edits a private draft. **Apply changes** saves all decisions together. Cancel discards them. Undo restores the preceding show.

To see how a programmed instruction reaches a fixture, open [Explain output](show-assistant.md#explain-output). It traces the selected attribute through the cue fade, recorded playback mix and simulated channel values. Use the source editor here for keep and release decisions.

**Last section direction** shows the style, selection method, musical scene, analysis source and time range at the last [section score](show-assistant.md#score-by-section). This history travels with the cue when copied or retimed. Later edits and a new recording can change what you see. Check the author and Keep setting for each current field. The recorded suggestion pin only affects new drafts in the section editor.

## Try a protected rescore

1. Open the [Live desk example](https://eric-rolph.github.io/open-ambilight/?show=desk&at=41) and switch to Design. Set one layer's intensity to 37%.
2. In Sources, filter by **Operator edits**. Intensity should read **37% · Operator** with **Keep** selected. You can also keep a value that came from a template or an AI proposal.
3. Close Sources. In Assistant, review the editable step `rescore prism`. This generates looks on the existing timeline. Confirm the proposal and apply. The edited layer retains its target and intensity. Inspect neighboring layers for new programming.
4. Open Sources again. Clear **Keep** on intensity and apply. A new Assistant command may now edit it. A subsequent manual adjustment claims the field again.
5. For a different level of detail, open the [400-fixture tracking rehearsal](https://eric-rolph.github.io/open-ambilight/?show=tracking&cue=2). Pick a fixture and parameter. Follow the source and next instruction. For a cell, check both its own instruction and the level or color inherited from its parent.

## What the labels mean

| Label | Meaning |
| --- | --- |
| Operator | A person edited the value in Studio. Kept by default. |
| Template | A built-in example or factory design supplied the value. |
| Assistant | An Assistant proposal or supported model edit supplied it. Accepting a proposal retains its source. |
| Director | A score or automated arrangement supplied the value. |
| Unknown | There is no recorded source for this field. Older saves and imported material can have this label. |

An author describes the last stored decision. Keep controls future regeneration. Neither is a live ownership indicator. A fixture can have a layer value, an active tracked move, a fade and competing playback claims. Use [Tracking](cue-tracking.md) for the fixture instruction and [Live → Track](live-playbacks.md#track-individual-attributes) for competing playbacks. Use Output check to inspect the result of blending and timing. A kept intensity is a stored value. Master levels, another playback, audio response and blackout can still affect its output.

## Choosing the scope

- Keep a single field such as zoom or a musical control such as arc motion. Use **All fields** to preserve an inherited or default setting. A manual removal also counts as an edit.
- **Layer stack** preserves the complete mix during regeneration. Removing or reordering layers sets this protection. Release it under cue settings to allow individual changes. Recorded overlays and linked values retain their structure. Manage links in Shared palettes and whole-cue locks in Song arc.
- Complex fields such as a focus path, choreography, cue focus map, transition or framing arrangement are kept as a unit. Use the fixture editor to program separate pan, tilt, wheel, blade or emitter lanes. An individual tracked move has its own author and protection flag.
- An unlocked fixture move can be changed by an explicit Assistant command. A full score rebuild carries existing instructions and also checks the time spans of operator holds. A released cell can still inherit a protected fixture value.
- A direct proposal that conflicts with a kept edit is rejected as a unit. Review the cue and layer, adjust the command, or explicitly release the field. A deliberate new project or file replacement has a separate confirmation path.

## Rebuilding a performance

Show Director displays a review of retained edits, carried instructions and conflicts. Live takes are checked when kept. Studio matches cues by stable ID, then exact time, then a unique match within 10 ms. The check runs again before replacing the saved score. If a tracked boundary or protected edit cannot be placed, keep the old timing with Assistant's `rescore` command or revise that decision in the original show.

Within a cue, regeneration prefers the same layer identity. It considers a unique compatible target and name next. An unmatched protected layer stays in the stack with its original target. Programmed fixture and cell instructions remain separate from the generated layers. A preview with protections is disconnected from live output until reviewed and kept.

Native show files and cue packages carry optional `program` data on cues, layers and playback steps. It records a default author, per-field overrides and explicit keep or release decisions. Sparse fixture instructions store their own values, operation and owner under `tracking`. The metadata records current authorship. Undo history stays separate. External interchange formats can omit these fields. Keep a native copy.

## Verification

Use `npm test` for engine tests. With a local build served at the given address and Playwright Chrome available, run `python scripts/smoke_programming.py http://127.0.0.1:5297/` for a muted editor rehearsal. The script checks saved data, undo, a conflicting command, a permitted rescore and Director review. The [provider check](ai-tracking-check.md) also replays a model's fixture commands against a later human zoom decision. These tests do not connect to venue hardware.
