# Rehearse rendered lighting

[Open Nightfall at 00:42](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=frames&at=42) or choose **Show file → File exchange → Music & timing → Render show**. Work offline. Keep your Studio production ZIP, your [xLights XSQ](xlights-exchange.md), patch and original media. FSEQ carries rendered channel samples. It cannot reconstruct source effects, fixtures, layers or music.

## Render from Studio

- Choose **5 s sample**, **Current cue** or **Full show**. The initial image is a cue sketch. **Render & review** replaces it with decoded file data. A separate worker advances playback from the beginning to reconstruct fades, motion and recorded playbacks before the selected range. It can be cancelled.
- The end time is exclusive. Choose 20, 25, 40, 50 or 100 ms. Align both boundaries to the frame interval to compare a cut with the same frames from the full show. The final frame can extend slightly beyond the selected end. Check the source label after rendering. Measured timeline, recording analysis, demo synthesis and clock-only playback can produce different results.
- **Save FSEQ** writes an uncompressed v2 sequence. File channel 1 corresponds to universe 1, slot 1. For a fixture address U/S, the absolute file channel is 512 × (U − 1) + S. Gaps, disabled allocations and final padding to a multiple of four are zero. This file contains lighting bytes only. Studio does not bundle music, rendered video or simulated specialist effects into FSEQ.

## Render the wall to LED channels

[Open the Nightfall wall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&panel=wallTrack&at=31.025). Under **Import & export**, choose **Review LED channels**. The draft version of the button says **Apply & review LED channels** and saves the draft as a project edit before opening the review. This route starts with five seconds around the playhead. Going directly through File exchange keeps the original lighting-only export as the default.

1. Check **Render wall to LED channels** and the cabinet count. **LED trim** scales the generated RGB values after sampling. It leaves protected lighting unchanged. A hold can cover a whole cue or just a fade. Try 29.8–31.5 s at 25 ms to see the handoff at the first drop.
2. Choose **Render & review**, then **LED wall** above the stage. The monitor reads the file in physical cabinet order, including alternating rows. Pick a wired cell to reveal the red slot and its file and universe addresses. The other components appear in the channel banks. The monitor does not replay the shader. A fresh render labels each frame with its actual source.
3. **Save FSEQ** and reopen the same file with the same patch. Studio recognizes a producer label with the trim and start time. Clip exports advance that start time. Review those settings before **Compare with show**. A difference selects the first affected frame and address. Compare is exact, even for a one-level change. Keep one approved file and distribute identical copies. GPU renders can differ even on the same computer.

This option requires WebGL 2 in a worker, a linked procedural wall or the supported Nightfall showcase, and enabled rectangular RGB cabinets. Studio declines unsupported channel layouts, external media, custom projections and conflicting pixel feeds. Existing matrix images, protected programs and blackout frames take precedence. Camera effects, specialist effects and wall flashes are excluded. No output device is opened.

## Open a file

Use **Open FSEQ** or drop a file onto File exchange. Studio supports the tested PSEQ v1 and v2 forms including sparse ranges, Zstandard and zlib. See the [format checks](fseq-format.md), the [FPP specification](https://github.com/FalconChristmas/fpp/blob/master/docs/FSEQ_Sequence_File_Format.txt) and [FPP Connect documentation](https://manual.falconplayer.com/128-fpp-connect/).

- Use **512 per universe** if the patch keeps gaps. **Fixture order** consumes consecutive file channels in the current fixture order, including disabled allocations. **First channel** is the one-based file location of the start of the layout. Check the actual patch and fixture modes independently. A complete range says nothing about fixture identity.
- **Raw pixels** lets you inspect strips without assigning them to the rig. For a 120-pixel RGB strip, choose RGB, 120 pixels and first channel 1. White is added to each preview component for RGBW orders. Very short sequences default to this view when few fixtures fit.
- Inspect raw levels in banks of eight. Select a slot for its name and file and universe addresses. Scrub, step or play the decoded sequence without output. The preview uses the current rig and supported controls. Unrecognized shutter, direct-mix and control values are flagged. Unmapped optical channels and manufacturer-specific behavior can differ from the real fixture.
- **Save original** preserves the input. **Export range** takes inclusive one-based frame numbers. It writes a dense v2 file, expands sparse gaps with zeros and drops metadata. The file channels stay in original order regardless of preview settings. Corrupt compressed data stops decoding on the affected block. A successful preview of one frame does not validate every block.
- **Compare with show** checks every decoded value including gaps against a fresh playback. Choose absolute layout and first channel 1. Enter the show's original start in seconds, e.g. 119 for an excerpt from 119 to 124. Width, duration and frame interval must agree. The first difference selects the frame and mapped slot. Rasterized appearance and physical equipment response are separate questions.
- **Capture look** turns the current frame into a cue-only edit. Select a target cue, group or fixture, trim and either per-cell color and level or fixture levels. Check the addresses and acknowledge the mapping. Review skipped fixtures, clipping and mark changes. Save large edits with **Save draft ZIP**. Eligible levels can be edited in the Assistant. Applying holds the destination cue. Positions, patch and effects stay in the original programming. Undo restores the show.

The browser limits files to 512 MiB, 500,000 frames and 1,048,576 channels, with a 64 MiB block limit. Dense playback can use several times the file size in memory during comparison. Use short ranges on smaller devices. No controller, projector, stage effect or live output connection is opened by this panel.

## Nightfall test results

Chrome rendered the 182.72 s extended demo at 25 ms. It produced 7,309 frames of 51,584 channels, including address gaps. The 377,027,488-byte download contains a 32-byte header with a fresh ID. All 377,027,456 values matched after reopening. A 119–124 s excerpt matched the corresponding 200 full-show frames. A byte edit at frame 5, channel 643 was found at U2/131. A 9,600-cell capture into cue 12 matched its saved production draft and Undo restored the original show.

The independent Python checker and [upstream FPP C++ reader](https://github.com/FalconChristmas/fpp/blob/83019784ed0e5945b1c53ce583d2bd5a008c7e6f/src/fseq/FSEQFile.cpp) both decoded the full export. The expanded payload SHA-256 was `f1122c99ae25a33593cf4d2fe34618a8d11f6f575b89636d37c6fad238c0acd1`. The native test used the original FSEQFile sources with Windows compatibility headers, logging stubs and compression disabled. The full FPP service, hardware playback and native xLights loading of Studio files were outside this test.

Run `python scripts/smoke_fseq.py http://127.0.0.1:5191/` with Playwright and Chrome against a local build. It exercises a short return, damaged input recovery, a single-byte discrepancy, cue preview, approval, held-cue rendering and Undo. See the [independent reader](fseq-format.md) for the large sparse case and public examples.
