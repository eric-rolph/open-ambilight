# Eos patch CSV exchange

Use **Export → CSV → Patch** in Eos. Save a fresh export before editing. [ETC recommends starting with the console's own export](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/Importing_and_Exporting_CSV_Files_for_Eos). When returning the result, use a separate offline copy and select only Patch. Eos can overwrite show data and remove an existing address assignment.

Studio can inspect the inventory without a matching rig. To exchange addresses, first load the corresponding fixtures with their reviewed modes. Check each channel number, type and footprint. If present, the numeric MVR fixture ID or a numeric fixture label takes priority over the one-based Studio fixture number. Labels, names and positions alone do not identify a fixture. Verify that the channel order in Eos matches the Studio rig.

**Into Studio** applies the addressed channels to matching fixtures as one patch change. Addresses may be absolute or universe/slot. Contiguous ranges such as `1/19<36` include both endpoints. Unpatched rows do not clear Studio assignments. All Studio fixtures, including disabled ones, participate in overlap checks.

**Back to Eos** uses the source CSV as a template. Only the numeric portions of changed addresses are rewritten. Other sections, quotes, line endings, column order, unpatched channels and labels remain in the file. Treat the result as containing the entire source document. Keep it private. The reader accepts UTF-8, BOM-marked UTF-16 LE and BE, and legacy Latin-1. See [ETC encoding options](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/Eos_Family_CSV_Options_for_UTF_Encoding).

## Boundaries

Use one START_CHANNELS section with CHANNEL, FIXTURE_TYPE and ADDRESS headers and up to 8,192 rows in a file up to 16 MiB. Explicit DMX spans must match the Studio slot counts. A start without an end assumes the Studio footprint. This does not validate the console profile. Split universes, multipart records, duplicate identities and unmapped addressed channels stop the exchange. Cues, levels, labels, fixture types, power, geometry and programming stay under their original application's control.

## Verification

Run `npx vitest run src/studio/__tests__/deskExchange.test.ts`. The synthetic Nightfall Red Rocks test moves all 400 fixtures one universe, preserves 9,600 cells, checks the 101-universe layout, and reverses the exchange. Other tests cover quoted newlines, encoding, identity, boundaries and disabled fixtures.

Two public examples were separately exercised with matching test rigs. [ETC Resources](https://github.com/J1XT3R/ETC-Resources/blob/3439045a5071700106a03c1e0e7704343146590f/Blank%20Template%20v4.csv) had 512 single-address rows. [ETC Wolf](https://github.com/complexsimplcitymedia/ETC-Wolf-Logic/blob/4a7e6dc8cb6f41db31a7bde7e38173a33815688d/csv/ETC_Wolf.csv) had ten 18-slot ranges and 120 unpatched rows. Both unchanged saves matched the input bytes and both readdressed saves imported without residual changes. The test rigs represented slot widths only. Neither sample is bundled. Native console re-import and fixture operation remain unverified.
