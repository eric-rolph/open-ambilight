# Augment3d position exchange

Open an Eos 3.x [ESF3D show file](https://support.etcconnect.com/ETC/Consoles/Augment3d/Eos_Augment3d_Show_File_Types) or a standalone Augment3d 1.x scene archive for **position reference**. Each fixture becomes a disabled placeholder with its original fixture UUID, channel number and type label if available. Addresses are synthetic and have no relationship to Eos output. No Eos programming, fixture modes, scenery, orientation or rigging are imported. Never use these placeholders to configure output. For an existing Studio rig and an actual Eos address spreadsheet see [Eos patch CSV](desk-exchange.md).

Studio fits a deck around the original XY origin in metres. The transform uses X for lateral placement, Y for depth and Z for elevation, with a stored datum for negative elevations. Confirm the orientation and the channel numbers against the original plot. Light Lab has a position 30.48 m below zero, which makes its fitted volume particularly tall.

**Save a separate experimental copy** using the same source template. The exact fixture UUID and channel set must match. Edited world coordinates are transferred to the matching fixture, with the same delta applied to its local coordinates. Non-position JSON tokens and all unrelated archive payloads are preserved. The console database remains opaque. Keep the original. Verify all changes in a compatible offline Eos installation before relying on them. Eos may ignore or supersede these coordinates. Native reloading remains unverified.

## Scope and checks

One flat scene with 1–8,192 individually numbered fixtures, equal world and local positions within 0.01 mm and unambiguous root membership is supported. Parent transforms and multipart channels require separate review. The input limit is 64 MiB with at most 4,096 files per archive, 128 MiB across both expanded layers and 16 MiB per inspected JSON file. The reader checks paths, declared sizes and CRCs. It never loads executable resources.

Five [ETC demo shows](https://www.etcconnect.com/Products/Consoles/Eos-Consoles/Augment3d-Demo-Files.aspx) were exercised privately. Light Lab had 23 mounts, Concert 36, Fashion Show 86, Proscenium 133 and Theatre-in-the-Round 74. Unedited saves matched the source files exactly. After one 350 mm X move per show, Python's independent ZIP and JSON readers verified 120 unchanged payloads and only the two expected coordinate changes per show. These results cover archive structure, not Eos playback.

Run `npx vitest run src/studio/__tests__/augmentExchange.test.ts` to exercise standalone scenes, a synthetic 400-fixture nested archive, identity mismatches, parent transforms, invalid coordinates and ZIP validation.
