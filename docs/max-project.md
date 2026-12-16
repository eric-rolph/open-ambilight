# Review and revise a Max patcher

Choose a trusted `.maxpat` file in **Native projects**. Studio reads the patch as data. It never opens linked documents, instantiates objects or runs Max code. Keep the source file and its dependencies together. Open a revised copy only in a trusted, appropriately isolated Max environment. A patch can load scripts and external devices when the editor opens it.

## What the edits change

**Move top-level boxes** translates the patching canvas until the leftmost and topmost box edges sit at 64. Patch cord bends receive the same translation. Embedded patchers keep their own coordinate systems. Presentation rectangles, box sizes, window dimensions and the order of boxes and cords stay unchanged.

**Edit a saved scalar** lists numeric literals in message boxes without incoming cords and enabled initial values for number and flonum objects. Select an object by its path. For example, `obj-2/obj-1` is box 1 inside box 2. A message remains a single integer or floating point atom. Lists, expressions and symbols are left alone. Max can send a [message box's contents to connected objects](https://docs.cycling74.com/reference/message/). Consider its downstream effects before using a revision. A [parameter initial value](https://docs.cycling74.com/userguide/parameter_mode/) takes effect on initialization. Other events or automation can subsequently change it.

Studio replaces only the selected source tokens and reads the result again. This preserves the original UTF-8 formatting, optional byte order mark, unknown fields, legacy decimals such as `21.` and numeric identifiers beyond JavaScript's safe integer range. Choose a new filename. Reopen it and save a separate return from Max to qualify that editor and build.

## Compare a return

The review matches box IDs within each embedded patcher. It checks patching rectangles, patch cord endpoints, order and routing, presentation data, embedded attributes, dependency records and other stored settings. The interface labels changed private settings without printing media paths, source code or message bodies. Window and patch metadata changes made by Max can appear alongside artistic edits. The comparison cannot verify external files, dynamic scripting, message timing, DSP or how a visual network renders.

The reader supports file version 1 and older unversioned patchers with explicit boxes and lines. Limits include 16 MiB, 96 levels of JSON nesting, 4,096 patchers, 16,384 boxes and 65,536 cords. A missing endpoint or box rectangle makes the patch inspection-only. Empty patches, duplicate properties, ambiguous IDs and compiled or packaged formats require resolution in Max.

## Repeat the offline check

Run `npm test -- src/studio/__tests__/maxProject.test.ts` and `npx jiti scripts/check_max_projects.ts` with local dependencies installed. The second command defaults to the installed Max 9 folder on Windows or accepts a directory as its argument. It reads files without saving or launching them. An independent JSON reader compares the expected changes and all other fields after each edit.

Of 1,791 installed examples, 1,782 were readable. They contained 5,330 patchers, 147,282 boxes and 139,446 cords. All 1,776 editable projects passed the translation check. The check also exercised one of 127 available scalar controls in each of 50 eligible files. Six projects contained unresolved endpoints or missing box positions. Eight empty templates and one document with conflicting duplicate fields were rejected. These counts describe offline verification only.
