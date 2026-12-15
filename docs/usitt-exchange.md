# USITT ASCII dimmer exchange

Use `.asc` to exchange a conventional dimmer patch and a single stack of intensity cues. Studio creates a **new rehearsal show** with a schematic plot. Save the current production before replacing it. Every imported fixture starts disabled. Positions, optics, movement and equipment identities are outside this transfer.

## Rehearse and edit

1. Compare the listed number of channels, patched dimmers and cues with the source. A single channel may control several dimmers. Studio keeps one fixture for each dimmer and scales its tracked level by the patch proportion. Cued channels without a patch get reserved placeholder addresses that stay out of the ASCII export.
2. Inspect cue levels with Studio tracking. Each imported cue defines an explicit value for every dimmer. Omitted channels go dark. A bare `Chan` line therefore represents a blackout. Fade time covers the longer of the two delayed up and down transitions.
3. Use Live for manual GO and automatic calls. Manual calls have illustrative spacing in the timeline. A first fade starts from a synthetic black standby. An ASCII `FollowOn` is measured from the current GO to the next GO. If it interrupts a fade, use Live to review the interruption. A static timeline seek cannot reconstruct a live operator's timing.
4. Edit levels and linear up/down transitions. For ganged dimmers keep their proportional relationship. If one dimmer is at 100% of a common channel and another at 80%, a 50% channel value should give tracked levels of 50% and 40%.
5. Save a fresh ASCII file for review in a separate offline show. The output contains the conventional patch and scalar snapshots, including explicit zeroes, with cue numbers, labels, directional timing and supported GO delays. It never emits a CLEAR instruction. Importing a patch into another console can still overwrite assignments. Check that console's data-selection and merge options.

Studio's master, group levels, fixture visibility and playback position are rehearsal controls. ASCII export uses the authored cue levels. The original show remains the source for effects, fixture profiles, labels beyond the supported subset, geometry, independent playbacks and ancillary sections.

## Format boundaries

The parser follows [Strand's ASCII Cues guide](https://theatrecrafts.com/archive/documents/asciicues.pdf) and [ETC's Expression transfer examples](https://www.etcconnect.com/workarea/DownloadAsset.aspx?id=10737461838). Accepts standard patch page 1, an explicit default 1-to-1 patch with channel count, whole percentages, byte levels in hexadecimal, full level, numbered point cues, text, delayed Up and Down, and FollowOn. Addresses are one-based absolute dimmer numbers. Decimal fade values and clock notation are accepted. The writer uses 80-column lines and CRLF.

Limit the input to 16 MiB, 8,192 dimmers, 512 cue slots including standby, 200,000 dimmer/cue combinations, 120 seconds per delayed fade, and automatic intervals of 0.05 to 7,200 seconds. Keep cue labels within 72 printable ASCII characters without an exclamation mark. A cue with no explicit time receives zero fade and a review warning.

The converter reports omitted groups, submasters, vendor sections and block flags. It stops on multipart cues, alternate lists, cue links, unsupported cue commands, overlapping or negative addresses, ambiguous timing and invalid patch data. Eos proprietary tracking records require a separate transfer. [ETC notes that one moving fixture can occupy many legacy desk channels](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/Eos_Family_USITT_ASCII_Import). Use MVR and reviewed GDTF profiles for a moving-light rig.

## Testing

Run `npx vitest run src/studio/__tests__/usittExchange.test.ts`. An isolated playback check uses 400 **conventional dimmers**, 16 universes and 32 cues. It renders and compares 12,800 channel values in memory after exchange. Additional tests cover the linear fade slopes, proportional patches, cue edits, GO timing and rejected conversions. No devices are opened.

Three external ETC Expression examples were checked privately. A separate Python reader compared the original and emitted channel-to-dimmer assignments, patch proportions and nonzero cue values. The checks cover the standard scalar subset. Native console reload remains unverified.

| Public source | Cues | Used channels | Standard patch assignments |
| --- | ---: | ---: | ---: |
| [WCDT 2023 prepatch](https://github.com/benroose/acda_archive/blob/76ccf635574fbeb686546dc2c0aa5af15c81fde9/wcdt_concert_2023/console_files/WCDT_2023_Prepatch.asc) | 24 | 112 | 95 |
| [BYU Idaho Grout](https://github.com/benroose/acda_archive/blob/76ccf635574fbeb686546dc2c0aa5af15c81fde9/acda_2017_archive/console_files/byu_idaho/raw_etc_grout.asc) | 13 | 133 | 92 |
| [ACDA template](https://github.com/benroose/acda_archive/blob/76ccf635574fbeb686546dc2c0aa5af15c81fde9/acda_2017_archive/console_files/etc_template/ACDA_TEMPLATE.asc) | 8 | 153 | 169 |

A separate Nightfall transfer through Vectorworks Spotlight exposed an invalid ASCII patch. [Spotlight expands multi-channel equipment sequentially](https://app-help.vectorworks.net/2023/eng/VW2023_Guide/Export/Exporting_patch_information.htm). This particular export contained 40,840 assignments, including 14,208 negative addresses and 14,351 repeated dimmer assignments. The sequence went from 32,767 to −32,768. Studio rejects that file and recommends the MVR exchange. This finding is specific to the tested export.
