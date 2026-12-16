# Bring Studio cues into a TouchDesigner project

Use the bridge to put an editable cue table into a TouchDesigner network. It creates one disconnected Table DAT in the same component as the Python Text DAT. The bridge has no signal connections, media playback, automatic callbacks or hardware output. TouchDesigner owns the native project, its operators, links and media. Studio exchanges the [cue table](touchdesigner-table.md).

## Create and save the table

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

Run `npm test -- src/studio/__tests__/touchNative.test.ts` and `python scripts/check_touch_native.py`. The Python check executes only a locally generated test module against simulated DAT and file chooser APIs. It reconstructs state from saved rows and storage, tests a naming collision, rejects corrupt or mismatched cells, and compares a 32-cue Nightfall table with 11 columns before and after one change. The simulation checks generated code and file preservation. A native qualification still needs TouchDesigner itself, a saved and reopened project, a returned table and an independent playback check.
