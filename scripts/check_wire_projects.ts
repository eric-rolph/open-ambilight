/** Local read-only qualification. No vendor files enter the repository. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { wireControls, wireInventory, writeWireLayout, writeWireConstant } from '../src/studio/wireProject';

const root = process.argv[2] ?? 'C:/Program Files/Resolume Wire/Documentation/Nodes';
const report = {
  patches: 0,
  nodes: 0,
  connections: 0,
  controls: 0,
  layoutReopens: 0,
  controlReopens: 0,
  failures: 0,
};
const json = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));
const cases = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.wire$/i.test(f));
assert(cases.length, 'Choose a folder containing Wire patches.');
for (const [index, file] of cases.entries()) {
  try {
    const bytes = readFileSync(join(root, file));
    const inventory = wireInventory(bytes),
      controls = wireControls(bytes);
    const original = json(bytes);
    const moved = writeWireLayout(bytes);
    const returned = json(moved);
    const positions = Object.values(original.patch.nodes).map((n: any) => n.bounds);
    const dx = 64 - Math.min(...positions.map((p) => p.x)),
      dy = 64 - Math.min(...positions.map((p) => p.y));
    for (const p of positions) {
      p.x += dx;
      p.y += dy;
    }
    assert.deepEqual(returned, original);
    assert(Buffer.from(writeWireLayout(moved)).equals(moved));
    assert.equal(wireInventory(moved).rows.length, inventory.rows.length);
    report.layoutReopens++;
    if (controls.length) {
      const { id, key, value } = controls[0];
      const replacement = value === 0 ? 1 : 0;
      const revised = writeWireConstant(bytes, id, key, replacement);
      const expected = json(bytes);
      expected.patch.nodes[id].constants[key].value = replacement;
      assert.deepEqual(json(revised), expected);
      assert.equal(wireControls(revised)[0].value, replacement);
      assert.deepEqual(wireInventory(revised).rows, inventory.rows);
      report.controlReopens++;
    }
    report.patches++;
    report.controls += controls.length;
    report.connections += original.patch.connections.length;
    report.nodes += inventory.rows.length;
  } catch (e) {
    report.failures++;
    console.error(
      'Patch ordinal',
      index + 1,
      e instanceof Error && e.message.startsWith('Resolume Wire')
        ? e.message
        : 'Reopen or comparison failed.',
    );
  }
}
console.log(JSON.stringify(report, null, 2));
if (report.failures) process.exitCode = 1;
