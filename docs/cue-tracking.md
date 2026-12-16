# Cue tracking

The source inspector follows stored targets, releases, parent values and the next instruction. For layer authors, linked looks and AI regeneration rules, see [Programming sources](programming-sources.md).

[Open the Nightfall tracking rehearsal](https://eric-rolph.github.io/open-ambilight/?show=tracking&cue=2) to try the editor on 400 fixtures and 32 cues. The practice show has its own browser autosave. The main Nightfall concert stays unchanged.

## Try one change

1. In **Cues → Tracking**, choose fixture 1. Read down **Level**. Cue 1 sets 40%, cue 2 takes it to 70% for one cue and cue 3 restores 40%. The amber **Color** comes from cue 1.
2. Click the **40%** in cue 4. **From Q03** jumps to the instruction that supplied that value. Set it to 55%. The highlighted range stops before the block in cue 5.
3. Click **Color** on cue 3 and select **Cue only**. Pick a new color. Review where the blue in cue 4 takes over. Switching cells retains the first valid change in your draft.
4. **Apply 2 edits** holds the selected cue. Use **Follow** to resume the timeline. A single Studio **Undo** reverses both changes. To leave the original intact, choose **Cancel** before applying.

You can also open **Cue tracking** from a fixture inspector. Search by number or name. **With moves** limits the fixture menu to those with stored instructions. A lilac value is stored on that row. A teal arrow points to the source cue. A lock marks a value protected from assistant edits.

## Work with a fixture

The rehearsal copy patches a Rivale Profile in 42-channel mode at fixture 1. In **Position** watch pan narrow from 36° to 18° at Q02, then return at Q03. **Beam** narrows zoom from 26° to 8° for the same cue. Move either axis independently. The editor limits travel to the supported range of the selected fixture and Studio’s simulation. A quarter-turned motorized bar still uses its local **Tilt** control.

| Bank | What changes |
| --- | --- |
| Light | Fixture level and RGB color supply defaults across the fixture. |
| Position | Absolute pan and tilt in degrees. Releasing one axis leaves the other intact. |
| Beam | Mapped zoom and six preview patterns, including open. Artwork is simulated and never selects a DMX wheel. |
| Wheels | Choose a factory slot, then its index or rotation on supported drives. Slot 0 opens that wheel. Release returns to its patch setting. This affects DMX when output is connected. |
| Prisms | Choose independent circular and linear inserts, orientation or rotation. The VL3600 adds stepped motion. |
| Blades | Set eight A/B motor ends and a separate module turn on supported profiles. |
| Emitters | Choose a one-based cell. Its own level and color take precedence over that stack’s fixture defaults. Release the cell field to inherit the parent. A dimmer-only cell offers level control. |

The supported fixed wheels are Rivale 42/65, Proteus Lucius 43/68 and [VL3600 49/54](vl3600.md). Current modes also expose index and rotation. The gobo timing window switches positions discretely at halfway. It never sweeps through neighboring channel values. Check stored moves after changing modes. Preview artwork and rotation rates are approximate.

## Choose how far an edit travels

| Operation | What happens to this attribute on this fixture |
| --- | --- |
| **Track** | The new value continues until the next instruction or the end of the show. |
| **Cue only** | Studio stores the previous value on the next cue as a restore, unless that cue already has an instruction. Restoring **Layers** resumes animation. |
| **Block** | Store the current tracked value here to stop earlier changes from crossing this cue. |
| **Release** | Let the animated cue layers drive the attribute again. A release remains in force until the next instruction. |
| **Clear** | Delete the instruction on this row. The preceding source becomes active again. A separate restore on a later cue stays in place. |

**Add to draft** puts a proposal into the list for inspection. **Undo draft** clears the current proposal or undoes the last staged edit. Studio checks for changes in another tab before saving. If a conflict appears, keep a note of your draft and reload the current project before reapplying it.

## Program a range in a single edit

In **Cues → Tracking**, or when editing a tracked playback step, select an attribute and turn on **Apply to a range**. Include the selected fixture and, for emitters, the selected cell. Use Studio numbers in the order you want, including descending runs like `8-1` and lists like `1, 3, 5-8`. Each number can appear once. A draft can target up to 8,192 fixture and cell combinations per edit.

Try the following in the Nightfall tracking rehearsal.

1. At Q02, choose fixture 1 and **Position → Pan**. Set **Fixtures** to `1-7`, enter −30° in the angle control and 30° in **Fan end**. Choose **Cue only**. Fixture 4 lands at 0°. The draft adds six restores at Q03 because fixture 1 already has an instruction there. **Add to draft** keeps all seven edits together.
2. At Q02, choose fixture 193 and **Emitters → Level**, cell 1. Select **Apply to a range**, set **Fixtures** to `193-194`, **Cells** to `4-1`, the level to 10% and **Fan end** to 80%. The fan runs through the four cells of fixture 193 before moving to fixture 194. Leave the end blank for a uniform value.
3. Check the preview for the first, middle and last targets. The table highlights the selected lane. Other lanes can have different tracking boundaries. **Add to draft** resets the range so a subsequent edit starts with one target. **Undo draft** discards the entire last range. **Apply** commits all staged changes together.

Numeric fans interpolate levels, angles and native motor travel linearly. RGB colors, patterns, wheel selections and speeds repeat unchanged. Studio checks every selected target before staging any of them. A wheel selection can cross modes of the same product only if the named slot, DMX detent and required drive agree. Blocks capture each target's own tracked value. Clear requires a stored instruction at every target. When a cell returns to a tracked fixture value, its row shows that value and the editor identifies the source cue. In a playback, **Unclaimed** lets other sources compete for the lane.

## Direct an assistant

Open **Show assistant** with **Ctrl+K** or **Cmd+K**. Use **Examples → Tracking**, or review a command on an unprotected fixture. For example, these three steps give fixture 2 a blue wash, put a single peak on cue 2 and let the layers choose its color again in cue 4.

```text
cue 1 fixture 2 color #548aff track
cue 2 fixture 2 level 70% only
cue 4 fixture 2 color release
```

With the local launcher and a model configured, try “Cue 2 only, set fixture 2 to 70%.” Review the proposed command and output before applying. Direct commands work without a model.

- New operator moves default to **Protect from AI edits**. To unlock a carried instruction, jump to its source cue and clear the checkbox there. To protect only a later portion, store a block there. An assistant move can be protected without changing its recorded author.
- A proposed edit to the current show cannot replace a protected instruction or shorten or extend its interval. Studio checks each lane separately, including playback steps. A protected release preserves the decision to follow the underlying look. The underlying look can still change.
- While any instruction is protected, **Show Director** runs as a disconnected preview. **Keep cues** checks the generated boundaries and instructions. Director matches stable cue IDs first, then exact or unambiguous time matches within 10 ms. An unresolved boundary stops the save. Keep the existing timings or revise the conflicting instruction.
- These locks apply to tracked programming in the existing score. A human can edit it, clear it, or deliberately replace the project. Export a show file before replacing a show.

## Read the output correctly

The grid describes the main cue list before crossfades and masters. Level sets the peak RGB component on **every cell** of the chosen fixture. A nonzero value can light previously dark cells, including cells outside the current layer selection. They use white unless a color is tracked. Color preserves the peak of each cell, so it cannot light a dark fixture by itself. Use **0%** for darkness. Check the result on a moving image or a patterned strip before applying a fixture-wide override.

The renderer resolves each side of a transition independently. Seek, GO, and the local player use the same instructions. Enabled state, solo, the fixture profile, other playbacks, later effects, masters and blackout can affect the final result. Inspect competing sources under [Live → Track](live-playbacks.md#track-individual-attributes).

Use these examples one at a time on unprotected fixtures with the required controls. The fourth command calls a physical fixed wheel on a supported profile. The last command requires a tracked playback with at least two steps.

```text
cue 2 fixture 1 pan -15 only
cue 2 fixture 1 zoom 18 track
cue 2 fixture 1 gobo dots only
cue 2 fixture 1 fixedgobo 1 only
cue 2 fixture 2 cell 3 color #0000ff track
executor 1 step 2 fixture 1 tilt 12 only
```

### Use ranges in the assistant

These are examples for a compatible patch. The first line fans three heads across the stage, the second selects the same wheel position on matching models, and the third gives three emitters separate levels. The fourth asks the second step to reclaim only the middle emitter's level.

```text
cue 2 fixtures 1-3 pan -30 to 30 only
cue 2 fixtures 1-3 indexedgobo 2@reverse33 track
executor 1 step 1 fixture 4 cells 4-6 level 20% to 80% track
executor 1 step 2 assert fixture 4 cell 5 level
```

Reverse the range to reverse its order. A numeric fan interpolates linearly, with fixtures first and cells inside each fixture. Use one contiguous range per selector in the assistant. The manual editor also accepts lists. Each command supports up to 8,192 targets. A protected or incompatible member stops the whole proposal. Each accepted target becomes a separate editable move. The assistant cannot fire a live Assert.

For a repeatable model test, see [AI tracking check](ai-tracking-check.md). For the full show and local packet tests, see [rehearsal evidence](tracking-verification.md).

A show file stores sparse `tracking` entries keyed by fixture ID on each cue. A missing attribute inherits its previous source. A stored `null` returns control to layers. Rig transfers remap fixture IDs. Review the transferred show against the actual patch before use.

For the design background see [the console comparison](console-study.md). For offline verification, run `python scripts/smoke_tracking.py` with a built preview at `http://127.0.0.1:5284/`, Python Playwright and Chrome. This check uses a separate browser context with audio muted. It verifies exported cue data, assistant commands and editing conflicts. It does not run physical equipment or call a model.
