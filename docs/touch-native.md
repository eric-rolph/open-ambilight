# Bring Studio cues into a TouchDesigner project

Use the bridge to put an editable cue table into a TouchDesigner network. It creates one disconnected Table DAT in the same component as the Python Text DAT. The bridge has no signal connections, media playback, automatic callbacks or hardware output. TouchDesigner owns the native project, its operators, links and media. Studio exchanges the [cue table](touchdesigner-table.md).

## Build a native project copy on Windows

For an existing trusted project, the [local helper](../scripts/touch_project.py) uses Derivative's [toeexpand and toecollapse](https://docs.derivative.ca/.toe) utilities. Use a local copy with a top-level container or base COMP, no existing `oa_cues` node there, and an unused output name. The default parent is `/project1`. For a different top-level component such as `/OAK`, add `--parent OAK` to both commands. Keep media links intact. Only run this on trusted inputs. The vendor tool expands the project before the helper can inspect the members, and opening a project in the editor can run its existing scripts.

1. In [Native projects](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=native&at=42) choose a TOE and **Use Studio cues**. Choose **Save .table**. For a prior cue table, pair a TSV or expanded `.table`, review the changes and choose **Prepare revision**. Save the binary revision as `oa_cues.table`.
2. Use a local checkout with Node 22, `npm ci`, Python 3.11+ and TouchDesigner installed. From the checkout run the following with paths to your copies. For a custom installation add `--bin "D:\Derivative\TouchDesigner\bin"`.

```powershell
python scripts/touch_project.py --trusted "Design.toe" "oa_cues.table" --out "Review.toe" --report "Build.json"
python scripts/touch_project.py --trusted "Review.toe" --extract "Returned.table" --report "Check.json"
```

3. **Compare return** accepts either `Returned.table` or a TSV for either source type. A matching header plus 32 cue rows gives 33 records. Inspect changed cells and the SHA-256 of each file. Keep the build report separate from evidence of editor playback.
4. Open the new copy offline in a licensed editor. Verify the disconnected DAT's contents and paths, save under another name, close and reopen. Run the extract command on that saved file with fresh output names. Compare again before connecting the table to downstream operators.

The helper expands and rebuilds in a fresh temporary folder. It checks original member names, order and hashes, plus the two intended new members, by expanding the result again before writing. Existing destinations and node collisions stop the operation. Limits include 128 MiB per project, 512 MiB expanded, 100,000 members and simple local paths. Native table support is experimental and restricted to the observed text-cell layout, 1–512 cues, 4–128 columns and up to 4 MiB of decoded text. Conversion to TSV uses UTF-8 with LF and a final newline. Keep the original TSV if its BOM or line endings matter.

## Compare a project's visual network

Use `--inventory` on any trusted project handled by the installed archive tools, even if it has no Studio cues or `/project1`. Use `--compare` to check an independently returned copy. Both operations run locally with Python and `toeexpand` and leave the projects untouched.

```powershell
python scripts/touch_project.py --trusted "Design.toe" --inventory --report "Network.json"
python scripts/touch_project.py --trusted "Design.toe" --compare "Returned.toe" --report "Differences.json"
```

Each report includes the input file's SHA-256. The comparison also includes the returned SHA-256. A comparison exits with code 0 for matching expanded data, 1 for differences and 2 for an invalid request or failed check. Inspect the warnings in either successful report. `identical` compares the two original archive hashes. Repacking can change the archive hash while preserving every expanded file.

To review the report in Studio, open **File exchange → Native projects**, choose the original TOE and expand **Compare TouchDesigner networks**. Select the returned TOE and the comparison JSON together. Studio checks both file fingerprints, the report format and the consistency of its totals. The report must come from a trusted local run. These checks cannot authenticate its author or prove the reported graph ran.

The inventory lists operator paths, families, types, tile positions and sizes, numbered input sources, additional inputs and export references. It includes parameter names, serialized flags and a checksum of each complete record, including custom parameters and sequence entries. The helper reads the expanded data without evaluating expressions, scripts or storage dictionaries. The reports omit parameter contents, project filenames and media paths. Keep them private because operator names, field names and checksums can still reveal details about a production.

The comparison matches operators by case-sensitive path. A rename appears as a removal and an addition. It flags rerouted and missing connections by input number, tracks changes to parameters and layout, and compares the hashes and relative order of project members. It reports opaque member changes with a short identifier. A change in an unparsed field can be grouped with other changes to the same member. Review the full difference counts and the first 100 issues. A warning about unresolved input paths means the referenced operator was absent from the static descriptors. Inspect these paths in TouchDesigner before accepting the return.

The parser covers observed `.n`, `.parm` and `.cparm` records. It bounds detailed inventory output to about 8 MiB, checks at most 500,000 decoded parameter and link records, and compares individual graph members above 8 MiB by hash. Comparison uses the full expanded data even if inventory display is truncated. Matching hashes cannot verify a live operator cook, dynamically created links, external dependencies, media decoding or appearance on screen.

## Check the receiving folder for missing files

Run the comparison against the two delivery folders. Keep each project with the media supplied for that version.

```powershell
python scripts/touch_project.py --trusted Sent/Design.toe --compare Returned/Design.toe --check-files --report Delivery.json
```

Open the returned TOE and Delivery.json together under **Compare TouchDesigner networks**. Studio lists local references found, missing references and fields needing manual review for both folders. Even identical archives can have different media available. A missing local reference in either folder returns exit code 1. A missing reference affects the delivery check independently of the graph difference count. You can also add `--check-files` to `--inventory` for a single project.

The helper checks file presence for simple forward-slash paths relative to the TOE. It recognizes saved flag-zero file inputs for movies, point files, audio, geometry, DATs and fonts, plus externaltox on components. It treats expressions, unrecognized operators, remote or absolute paths, parent traversal and links as unverified. It never opens media, executes expressions or searches other folders. A reference can be inactive or resolved differently at runtime. Inspect that operator in the editor. The report shows up to five missing operator and parameter names per project and omits the file path values.

The Windows archive test rebuilt a bundled NewProject example with a project-relative movie input, put identical TOE copies in two directories and omitted the referenced file in one. The check caught the missing file despite zero graph differences and cleared the warning after a placeholder was restored. This proves presence checks only. Use a licensed editor to verify decoding and actual playback.

The eight bundled 2025.33550 projects contained 133 unresolved static input paths. Every one passed through a component with a saved clone parameter. The inventory distinguishes these from missing paths with an externaltox ancestor or no recognized ancestor. All remain unresolved until verified in the editor.

## Revise a saved visual parameter

In **Native projects**, open the original TOE. Under **Edit a visual parameter**, select **Choose inventory** and load `Network.json` from the inventory command above. Select the operator and field, enter a decimal and choose **Save edit plan**. Apply that plan to a new copy with the local helper.

```powershell
python scripts/touch_project.py --trusted Design.toe --plan Edit.json --out RevisedVisual.toe --report ChangedVisual.json
```

Use your actual plan filename. The plan includes the new value, so keep it private. The helper checks both the project and parameter record hashes. If either changed, generate a fresh inventory and review the edit again. For direct command-line edits, replace `--plan Edit.json` with `--set-literal /project1/displace1 displaceweight1 0.5 --expect-record SHA256`, using the operator, eligible field and record hash from your inventory.

Open the original in Studio. Under **Compare TouchDesigner networks**, choose the new TOE and comparison JSON together. The command returns 0 after verifying exactly one changed parameter. The report includes both project fingerprints and, with `--plan`, the SHA-256 of the exact plan file. Keep the downloaded plan unchanged for review. A separate `--compare` should return 1 for the intended difference.

The helper supports existing plain decimals from 0 through 1 for RGB and alpha on Constant TOPs, text and background color on Text TOPs, and diffuse or specular RGB on Phong MATs. Displace TOP weights can range from −1 to 1. These are conservative editing limits. Only a single unquoted value with the observed zero flag is eligible. The helper excludes custom parameters, exports on that operator, expression or binding records, menus, code, pulses and device settings. See Derivative's [parameter modes](https://derivative.ca/UserGuide/Parameter_Mode) for how the editor treats a constant, expression, export or binding. Operator scripts and external inputs can still alter behavior at runtime.

The helper works in a temporary copy. Before saving it compares member order, all file hashes, the exact revised parameter bytes, warnings, graph counts and the one changed parameter after rebuilding and expanding again. Eleven revisions passed these checks across seven bundled projects. Five independent changes in one example covered both displacement weights and three diffuse color components. Separate comparisons reproduced each one-field difference. To include an installed-tool test in the Python suite, set `OA_TRUSTED_TOUCH_VISUAL_TOE` to a trusted project containing an eligible field.

## Update an existing Studio cue table

Use `--update` to keep the same node and replace only its table in a new copy. Use the project previously built by the local helper and the revised Studio binary table.

```powershell
python scripts/touch_project.py --trusted "Review.toe" "Revision.table" --update --out "Revised.toe" --report "Revision.json"
python scripts/touch_project.py --trusted "Review.toe" --compare "Revised.toe" --report "Revision-diff.json"
```

The helper checks for the exact original Studio descriptor and a valid prior Studio cue table. It rejects extra sidecars, detected downstream wires, exports referencing the table and unsupported graph syntax. The rebuilt copy must pass re-expansion with the same member order and all other member hashes unchanged. A changed table produces one opaque member difference. Extract it to check the actual cells. Review expressions and scripts that might refer to the table before connecting or opening the new copy. A static inspection cannot rule out runtime references.

## Create and save the table in the editor

1. Save a Studio cue TSV and keep that exact file for comparison. To retain custom columns, use the bridge generated for the reviewed TSV copy. A fresh Studio export contains Studio columns only.
2. In a disposable copy of the TouchDesigner network, create a **Text DAT** named `oa_bridge` under `/project1`. Review the generated Python file, then paste its full contents into the Text DAT. Keep the DAT embedded in the project with no external file sync. Only use a module you generated from a trusted Studio build. Keep the TSV itself as data.
3. In the Python Textport run the following line. Adjust the path if you used a different component. Derivative documents [DAT modules](https://derivative.ca/UserGuide/DAT_Class) and [working with DATs in Python](https://derivative.ca/UserGuide/Working_with_DATs_in_Python).

```python
op('/project1/oa_bridge').module.create_table()
```

The module decodes the embedded UTF-8 table. It asks the [parent component to create](https://derivative.ca/UserGuide/COMP_Class) a new `oa_cues` Table DAT. TouchDesigner may assign a numbered name if that name is taken. The module populates the [table rows](https://derivative.ca/UserGuide/TableDAT_Class) and reads each [cell string](https://derivative.ca/UserGuide/Cell_Class) back before recording the actual node name and source fingerprint in [operator storage](https://derivative.ca/UserGuide/OP_Class). The contents of the cells never run as Python.

4. Confirm the new path and cue count printed in the Textport. Inspect the header, first and last cue, non-English labels, empty cells and any custom columns. Keep both DATs in the same component under their saved names.
5. Save as a **new** `.toe` file. Close it and reopen that saved file in TouchDesigner. Leave the cells unchanged for the first check. Do not run `create_table()` again.

## Return data after a native reload

Run the export command in the Python Textport.

```python
op('/project1/oa_bridge').module.export_table()
```

The bridge reads the current Table DAT and opens the [save dialog](https://derivative.ca/UserGuide/UI_Class). Choose an unused filename ending in `.tsv`. Cancelling leaves the file system unchanged. Export uses exclusive creation and refuses to overwrite a file. The bridge checks the original column names and order, row count and cue ID / number pairs. It preserves the source BOM choice, line endings and final newline. It rejects embedded control characters and files over 4 MiB.

Compare that file to the Studio source before making any edits. Then change a `cue_name` or `start_s` cell, save the project under another name, reopen and export to a second TSV. Check the exact changed cells. Open the returned TSV in Studio for timing validation and a separate approval. Studio can update names and start times. Custom columns and media references travel in TSV copies. Routing those columns to other operators is a separate creative choice. Avoid connecting untrusted text to expression evaluators or scripts.

## Verification boundaries

Across eight bundled sample projects, the offline inventory counted 11,429 operators, 4,495 input connections, 211 export references, 108,354 parameter records and 19,989 custom parameter records. It flagged 133 input paths without a matching static descriptor. All eight clean rebuilds had zero expanded differences. Two archives also matched byte for byte. Inserting a Studio table added exactly one operator and one opaque member per project. Updating its cells changed only that opaque member. A separate deliberately edited copy changed one input to a Displace TOP, changed its displacement weight and removed an output TOP. The comparison reported all three edits.

On Windows with TouchDesigner 2025.33550 the archive tools rebuilt eight bundled examples, including the two Ableton demos, Bitwig, OAK and DomeViewer. Projects ranged from 9 to 8,419 original members. All kept their order and bytes, including case variants that the Windows expansion tool stores as numbered files. A separate extraction returned all 32 Nightfall cues and nine columns. Chrome compared the binary return to the TSV and found a deliberately changed name and 125 ms shift on cue 2. These checks cover the project container and cue cells. Editor loading, operator execution and media synchronization remain unverified. Run `python -m unittest discover -s tests -p test_touch_project.py`. Set `OA_TRUSTED_TOUCH_TEST_TOE` to an absolute path to a trusted clean project to enable the installed-tool check.

Run `npm test -- src/studio/__tests__/touchNative.test.ts` and `python scripts/check_touch_native.py`. The Python check executes only a locally generated test module against simulated DAT and file chooser APIs. It reconstructs state from saved rows and storage, tests a naming collision, rejects corrupt or mismatched cells, and compares a 32-cue Nightfall table with 11 columns before and after one change. The simulation checks generated code and file preservation. A native qualification still needs TouchDesigner itself, a saved and reopened project, a returned table and an independent playback check.
