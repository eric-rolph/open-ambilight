# Cue tracking

[Open the Nightfall tracking rehearsal](https://eric-rolph.github.io/open-ambilight/?show=tracking&cue=2) to try the editor on 400 fixtures and 32 cues. The practice show has its own browser autosave. The main Nightfall concert stays unchanged.

## Try one change

1. In **Cues → Tracking**, choose fixture 1. Read down **Level**. Cue 1 sets 40%, cue 2 takes it to 70% for one cue and cue 3 restores 40%. The amber **Color** comes from cue 1.
2. Click the **40%** in cue 4. **From Q03** jumps to the instruction that supplied that value. Set it to 55%. The highlighted range stops before the block in cue 5.
3. Click **Color** on cue 3 and select **Cue only**. Pick a new color. Review where the blue in cue 4 takes over. Switching cells retains the first valid change in your draft.
4. **Apply 2 edits** holds the selected cue. Use **Follow** to resume the timeline. A single Studio **Undo** reverses both changes. To leave the original intact, choose **Cancel** before applying.

You can also open **Cue tracking** from a fixture inspector. Search by number or name. **With moves** limits the fixture menu to those with stored instructions. A lilac value is stored on that row. A teal arrow points to the source cue. A lock marks a value protected from assistant edits.

## Choose how far an edit travels

| Operation | What happens to this attribute on this fixture |
| --- | --- |
| **Track** | The new value continues until the next instruction or the end of the show. |
| **Cue only** | Studio stores the previous value on the next cue as a restore, unless that cue already has an instruction. Restoring **Layers** resumes animation. |
| **Block** | Store the current tracked value here to stop earlier changes from crossing this cue. |
| **Release** | Let the animated cue layers drive the attribute again. A release remains in force until the next instruction. |
| **Clear** | Delete the instruction on this row. The preceding source becomes active again. A separate restore on a later cue stays in place. |

**Add to draft** puts a proposal into the list for inspection. **Undo draft** clears the current proposal or undoes the last staged edit. Studio checks for changes in another tab before saving. If a conflict appears, keep a note of your draft and reload the current project before reapplying it.

## Direct an assistant

Open **Show assistant** with **Ctrl+K** or **Cmd+K**. Use **Examples → Tracking**, or review a command on an unprotected fixture. For example, these three steps give fixture 2 a blue wash, put a single peak on cue 2 and let the layers choose its color again in cue 4.

```text
cue 1 fixture 2 color #548aff track
cue 2 fixture 2 level 70% only
cue 4 fixture 2 color release
```

With the local launcher and a model configured, try “Cue 2 only, set fixture 2 to 70%.” Review the proposed command and output before applying. Direct commands work without a model.

- New operator moves default to **Protect from AI edits**. To unlock a carried instruction, jump to its source cue and clear the checkbox there. To protect only a later portion, store a block there. An assistant move can be protected without changing its recorded author.
- A proposed edit to the current show cannot replace a protected instruction or shorten or extend its interval. The level and color are checked separately. A protected release preserves the decision to follow the layers. The layers themselves can still change.
- While any instruction is protected, **Show Director** runs as a disconnected preview. **Keep cues** checks the generated boundaries and instructions. Director matches stable cue IDs first, then exact or unambiguous time matches within 10 ms. An unresolved boundary stops the save. Keep the existing timings or revise the conflicting instruction.
- These locks apply to tracked programming in the existing score. A human can edit it, clear it, or deliberately replace the project. Export a show file before replacing a show.

## Read the output correctly

The grid describes the main cue list before crossfades and masters. Level sets the peak RGB component on **every cell** of the chosen fixture. A nonzero value can light previously dark cells, including cells outside the current layer selection. They use white unless a color is tracked. Color preserves the peak of each cell, so it cannot light a dark fixture by itself. Use **0%** for darkness. Check the result on a moving image or a patterned strip before applying a fixture-wide override.

The renderer resolves each side of a transition independently. Seek, GO, and the local player use the same instructions. Enabled state, solo, the fixture profile, other playbacks, later effects, masters and blackout can affect the final result. The trace currently covers **fixture level and RGB color on the main cue list**. Position, zoom, gobo, individual emitters, independent executor ownership and console-style Assert remain separate work.

A show file stores sparse `tracking` entries keyed by fixture ID on each cue. A missing attribute inherits its previous source. A stored `null` returns control to layers. Rig transfers remap fixture IDs. Review the transferred show against the actual patch before use.

For the design background see [the console comparison](console-study.md). For offline verification, run `python scripts/smoke_tracking.py` with a built preview at `http://127.0.0.1:5284/`, Python Playwright and Chrome. This check uses a separate browser context with audio muted. It verifies exported cue data, assistant commands and editing conflicts. It does not run physical equipment or call a model.
