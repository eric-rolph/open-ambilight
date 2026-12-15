# Fixture and focus exchange

Open **Patch → Profiles**. The exports operate on the draft without enabling fixtures or changing the patch.

* **Original file** downloads the untouched source of a directly opened GDTF or JSON while its imported drafts are displayed. This keeps every mode, resource and unsupported function. The file stays local and is not embedded in saved projects. Retain the original ZIP for library imports.
* **Save mode** stores the edited Studio profile including its reviewed mappings and supported declarations.
* **Planning GDTF** generates the same single-mode profile used for portable MVR. Review the reserved and partially mapped slots. The generated file uses planning geometry and cannot replace a manufacturer's full library.
* **OFL JSON** writes a single planning mode for dimmer, RGBW, CMY, pan, tilt, zoom and focus, including fine aliases and linear pixel templates. Manufacturer is recorded in the comment. Off slots become empty. Template labels and aliases are standardized. Reimport checks slot ownership, cell order and active travel before download. Unsupported functions, reversed travel and mixed pixel resolutions are refused. Use the original file to retain source topology and mappings outside this subset.

MVR import keeps a referenced focus point's UUID, label and world matrix. Fresh and portable exports share one definition across fixtures, flattening the group transform. The comparison report distinguishes changes to the assignment, label, position and basis. Studio focus notes remain separate. These references do not program motor travel. Use source revision for unrelated objects, unreferenced points, original hierarchy and manufacturer resources. A comparison does not automatically merge target changes.

## Checks

The focused tests are in `mvrFocus.test.ts` and `oflExport.test.ts`. Independent reader checks use `scripts/cross_read_mvr.py`. The [OFL fixture schema](https://github.com/OpenLightingProject/open-fixture-library/blob/master/schemas/fixture.json), [MVR specification](https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md) and [GDTF specification](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md) describe the exchange formats. A matching file footprint does not establish device behavior or physical calibration.
