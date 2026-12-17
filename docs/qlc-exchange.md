# QLC+ workspace exchange

Start with a trusted UTF-8 `.qxw` workspace and a matching Studio rig. Keep the original file. The exchange moves fixture addresses between the two designs. It keeps the QLC+ functions, scenes, virtual console, input and output configuration, scripts and file links in the saved copy. Studio does not interpret those functions or run scripts from a workspace.

1. Open the workspace for inventory. Check names, manufacturer, model, mode, channel counts and addresses. Inventory numbers show the internal fixture ID plus one. The comparison uses Studio fixture numbers. Matching uses unique names, so sorting fixtures differently is fine.
2. Review the proposed patch. Each workspace fixture must have one Studio match with the same slot count in a single universe. Capitalization matters. Leading and trailing spaces are ignored. Studio checks the entire merged patch, including unchanged fixtures. Check real channel functions manually. Two modes can have equal widths and different meanings.
3. To bring addresses into Studio, apply the reviewed change. To move the Studio patch into QLC+, save a new copy using the existing workspace as a template. Only the changed decimal digits in direct fixture Universe and Address fields are replaced. The stored zero-based address 0 in universe 0 displays as 1/1.
4. Open the copy offline in the destination system. Check output assignments, any absolute DMX references, linked files and scripts before connecting equipment. These settings and references are preserved verbatim and may need adjustment after repatching. Recheck fixture definitions against the library on that computer.

The optional fresh workspace writer accepts generic one-channel dimmers only. It creates a minimal patch without functions, output assignments or device configuration. For moving heads, multi-cell devices and other profiles, start with a workspace that already has the correct makes, models and modes. The adapter rejects cross-universe devices, overlapping addresses, duplicate IDs, unresolved names and ambiguous matches. The input limit is 16 MiB and 8,192 fixtures.

## Review a returned QXW

In **File exchange → Native projects**, choose the original workspace. Prepare a revision and save the handoff before opening the copy offline in QLC+. Save under another name, close and reopen in QLC+, then choose **Compare return** in Studio. The sent revision is the reference. Keep an untouched control save to identify changes introduced by the destination application.

Patch rows use the workspace's native fixture ID, starting at zero. Their three numbers are the one-based universe, one-based address and channel count. Settings checks cover fixture identity and profile fields, scene levels by function and fixture, other function contents, engine routing, Virtual Console, Simple Desk and additional XML settings. Reports identify which settings changed without including paths, scripts, names or their contents. Inspect the two local files in QLC+ to see why.

The comparison permits reordered fixture and function records, attribute order, XML indentation, and reordered scene channels or fixture values. Chaser step order and console layout remain significant. Unexpected changes to application metadata or unrecognized XML can require review. Comments and external files are outside the comparison. Duplicate identities, malformed scene channel pairs, nesting beyond 96 levels per settings record and more than 100,000 settings records stop comparison.

## Validation

The reference was the [QLC+ 4.14.3 sample workspace](https://github.com/mcallegari/qlcplus/blob/QLC%2B_4.14.3/resources/samples/Sample.qxw). Its Creator record reports version 4.0.2. The [fixture reader and writer](https://github.com/mcallegari/qlcplus/blob/QLC%2B_4.14.3/engine/src/fixture.cpp) document the data fields used here.

A test used disabled Studio fixtures with matching names and widths to shift all 13 sample addresses by one universe and eight slots. An independent Python XML reader checked each position. The original bytes from the first function onward, including all 114 functions, survived unchanged. Restoring the original addresses reproduced the entire input byte for byte. The input SHA-256 was `827052546c68f1c9cad8328be558f159e90282e689da3ce9e9cb7935198629f1`.

The return reader counted 13 fixtures, 114 functions and 1,242 scene levels in this sample. Changing the first scene's second level from 255 to 254 produced one changed record for function 0, fixture 0. This test modified a file copy in memory.

Run `npx vitest run src/studio/__tests__/qlcExchange.test.ts src/studio/__tests__/qlcReturn.test.ts` for the generated stress case. It uses the Nightfall Red Rocks rig, 400 reversed-order fixture records, 101 universes and 9,600 pixels. This checks address transfer and retention of the Studio personality objects. The stress template is synthetic. Native QLC+ loading, installed fixture definitions, function playback, supported universe count on a given QLC+ version and physical equipment remain unverified.
