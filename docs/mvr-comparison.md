# Review a returned MVR

Keep the Studio show you sent open. In File exchange choose **Compare an MVR return**, then **Choose MVR**. The comparison runs locally against the current rig. It ignores the returned file’s private show data and does not replace the patch, enable hardware or send any output. No GDTF library or network connection is required.

1. Review **issues** first. A missing or unreadable profile still leaves names, identifiers, mode labels, DMX starts and usable positions available. A blank slot count means the footprint could not be established.
2. Use **DMX or footprint** and **Position or axes** to distinguish operational changes from renaming. Use **Mode or profile** for renamed links and changed planning profiles. Open **Identity & profile** on either side for identifiers and links.
3. Check **Manual candidates**, **Ambiguous**, **Missing** and **Unexpected** against the designer’s paperwork. The search box narrows the selected filter. Select **All rows** to search both inventories.
4. Export **CSV** for a spreadsheet or **JSON** for the complete record including world matrices, warnings and unrounded deltas. Each download contains all rows regardless of pagination or filtering. JSON preserves labels as read. CSV quotes fields and prefixes formula-like text with an apostrophe.

## Interpreting the report

- A unique fixture UUID is primary. Case differences are ignored. For independent DMX breaks the first keeps the fixture UUID and subsequent rows use the same derived identifiers as Studio’s importer. One physical mount can produce several rows.
- Fixture ID and numeric ID candidates require unique reciprocal evidence. Positive numeric labels ignore leading zeros. Exact names with surrounding whitespace removed are a last resort. A reused unit number, similar position or matching DMX address never establishes identity. Conflicts, duplicate UUIDs and candidates claiming an already matched fixture are withheld from pairing. An ambiguous item on each side counts as two separate rows.
- The **changed** count concerns UUID matches only. Loss of Numeric ID or a renamed profile link counts even when the measured placement and DMX starts agree. Issues are counted independently of changes.
- Coordinates use the [MVR world frame](https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md) in millimetres. Deltas are returned minus Studio. The comparison composes layer and group transforms, including the Studio floor datum. It flags displacement over 0.001 mm, the largest change in direction of any corresponding mount axis over 0.001 degrees, and axis length changes over 0.000001. Axis direction is a mount measurement, separate from programmed pan and tilt. Unknown attachment transforms remain unknown. Check the two coordinate origins if a whole rig appears to move together.
- Profile byte comparisons use current or recognized legacy Studio planning profiles. A renamed but identical profile may still have a different link. A difference can result from a generator revision or archive recompression. Studio does not retain arbitrary vendor GDTF binaries for this test. For recognized external models the report compares model, mode and footprint and keeps the vendor filename on the returned side.
- Duplicate starts are checked even without GDTFs. Overlap and universe-end checks require known slot widths. The comparison does not assess cues, scenery, power, network routes, individual channel semantics or real device behavior. Use the separate strict MVR import checks before deciding whether the returned file is suitable for the project.

The bounded scene reader accepts MVR version 1 archives up to 128 MiB, with up to 32 MiB of scene XML, 64 hierarchy levels and 8,192 patch rows per side. Malformed hierarchies are rejected. The embedded profile reader retains the importer's file and size limits. If the profile collection fails, the comparison continues with a warning. The browser worker stops after 60 seconds.

## Verification

Run `npm test -- src/studio/__tests__/mvrCompare.test.ts`. The regression suite includes a 400-fixture Red Rocks rig, a CAD-style profile collision, reparented fixtures, lost identifiers, ambiguous identities, invalid transforms, missing profiles, overlapping DMX spans and spreadsheet quoting.

Local checks on the [exchange samples](mvr-interoperability.md#vendor-archives) compared 119 MA Demostage and 45 Vectorworks Vision fixture rows against their Studio imports. An edited Demostage copy showed two changed fixtures, including a 500 mm move and 12 degree turn on the first unit. The initial Nightfall Vectorworks return preserved 400 fixture UUIDs, positions and DMX starts, but the returned 8-pixel mode was unresolved on 32 apron fixtures. A second pass using distinct mode-specific planning names resolved all 400 rows. Both returns rewrote profile filenames and omitted numeric IDs. These are results for the tested files only. Third-party samples are not bundled.
