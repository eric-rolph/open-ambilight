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

On Windows with TouchDesigner 2025.33550 the archive tools rebuilt eight bundled examples, including the two Ableton demos, Bitwig, OAK and DomeViewer. Projects ranged from 9 to 8,419 original members. All kept their order and bytes, including case variants that the Windows expansion tool stores as numbered files. A separate extraction returned all 32 Nightfall cues and nine columns. Chrome compared the binary return to the TSV and found a deliberately changed name and 125 ms shift on cue 2. These checks cover the project container and cue cells. Editor loading, operator execution and media synchronization remain unverified. Run `python -m unittest discover -s tests -p test_touch_project.py`. Set `OA_TRUSTED_TOUCH_TEST_TOE` to an absolute path to a trusted clean project to enable the installed-tool check.

Run `npm test -- src/studio/__tests__/touchNative.test.ts` and `python scripts/check_touch_native.py`. The Python check executes only a locally generated test module against simulated DAT and file chooser APIs. It reconstructs state from saved rows and storage, tests a naming collision, rejects corrupt or mismatched cells, and compares a 32-cue Nightfall table with 11 columns before and after one change. The simulation checks generated code and file preservation. A native qualification still needs TouchDesigner itself, a saved and reopened project, a returned table and an independent playback check.
