# Review and retime a show

[Open the Nightfall practice edit](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=timing&at=42). Studio creates a MIDI exercise in memory from the 400-fixture example. The exercise shifts 31 of 32 cues in groups, including early and late hits. **Practice MIDI** downloads that source file. The show stays untouched until you apply an edit.

For your own music, open **File exchange → Music & timing**. Use a [Standard MIDI file](midi-exchange.md), [REAPER project](reaper-exchange.md), [Ableton Live Set](ableton-exchange.md) or [xLights sequence](xlights-exchange.md). For an exported [grandMA3 timecode object](ma-objects.md), choose **Consoles**. Use the version of the show those markers were designed for. Work with output disconnected.

## Check the edit

1. Confirm the track, origin, source labels and cue order. A numbered marker selects a cue by its position in the show. Check differing names before trusting a match. Conflicting or ambiguous source times may need correction in the original application before a review is possible.
2. The chart places each hit at its original song time. Lavender below the line means earlier, teal above means later. Click a mark to locate its row. Exclude a cue to hold its Studio time. Type a new proposed start in seconds, or offset checked starts in milliseconds. The numeric proposal includes the offset. **Reset** restores the file proposal.
3. Cue 1 stays at zero. Each start must precede its neighbor and the end of the song. The file column reports the file clock. If the Studio time already rounds to that tick or millisecond, the proposal retains Studio precision.
4. Choose any lanes that should follow. Expand **Review linked edits** before applying. A cue moved from 10 to 12 seconds moves a selected effect at 5 seconds to 6 seconds if the previous cue starts at zero. Each interval stretches separately. Skipped and unmatched cues stay fixed.
5. **Apply to Studio** updates the project in one undoable edit. **Edit in Assistant** opens local editable commands for preview. It does not send the file to a model. Long maps that exceed the Assistant's 24-step limit can still be applied directly.

## What follows a cue

- **Visual FX** maps each clip start, fade-in endpoint, fade-out start and clip end. These effects are simulations.
- **Lyrics** moves timed line starts and keeps accent durations. Untimed text stays in place.
- **Clock markers** moves annotations. The timecode rate and origin stay fixed.
- **Playback take** moves recorded events and preserves their ordering, including simultaneous events. This does not start a replay.

The song, tempo, beat grid, fixture patch, cue fade lengths, trigger rules, reference passages and external media stay put. A GO, follow or hold can still differ from the nominal timeline. Check physical movement time and cue overlaps separately. Cue-relative programming and attached video calls travel with their cues. Independent wall media edits remain in Wall Studio.

## Choose the right file to save

**Save current Studio times** writes the existing show to a copy of the source. **Save proposed copy** writes the proposed timing without applying it. Unchecked cues use Studio times in both operations. MIDI, RPP and ALS copies add missing cue markers. xLights gets a new complete track. An MA object gets only matched Goto times and a copy can be refused if that would change command order. Check the returned file with its original application in an isolated rehearsal.

These files exchange marker times. To save the entire edited Studio show including the linked lanes, apply the edit, then save a **Production ZIP**. Keep private show files local. Copies can retain commands, references and routing from the source.

## Assistant examples

```text
conform 2-5 shift -80ms with fx
conform 7=31.5 8=34.875 with lyrics markers take
```

The first step advances four cues by 80 ms and retimes linked visual effects. The second sets two absolute cue times in seconds and moves three other lanes. Leave off the final phrase to change cue starts alone.

## Reproduce the checks

Run `python scripts/smoke_conform.py http://127.0.0.1:5191/` against a local build with Playwright and Chrome. This generates exercise files in memory. It verifies MIDI and ZIP contents, four viewport sizes, rejects crossed cue times, compares direct and Assistant results, saves and revisits grandMA3 and Eos copies, and compares the full show after Undo. The exercise uses an illustrative production. It does not verify a venue or a desk session.
