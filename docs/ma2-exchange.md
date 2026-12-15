# grandMA2 layer positions

Use an untransformed **grandMA2 3.x fixture layer XML export** for offline placement work. MA's [layer workflow](https://help.malighting.com/grandMA2/en/help/key_patch_layers.html) explains what the export contains. Use the [default XML style](https://help.malighting.com/grandMA2/en/help/key_keyword_export.html). Keep the source file. Console backups, grandMA3 projects, fixture type libraries and cue XML are outside this workflow.

1. Open the layer XML as a placement reference. Review the mount count, skipped objects, and original labels. F9 means fixture 9 and C9 means channel 9. Multipatch copies retain individual layer and fixture indices. They have independent positions in Studio.
2. Check orientation and scale against the source plot. Studio fits a deck around the origin with X across the stage, Y along its depth and Z vertical, in metres. Negative heights use a stored floor offset. See MA's [fixture positioning](https://help.malighting.com/grandMA2/en/help/key_patch_position_fixtures.html) and [XYZ conventions](https://help.malighting.com/grandMA2/en/help/key_xyz.html).
3. Move the mounts. Reopen the source XML to review the differences and save a separate copy. The fixture set and identities must match. Keep the same source, since changing any unrelated XML or whitespace can break matching.
4. Verify the returned copy independently in a compatible offline workflow. MA describes layer exports as documentation of the setup and patch. Native console acceptance of the edited files remains unverified.

**All mounts are disabled placeholders with synthetic addresses.** No profiles, cue programming, linked channel behavior, output or aiming are inferred. A layer's Channel count may differ from the actual DMX footprint. For example, the public Mac 250 layer contains nine Channel elements per fixture and consecutive starts eleven slots apart. Rig and output qualification require separate profile and patch data.

## Fidelity and limits

Only direct MA/Layer/Fixture entries with one SubFixture and an explicit AbsolutePosition/Location are editable. Multi-instance or parent transforms and missing positions are counted and retained in the XML. The reader requires a supported position, distinct layer and mount indices, and a channel or fixture number. It accepts UTF-8 up to 16 MiB, 8,192 fixtures and a fitted volume up to 1,000 m per dimension. DTDs and custom entities are rejected. Stylesheets are never fetched or run.

The writer updates only changed numeric X, Y or Z attribute values. Unrelated XML, including patches, rotation, scaling, names, stylesheets and opaque fields, stays byte-identical. Studio edits to other fields stay in Studio. The identity check uses original indices, fixture and channel identifiers and a non-cryptographic checksum over the source excluding editable numbers.

## Evidence

Four [public grandMA2 3.9.60 layer exports](https://github.com/bozi6/hello-world/tree/2ce55daa1b4f5f3ab8b72689527d05d9a9f8af7c/ma2xml2capture/xmlz) yielded 12, 42, 38 and 348 editable mounts. The last file, millenaris.xml, has 349 fixtures including a fog machine without coordinates. The 38-mount file includes nine multipatch copies. The [community repatch samples](https://github.com/chienchuanw/gma2-plugins/tree/a7e85fd1c2d53d4505e3c716ef2acf139176a3c4/tests/repatch-from-layer/fixtures) yielded ten editable single-instance mounts and an explicit refusal of the all-multi-instance layer.

Unedited saves of all five supported files matched the inputs byte for byte. After a 250 mm X translation on every supported mount, Python ElementTree independently verified all 450 moves and confirmed that restoring just those values reproduced each original tree. External examples are excluded from this repository.

Run `npx vitest run src/studio/__tests__/ma2Exchange.test.ts` for malformed inputs, identity mismatches, mixed layers and a generated 400-mount file using Nightfall's Red Rocks coordinates. The stress case checks all 1,200 edited coordinates on reopen.
