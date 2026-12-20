# Open Fixture Library archives

## Import several manufacturers

1. Download the [official Open Fixture Library ZIP](https://open-fixture-library.org/download.ofl). Keep it compressed. Studio reads the local file in memory.
2. In **Patch → Profiles**, choose **Browse OFL ZIP**. Alternatively, use **Import GDTF, JSON or OFL ZIP** in Patch Studio.
3. Search by brand, fixture, category or mode. Pick a model to see its modes, channel footprints, cell counts and unmapped channels. Check individual modes across multiple manufacturers. The selection stays in the tray when filters change. Click a tray item to remove it.
4. Choose **Import modes**. In Profiles, choose the imported mode you want to review. Compare the slot list, address, pan and tilt range, shutter behavior and cell order with the manual for the installed model, firmware and operating mode. Review every fixture targeted by a swap.
5. Use **Add new fixtures** or **Swap listed fixtures** and leave **Enable these fixtures now** unchecked during rehearsal. Selecting a different profile clears that checkbox. In Patch Studio, importing a mode clears the retain-enabled selection. Save the show to keep assigned profiles, or use **Save mode** to keep a reviewed profile separately.

A ZIP adds choices to the current editor. Importing the file alone never patches or enables a fixture. Review every setting again when changing modes. Use [touring fixture profiles](touring-fixtures.md) for the separately curated factory charts and stationary wheel positions.

## What the importer understands

The [OFL exporter](https://github.com/OpenLightingProject/open-fixture-library/blob/master/plugins/ofl/export.js) writes `manufacturers.json` and individual `manufacturerKey/fixtureKey.json` files. Studio matches registered names and paths and checks any embedded keys. It also recognizes the [source repository](https://github.com/OpenLightingProject/open-fixture-library) ZIP's `fixtures` directory. Redirects and inconsistent entries are skipped. The [fixture format](https://github.com/OpenLightingProject/open-fixture-library/blob/master/docs/fixture-format.md) describes channels, fine aliases, pixel keys, groups and template expansion.

- Limits are 64 MiB per ZIP, 24,000 entries, 96 MiB of JSON in total, 8 MiB per JSON and 256 modes per fixture. Select up to 256 mode drafts at a time. Each mode fits one contiguous block of 1–512 DMX slots.
- Explicitly named groups can expand even when repeated pixel keys prevent unambiguous spatial ordering. Inspect **Unavailable modes** to see the rejected names and reasons, including ambiguous spatial ordering.
- Studio maps supported continuous channels and preserves the footprint of unsupported channels. **Off sends zero.** Zero can have a device-specific meaning. Verify switching channels, functions, shutter ranges, wheels and reserved channels against the manual. Matching an OFL name never confers factory wheel support.
- Both ZIP and individual OFL JSON imports exclude specialist fixture categories, including devices with both laser and ordinary lighting functions. Categories must identify a lighting fixture if supplied. Standalone legacy files may lack categories, so always verify the actual device.
- Modes with switched or unresolved channels, virtual dimmers, mixed or inverted brightness ranges, or reversed pan, tilt or zoom are excluded. A mode must use supported intensity semantics that increase from zero. Hue and saturation labeled as intensity are excluded from dimmer assignments. Explicit increasing zoom angles in the 0.5° to 60° range retain their endpoints and the selected mode’s 8-bit or 16-bit resolution. Independent ordinary modes in the same file can still import. See the [OFL capability definitions](https://github.com/OpenLightingProject/open-fixture-library/blob/master/schemas/capability.json).
- GDTF import rejects mixed, inverted and nonzero-minimum intensity functions. A narrowly checked [direct mixing mode](gdtf-breaks.md#review-motor-direction-and-direct-mixing) permits RGBW when the virtual color wheel stays parked at zero. In either format, review all of the device's physical capabilities and behavior before enabling it. Previously saved custom profiles need a separate review because they may lack the source declarations used by these checks.
- A fixture can appear in search even if all its modes are unavailable. Drafts that fail Studio's structural validator appear disabled with an explanation. An OFL draft does not establish geometry, firmware behavior, optical calibration or physical output compatibility.

## Measured coverage

These counts describe one download of the official archive. The live archive changes. The tested ZIP had SHA-256 `efa3c82c46fc1423d5eef8fe726749065476c11c763c21684647864116150f6a`.

| Check | Manufacturers | Fixtures | Modes |
| --- | ---: | ---: | ---: |
| Indexed in the archive | 138 | 657 | 2,917 |
| Selectable after import checks and structural validation | 105 | 476 | 2,188 |

Import checks excluded 611 modes, leaving 2,306 drafts. Another 118 drafts failed structural validation, including modes with no mapped lighting channel or duplicate assignments. Of the selectable modes, **1,792 include one or more Off slots**. Even modes with every slot mapped still need manual review. No physical device was tested.

A muted browser rehearsal selected Ayrton MagicBlade FX and Chauvet DJ COLORband PiX modes from the same official archive and confirmed the enable checkbox stayed clear when switching between them. The 36-channel COLORband PiX profile expanded to 12 RGB cells. The source ZIP at [commit 65187c7](https://github.com/OpenLightingProject/open-fixture-library/tree/65187c76511634866a507fe0cf52141c52b4316d/fixtures) also indexed successfully, with 654 fixtures and 13 skipped redirects.

## Reproduce the counts

After installing project dependencies, save the official export as `ofl.zip` in the working directory. From the repository root, run this PowerShell command. It reads the file locally without connecting to any equipment.

```powershell
@'
import { createJiti } from 'jiti';
import { readFileSync } from 'node:fs';
const jiti = createJiti(process.cwd() + '/package.json');
const { readOflArchive } = await jiti.import('./src/studio/oflArchive.ts');
const { validatePersonality } = await jiti.import('./src/studio/personalities.ts');
const archive = readOflArchive(readFileSync(process.argv[2]));
const makers = new Set();
let indexedModes = 0, unavailableFixtures = 0;
let fixtures = 0, modes = 0, valid = 0, partial = 0;
for (const entry of archive.entries) {
  let available = false;
  indexedModes += entry.modes.length;
  let drafts;
  try { drafts = entry.read(); } catch { unavailableFixtures++; continue; }
  for (const p of drafts) {
    modes++;
    try { validatePersonality(p); } catch { continue; }
    valid++;
    available = true;
    makers.add(entry.maker);
    if (p.channels.some(c => c.role === 'off')) partial++;
  }
  if (available) fixtures++;
}
console.log({
  indexed: [archive.manufacturers.size, archive.entries.length, indexedModes],
  drafts: modes, unavailableFixtures,
  selectable: [makers.size, fixtures, valid], partial, skipped: archive.skipped.length
});
'@ | node --input-type=module - ./ofl.zip
```

For deterministic synthetic tests, run `npm test -- src/studio/__tests__/oflArchive.test.ts src/studio/__tests__/fixtureImportGuards.test.ts`.
