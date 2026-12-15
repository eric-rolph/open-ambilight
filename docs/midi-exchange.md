# Cue timings with Standard MIDI Files

Use `.mid` or `.midi` when the audio team and lighting designer share a timeline. Studio reads Marker and Cue Point text events in Standard MIDI Files of type 0 and 1. Opening a file here never sends MIDI messages.

## Send timings to the audio team

- **Fresh cue sheet** — use `music/cues.mid` from the production package. This type 0 sequence contains numbered markers, a track name, the show's nominal tempo, a 4/4 signature and an end time. It has no notes, device commands, routing, media or lighting looks. Studio uses 960 ticks per quarter note (PPQ), falling back to 480 for exceptionally long, fast shows.
- **Existing session** — open the team's exported MIDI file and choose **Write cue markers to copy** or **Save current Studio times**. Pick Track 1 for players that read only conductor markers. In type 1, **New cue track** creates an isolated lane while preserving all existing tracks. The copy uses the source tempo map and division. Missing markers get labels such as `[OA 3] First drop`. Matched markers keep their original label and event type.
- **Check the handoff** — reopen the copy, select the correct track and compare. Confirm the full cue count, the first and last hits, and any tempo changes against the audio in the destination application. An existing file keeps its original end time unless a new hit extends beyond it. A new track spans the Studio show.

**Rehearse third-party copies offline with outputs disconnected.** They retain the source's original performance, SysEx and private events. A receiving application can interpret cue points or markers as actions. Check routing, channel prefixes and any automation before playback.

## Bring edits back

Open the edited sequence against the same show and choose the marker track. Studio matches a one-based `[OA n]` number first, otherwise an exact, unique Studio cue name. Review any changed label before applying timings, particularly after reordering Studio cues. Unmatched markers and unrelated Studio cues stay in place. Cue starts move by default. [Timing review](timing-review.md) lets you opt into additional Studio lanes. The first cue must start at zero and cue times must remain distinct, ordered and within the show.

The preview reports the file tick and its elapsed time in seconds. A marker that already occupies the nearest tick preserves Studio's original precision. Studio rounds exact half ticks forward and rejects writes that collapse two cues onto one tick.

## Timing and preservation

- Musical timing follows the first track's tempo events, defaulting to 120 BPM before the first event. Frame timing supports 24, 25, 30 and 30000/1001 drop-frame time bases. The file's SMPTE offset stays intact. Studio measures time from tick zero and keeps its own beat grid.
- Unchanged tracks and unknown chunks are copied verbatim. Inside the selected track, Studio preserves other event payloads, order and absolute ticks. It rewrites affected delta times, restores running status when a marker interrupts it, and updates track length and end time as needed. A second read checks all cue positions before returning the edited file.
- New labels use UTF-8. Non-UTF-8 labels are interpreted as Windows-1252 for matching. Confirm accents and other non-ASCII characters in the destination application.
- Use simultaneous tracks. Type 2 independent sequences, ambiguous tempo maps outside the conductor, invalid events and unsupported delta lengths are rejected. Limits include 16 MiB, 1,024 tracks, 2 million events, 32,768 tempo entries, 8,192 markers and 4,096 bytes per label. Private data is opaque and any embedded indexes or checksums need independent verification.

See the [MIDI Association Standard MIDI Files specification](https://midi.org/standard-midi-files), the [annotated format description](https://midimusic.github.io/tech/midispec.html) and [Microsoft's timing reference](https://learn.microsoft.com/en-us/windows/win32/multimedia/timing-information).

## Verification

Run `npm test -- midiExchange` for synthetic interoperability cases and the 400-fixture Nightfall production at Red Rocks. The fixture count describes the source show. MIDI carries just the cue timings and labels.

For an independent file check, Studio wrote all 32 Nightfall markers into copies of four local Max 9 example files. Mido 1.3.3 parsed each source and copy. Comparing event type, payload, track, order and absolute tick found all 23,019 original events unchanged, excluding end-of-track records. All added markers were within half a source tick.

| Sample | Type | PPQ | Maximum timing error |
| --- | --- | --- | --- |
| drumLoop | 1 | 960 | 0.450 ms |
| prefab_mpe | 0 | 96 | 2.529 ms |
| MPE_Lead | 0 | 480 | 0.514 ms |
| MPE_Pad | 0 | 480 | 0.514 ms |
| Fresh Nightfall cue sheet | 0 | 960 | 0.242 ms |

No third-party example files are bundled. Other workstations, consoles and physical equipment still require destination-specific rehearsal.

## Native Max 9 check

Extract the music folder from the Studio ZIP. Keep `Cue monitor.maxpat` and `cues.mid` together. Open the patch in Max 9, choose the 16× check and watch the count and latest label. The patch reads [seq metadata](https://docs.cycling74.com/reference/seq/) with the MIDI byte outlet disconnected. There is no hardware, network or audio output. Use a fresh extraction for each revision to avoid stale files.

On the Windows Max 9 desktop, the generated Nightfall pair showed marker 1 “First light”, marker 18 “Piano reflection” and finally marker 32 “Last pluck” with a count of 32. This verifies the monitor and the fresh MIDI file together at accelerated speed. It does not measure live latency or test the third-party files inside Max.
