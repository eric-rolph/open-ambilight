# Show assistant

Use **Ctrl+K** or **Cmd+K** in Studio, or choose **Show file > Show assistant**. Disconnect output, stop timecode chase and let any pending Director score finish first.

## Rehearse an edit

1. Select a cue and layer before opening the assistant. Check the selection shown above the editor. With Director running, you start from a snapshot of its score at the current song position.
2. Type one command per line or choose **Examples**. The **Looks**, **Timing**, **Rig**, **FX** and **Show** tabs add editable steps. Clear the editor before choosing a replacement show.
3. Choose **Preview steps** or press **Ctrl/Cmd+Enter** in the steps box. Switch between **Original** and **Proposed**. Pick a cue on the ribbon to loop it. Use **Follow** to track the song’s relative position, **Top plot** to check placement or **Pixels** to inspect a strip.
4. Read **Review changes**. Check the field values, muted count, universe count and any **Show check** warnings. Use the pencil to correct a step and preview again. Each preview runs the full draft against the original show.
5. For removals, a replacement show or a rescore, use **Save original** beside the confirmation to download the starting show if you want a separate copy. Review the plan and tick the box. **Apply changes** commits the plan as one edit and holds the previewed cue in Design. **Apply & keep** keeps the edited Director snapshot. **Undo** restores the previous saved show. **Cancel** discards the draft.

Use **Save** to download a text file or **Open** to review saved steps against the current show. **Previous** restores an earlier draft after opening, clearing or generating new steps. Fixture and cue numbers depend on the open show.

On a large screen, drag the slider beside the cue name to inspect a moment with the preview paused. The demo uses the energy of the selected musical moment. Files and live sources use the current audio input. **Follow** synchronizes the preview with the playing track. Looping a cue leaves the audio transport alone.

For [FX steps](effects-timeline.md), use `fx add laser drop 4` and `fx last color teal`. **Preview clip** jumps to its active interval. Use `fx score festival` to replace the effects draft. AI can request changes to the preview only. The local model sees summaries of up to 16 visual clips in addition to the cue context.

## Four plans to try

Paste one block at a time. Try the first and last examples on the Arena stage. The middle two **replace the show** if applied.

### Put the selected layer on the kick

The two-beat fade applies to the whole cue.

```text
cue current layer current amber, gold, effect pulse, signal kick, level 85%
cue current fade 2 beats
```

### Build a 120-pixel strip show

The new cue copies the look playing at eight seconds. Its first layer changes to slow teal, blue and violet veils.

```text
start strip120
show name Pocket Aurora
bpm 120
rescore candy
insert cue at 0:08 Night tide
cue "Night tide" layer 1 teal, blue, violet, effect aurora, half speed
cue "Night tide" fade 2 beats
```

### Lay out eight moving heads and two strips

The new tracer layer goes to the top of cue 1. Each strip has 120 pixels.

```text
start blank
venue 24 10 14 stage
add 8 moving_head truss
add 2 strip wings 120
fixtures truss spread 12 88
fixtures wings spread 5 95
group wings 70%
rescore prism
cue 1 add layer truss Twin tracers
cue 1 layer 1 effect tracer, cyan, pink, signal kick, blend add
```

### Make room for a larger touring mode

Move the selected addresses past the rest of the patch before increasing the channel count. **Check the new addresses.** These eight fixtures start muted after the swap.

```text
fixtures 1-8 patch auto
fixtures 1-8 swap vl3600-54
fixtures 1-8 name Downstage
fixtures 1-8 zoom 12
```

## Command reference

Replace uppercase placeholders with your values. `C`, `L` and `F` stand for a cue, layer and fixture selection. Numbers start at **1**. Each line sees the results of earlier lines. Inserting a cue or adding a layer can change later numbers. `current` follows the original selection. After `start` the selection resets to the first cue and layer. Use explicit layer numbers after a rescore.

| Selection | Accepted forms |
| --- | --- |
| Cue | A number, `2-4`, `current`, `all`, a section such as `drop` or a name such as `"Night tide"`. Names and sections may match several cues. |
| Layer | A number, range, `current`, `all`, quoted name, group or `lead`. Lead falls back to layer 1. Group matching skips layers with individual fixture masks. |
| Fixtures | A number, `1,3-5`, a group or `all`. Use numbers only for a layer mask. |
| Groups | `truss`, `wings`, `center`, `floor`, `rim`, `ambient`. |

### Whole show

| Command | Result |
| --- | --- |
| `start TEMPLATE` | First line only. Try `arena`, `strip120`, `theatre`, `amphitheatre`, `winter` or `blank`. Add fixtures to a blank show. The Show tab includes [Red Rocks studies](red-rocks.md) with fixture packages. |
| `rescore STYLE` | Replaces all cue layers while keeping cue starts, fades and focus. Requires an enabled fixture group. Uses matching song analysis when available, otherwise the cue arrangement. |
| `show name TEXT`, `bpm N`, `master N%`, `group GROUP N%` | Set the show name, tempo from 40 to 240 BPM or levels from 0 to 100%. |
| `duration SECONDS`, `retime SECONDS` | Duration changes only the end. Retime scales cue starts and fades together. Use 1 to 86,400 seconds. |
| `venue WIDTH HEIGHT DEPTH BACKDROP`, `scenic on` | Dimensions in metres from 1 to 1,000. Optional backdrop is `stage`, `rock` or `black`. Scenery accepts `on` or `off`. |

Score styles are `prism`, `nocturne`, `inferno`, `chrome`, `lagoon`, `candy`, `velvet` and `ice`.

### Cues and layers

Use seconds, `0:14.5`, `2 beats` or `8 bars`. A bar has four beats. Set BPM before entering musical times.

| Command | Behavior |
| --- | --- |
| `insert cue at TIME NAME`, `insert cues every TIME` | Copy the active look at each new boundary. Existing starts stay in place. |
| `cue C move TIME`, `cue C shift -2 beats` | Move one cue to an absolute time or shift a selection by an offset. Keep the first cue at zero and starts in order before the end. |
| `cue C hold TIME`, `cue C fade TIME` | Hold moves the next start. Fade sets the incoming transition from 0 to 120 seconds. |
| `cue C duplicate TIME`, `cue C rename TEXT`, `cue C note TEXT`, `cue C remove` | Duplicate one cue at a free time, label, annotate or remove cues. |
| `cue C focus fixtures F pan X tilt Y`, `cue C clear focus` | Record angles in degrees for a fixture selection or clear cue overrides. |
| `cue C add layer GROUP NAME`, `cue C layer L ACTION` | Add at layer 1 or use `rename TEXT`, `up`, `down`, `duplicate`, `mute`, `unmute` or `remove`. |
| `cue C layer L fixtures 1,3-5`, `cue C layer L target GROUP` | Limit a layer to a mask. Targeting a group or `all` clears the mask. |

For a look, replace `ACTION` with comma-separated changes such as `cyan, violet, effect aurora, movement wave, travel 70%, signal bass, blend screen`. Use each control once. Choose up to three named or hex colors, or one base color and a harmony. Put structural changes on separate lines.

### Rig and patch

Use `add COUNT KIND GROUP`. Choose `moving_head`, `spot`, `strip`, `matrix`, `ring`, `arch`, `gable`, `window`, `tree` or `pathway`. Append a pixel count for generic pixel fixtures. A [touring profile](touring-fixtures.md) ID can replace the kind and supplies its own count.

Start each edit with `fixtures F` and one action.

| Action | Meaning |
| --- | --- |
| `position X Y DEPTH`, `size W H`, `spread LEFT RIGHT`, `distribute AXIS START END`, `grid COLUMNS LEFT TOP RIGHT BOTTOM` | Percentages increase right, down and upstage. Spread runs horizontally. Distribute accepts `x`, `y` or `depth`. |
| `rotation N`, `pan N`, `tilt N`, `zoom N`, `focus N%` | Rotation and pan allow ±180°, tilt ±90° and zoom 2–60°. Focus sets lens distance where supported. |
| `pattern NAME`, `optic TYPE` | Preview a pattern or assign a generic strip a `batten`, `hybrid` or `none` optic. |
| `wheel NAME`, `gobo SLOT`, `indexed-gobo SLOT`, `cto VALUE`, `iris VALUE`, `frost VALUE` | Use supported chart choices only. Gobo numbers refer to slots. |
| `group GROUP`, `name TEXT`, `circuit TEXT`, `watts N`, `cable N`, `remove` | Assign groups, labels and power details or remove fixtures. Cable length is in metres. Retarget any layer whose mask would become empty first. |
| `patch UNIVERSE CHANNEL`, `patch auto`, `swap PROFILE` | Start the selection at universe 1–32,768 and channel 1–512, append it after unselected fixtures or change mode. A swap can repack the selection. Unselected addresses stay fixed. |

## Local AI and offline use

Manual steps and examples run in Studio without a model. For **Ask local AI**, use the [Windows launcher with LM Studio](../STUDIO.md#local-model-setup). The default model is `qwen2.5-3b-instruct`. Describe the target and change in up to 1,600 characters, then choose **Draft with AI**. **Ctrl/Cmd+Enter** in the brief drafts a plan. **Revise these steps** includes your previous draft. The returned list replaces the editor contents and opens a preview. Save a draft first if you want to keep it.

The local service receives the brief and a summary of up to 6,000 characters including any requested draft. This can include cue and fixture names, timing, levels and colors. Audio stays in Studio. AI drafting supports a subset of the commands. Studio validates both kinds of draft with the same planner. If a suggestion misses a detail or the model is unavailable, edit the lines directly.

## Limits and output checks

- Use 1–24 nonblank lines of up to 240 characters each. Keep 1–512 cues, 1–24 layers per cue, up to 8,192 fixtures and up to 250,000 pixels.
- An invalid step, a patch collision or an unchanged result prevents application. If the project changes during review, reopen the assistant.
- There are no commands to connect output or unmute fixtures. Factory profiles added with `add` or `swap` start muted. Templates can include enabled fixtures for preview. Muted fixtures reserve addresses and muted movers block DMX startup.
- House movement paths animate the preview while DMX holds the programmed focus.
- Before connecting output, review the actual fixture modes, addresses, orientation, movement limits, power and routing. The preview and show checks cannot verify physical equipment.
