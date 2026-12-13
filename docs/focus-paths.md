# Focus paths

[Rehearse with 12 heads](https://eric-rolph.github.io/open-ambilight/?show=paths) · [Open the 400-fixture festival study](https://eric-rolph.github.io/open-ambilight/?show=paths&rig=festival)

In Studio, click the project name and choose **Program → Refine → Focus paths**. You can also choose **Draw focus path** on a moving light layer. The example projects save independently. The festival study uses six specials on a 48 × 28 m deck. Its rig and dimensions are illustrative.

## Stage a walk-on

1. Open the festival study. The first visit proposes a sweeping arc. Select **Isolate** to see only the assigned heads. Press **Space** to pause.
2. Drag the middle numbered point in the 3D view to change height and position at its current depth. **Shift-drag** moves along the deck at the same height. Use **Plan** for width and depth or **Front** for width and height. The fields give precise dimensions in metres from the front left as seen from the audience.
3. Drag a diamond below the speed trace to retime a key. Choose a beat division to snap. Double-click the plan to place a new key or use **Add key**. Times are relative to GO. **Fit cue** scales the whole move to the cue duration. Check any overrun before the next GO.
4. Choose how to leave the selected mark. **Smooth** eases through changes of direction. **Linear** travels at a constant speed to the next mark. **Hold & cut** waits and then changes the target abruptly. The simulated motor still has travel limits.
5. Compare **Original** and **Draft** with the full rig visible. **Isolate** only changes this preview. You can copy the path to another cue or layer, undo individual edits, or **Cancel** the entire draft. **Apply** writes the changes together.

## Match the performer’s pace

A path drafted as percentages can cover too much ground on a larger deck. **Deck peak** measures the fastest horizontal travel between marks in metres per second. It includes changes of direction on smooth curves. Vertical motion contributes to the separate speed trace. A hold followed by a jump across the stage is an instant cut. Change that segment to Smooth or Linear before fitting a pace.

Enter the maximum horizontal pace you want. The initial 1.8 m/s is an editable rehearsal example. Measure your actual blocking.

- **Shorten route** pulls marks toward the center of their bounding rectangle. Use this to keep the music, pauses and heights intact. The start and end marks may move.
- **Stretch time** preserves every location and lengthens all intervals proportionally. Check for an overrun past the next cue. **Fit cue** can increase the pace again.

Both controls change the current draft once. Recheck after moving a mark, retiming or changing venue. For one festival rehearsal, the first AI draft reached 11.98 m/s on a 48 × 28 m deck. Shortening it to a peak of 1.8 m/s preserved the 16 beats and a 1.5 s pause.

## Direct movement

Enter one of these instructions in the direction field or choose a path preset.

| Instruction | Result |
| --- | --- |
| `Move key 2 upstage 1 m` | Adjust one mark in stage coordinates |
| `Walk at 1.8 m/s` | Shorten the route to keep the horizontal pace within 1.8 m/s |
| `Stretch to 1.5 m/s` | Extend the timing if needed while keeping the marks |
| `Over 8 beats` | Scale timing to a musical phrase |
| `Mirror` | Reflect the route across the stage |
| `Trace 10/20 50/80 90/20` | Draw three points using percentages across and upstage |

The public page interprets exact directions in the browser. The [Windows launcher](ai-connections.md) also supports **Direct with AI**. Try “Design a sweeping entrance from back left to front right with a pause in the middle over 8 beats.” Then select a point and ask “Make the selected key a little higher.” Give one design or refinement at a time. The model proposes commands that Studio checks before changing the draft.

For a freeform request, the selected provider receives the brief, tempo, cue duration, stage dimensions, selected key and numeric path context. Use a local model to keep inference on that computer.

## Record or exchange a take

Use [Followspot](followspot.md#record-a-crossing) to capture a performer or hand-drawn movement in real time. Studio adds the take on a separate layer assigned to those heads. Muting or removing the path lets the underlying cue supply the movement again.

**Export** and **Import** exchange a single `open-ambilight/focus-path/1` JSON file. The path stores 2–128 marks beginning at 0 s, spaced at least 0.01 s apart and ending within an hour. Coordinates are fractions of the receiving venue. X increases to the right from the audience's perspective, depth increases upstage and Y increases downward to 1 at the floor. Recheck height after changing venues.

**Cue sheet** downloads a CSV for the full draft with positions in metres and times in seconds. [Production exchange](production-exchange.md) retains the editable data and includes the worksheet in `lighting/focus-paths.csv`.

## Check the result

- A saved individual focus wins over a path. When two paths overlap, the upper active layer wins. Check the assigned numbers and review preflight warnings. House movements remain preview-only.
- Preflight samples keys and segment midpoints. It can miss a travel limit between samples. An unreachable target falls back to the programmed aim. Inspect the whole move and verify the physical patch separately.
- The speed graph estimates target travel and excludes instant cuts. **Mean offset** measures simulated aim at the requested throw for up to 24 heads. It does not measure camera, network or fixture error.
- In the [motor regression test](../src/studio/__tests__/pathTracking.test.ts), 12 simulated heads follow a 15-second arc without a cue fade. At 60 updates per second, following the moving target's velocity reduced mean offset from 12.7 cm to 1.6 mm. The test also runs at 30 and 120 Hz. These results apply to that trajectory and simulated rig only.

To exercise the editor against a running build, run `python scripts/smoke_paths.py http://localhost:5191/` with Playwright and Chrome installed. The optional `--amd` flag selects the Windows AMD Vulkan test configuration.
