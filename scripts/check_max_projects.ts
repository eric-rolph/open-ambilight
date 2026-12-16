/** Read-only Max corpus verification. No editor or patch code is launched. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { maxInventory, maxControls, writeMaxLayout, writeMaxConstant } from '../src/studio/maxProject';

const root = process.argv[2] ?? "C:/Program Files/Cycling '74/Max 9";
const cases = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) =>
  /\.maxpat$/i.test(name),
);
assert(cases.length, 'Choose a directory of Max patchers.');
const report = {
  patches: 0,
  patchers: 0,
  boxes: 0,
  cords: 0,
  controls: 0,
  readOnly: 0,
  unresolved: 0,
  missingBounds: 0,
  emptyPatches: 0,
  duplicateKeys: 0,
  layoutReopens: 0,
  controlReopens: 0,
  failures: 0,
};
function json(bytes: Uint8Array) {
  // Independent standard JSON reader with only legacy trailing decimal points normalized.
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return JSON.parse(
    raw.replace(/"(?:\\.|[^"\\])*"|-?\d+\.(?=[,\s\]}])/g, (token) =>
      token.startsWith('"') ? token : token + '0',
    ),
  );
}
for (const [index, name] of cases.entries()) {
  try {
    const bytes = readFileSync(join(root, name));
    const document = json(bytes);
    if (!document.patcher.boxes.length) {
      assert.throws(() => maxInventory(bytes), /at least one box/);
      report.emptyPatches++;
      continue;
    }
    const inventory = maxInventory(bytes);
    const pending = [document.patcher];
    let boxes = 0,
      missing = 0,
      unresolved = 0;
    while (pending.length) {
      const patch = pending.pop();
      report.patchers++;
      const ids = new Map<string, any>();
      for (const { box } of patch.boxes) {
        ids.set(box.id, box);
        if (box.patcher) pending.push(box.patcher);
        if (!box.patching_rect) missing++;
        boxes++;
      }
      for (const { patchline } of patch.lines) {
        for (const [name, field] of [
          ['source', 'numoutlets'],
          ['destination', 'numinlets'],
        ]) {
          const [id, index] = patchline[name];
          if (!ids.has(id) || index >= ids.get(id)[field]) unresolved++;
        }
        report.cords++;
      }
    }
    assert.equal(inventory.rows.length, boxes);
    assert.equal(inventory.canEdit, !unresolved && !missing);
    report.patches++;
    report.boxes += boxes;
    const controls = maxControls(bytes);
    if (unresolved || missing) {
      report.readOnly++;
      report.unresolved += unresolved;
      report.missingBounds += missing;
      assert.equal(controls.length, 0);
      assert.throws(() => writeMaxLayout(bytes), /missing ports or box bounds/);
      continue;
    }
    const positions = document.patcher.boxes.map(({ box }: any) => box.patching_rect);
    const dx = 64 - Math.min(...positions.map((p: number[]) => p[0]));
    const dy = 64 - Math.min(...positions.map((p: number[]) => p[1]));
    for (const rect of positions) {
      rect[0] += dx;
      rect[1] += dy;
    }
    for (const { patchline } of document.patcher.lines) {
      const bends = patchline.midpoints ?? [];
      for (let i = 0; i < bends.length; i += 2) {
        bends[i] += dx;
        bends[i + 1] += dy;
      }
    }
    const moved = writeMaxLayout(bytes);
    assert.deepEqual(json(moved), document);
    assert.equal(maxInventory(moved).rows.length, boxes);
    report.layoutReopens++;
    report.controls += controls.length;
    if (controls.length) {
      const { id, key, value, type } = controls[0];
      const expected = json(bytes);
      let box = expected;
      for (const path of id.split('/')) box = box.patcher.boxes.find((o: any) => o.box.id === path).box;
      const delta = type === 'integer' ? 1 : 0.125;
      const next =
        value + delta >
        Math.min(box.maximum ?? Infinity, box.saved_attribute_attributes?.valueof?.parameter_mmax ?? Infinity)
          ? value - delta
          : value + delta;
      const edited = writeMaxConstant(bytes, id, key, next);
      if (key === 'message')
        box.text = String(next) + (type === 'float' && Number.isInteger(next) ? '.0' : '');
      else box.saved_attribute_attributes.valueof.parameter_initial = [next];
      assert.deepEqual(json(edited), expected);
      assert.equal(maxControls(edited)[0].value, next);
      report.controlReopens++;
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'Max · Duplicate property in the patch.') {
      report.duplicateKeys++;
      continue;
    }
    report.failures++;
    console.error(
      'Patch ordinal',
      index + 1,
      error instanceof Error && error.message.startsWith('Max ·')
        ? error.message
        : 'Independent verification failed.',
    );
  }
}
console.log(JSON.stringify(report, null, 2));
if (report.failures || !report.patches) process.exitCode = 1;
