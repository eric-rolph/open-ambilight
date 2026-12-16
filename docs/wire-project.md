# Resolume Wire patches

Studio reads uncompiled UTF-8 `.wire` JSON patches with format version 1.1.0. A patch is an editable node graph. Treat media, plugins, scripts and other referenced dependencies as separate material. Use Wire for packaging or deployment. Resolume documents [project saving and compiled formats](https://resolume.com/support/en/wire-saving-consolidating) and [node inlets and outlets](https://resolume.com/support/en/wire-node-anatomy).

## Rehearse a change

1. Save a working copy of the source patch. Keep its media and relative folder structure available. Use only trusted files when opening a patch in Wire.
2. Inspect the node count and connection count. Every connection needs existing endpoints and nonempty port names. Multiple links to an inlet can be valid. The original order of incoming links stays intact. The parser checks input groups and member IDs. It cannot verify an installed plugin's port schema.
3. Choose one revision. A layout move puts the smallest node X and Y at 64 while retaining the spacing between nodes. The camera stays unchanged, so frame the nodes again in Wire if the view looks empty. An input edit replaces the value of a single unconnected scalar `float` or `integer` constant. Identify it by node ID and inlet key. Leave connected inputs, arrays, strings, texture references and other types in Wire. Review the operator's permitted range there.
4. Save a new file. Studio edits only the selected numeric tokens, retaining encoding, whitespace, custom data and unrelated high-precision numbers. The revised file passes the same structural checks as the source. Studio never evaluates embedded code, resolves asset paths or initiates connections from the file.
5. Open the revision offline in the originating Wire version. Check node positions, exposed inputs, default values, port links, preview frames and any warnings. Save to another file, reopen it and compare the saved patch against the revision. Verify performance and media separately.

## Interpreting a comparison

Each numbered node contributes one comparison row for its bounds. Settings records cover node classes, names, constants, attributes, extension data, connections, input order and project metadata. A settings difference reports the affected record without printing private values or file paths. Changes to the camera or selection may appear as a patch settings difference. A changed graph may produce several differences per node. The comparison checks stored content and cannot establish equivalent rendering.

The reader bounds each input at 16 MiB, 8,192 nodes, 65,536 connections and 64 levels of nesting. Duplicate JSON fields, dangling connections, malformed numeric values, missing input groups and unsupported document versions stop the exchange.

## Local evidence

Run `npm test -- src/studio/__tests__/wireProject.test.ts`. With the documented patches installed locally, run `npx --no-install jiti scripts/check_wire_projects.ts` or pass the Wire documentation nodes folder as the first argument. The read-only script checks the supplied examples in memory. It neither launches Wire nor embeds sample files in the repository.

The local Windows sample collection contained 412 patches, 6,113 nodes and 4,860 links. Studio translated the graph and reopened all 412, then verified that repeating the move reproduced identical bytes. Of 3,822 eligible scalar inputs, the script changed one in each of the 379 patches with an eligible input and confirmed that all other parsed fields matched. These checks establish file-level behavior. Native Wire reload, media resolution, plugin execution and frame output still require a separate rehearsal.
