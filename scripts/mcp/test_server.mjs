import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = fileURLToPath(new URL('./server.mjs', import.meta.url));
function temp(t) {
  const path = mkdtempSync(join(tmpdir(), 'studio-test-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
async function connect(t, ...flags) {
  const client = new Client({ name: 'studio-rehearsal', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry, ...flags], cwd: tmpdir() });
  t.after(() => client.close());
  await client.connect(transport);
  async function call(name, args = {}, failure) {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    if (failure) {
      assert.equal(result.isError, true, name);
      assert.match(text, failure);
      return;
    }
    assert.ok(!result.isError, text);
    assert.deepEqual(result.structuredContent, JSON.parse(text));
    return result.structuredContent;
  }
  return { client, call };
}

test('real stdio client rehearses Nightfall, compares channel results and reopens named versions', async t => {
  const path = process.env.OA_MCP_PROOF || temp(t);
  const { client, call } = await connect(t, '--out', path);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(x => x.name).sort(), [
    'command_guide', 'compare_output', 'discard_draft', 'export_review', 'inspect_cue', 'inspect_fixtures',
    'inspect_optics', 'inspect_production', 'inspect_show', 'propose_edit', 'propose_optics', 'review_changes',
  ]);
  const guide = await client.readResource({ uri: 'ambilight://studio/commands' });
  assert.match(guide.contents[0].text, /rescore STYLE/);
  assert.match((await call('command_guide', { topic: 'motion' })).reference, /phrase key/);
  const prompt = await client.getPrompt({ name: 'rehearse_alternatives', arguments: { brief: 'thawing ice' } });
  assert.match(prompt.messages[0].content.text, /thawing ice/);
  const { revision, rig, cueCount, patch } = await call('inspect_show');
  assert.equal(rig.fixtures, 400);
  assert.equal(cueCount, 32);
  const cue = await call('inspect_cue', { cue: 7, layer: 2 });
  assert.ok(cue.music.stemPeaks);
  assert.equal(cue.selectedLayer.choreography.keys[2].level, 1);
  assert.equal((await call('inspect_fixtures', { start: 400 })).fixtures[0].fixture, 400);
  for (const section of ['checks', 'music', 'effects', 'set', 'palettes', 'executors'])
    assert.ok(Array.isArray((await call('inspect_production', { section })).rows));
  const look = (name, intensity) => call('propose_edit', { revision, name, anchor: { cue: 7, layer: 2 },
    lines: ['cue 7 arc palette ' + name.toLowerCase(), 'cue 7 layer 2 phrase key 3 level ' + intensity + '%'] });
  const a = await look('Glacier', 35), b = await look('Ember', 60);
  const review = await call('review_changes', { id: a.id, count: 1 });
  assert.equal(review.nextStart, 2);
  assert.equal(review.changes[0].after, '35%');
  assert.equal((await call('inspect_cue', { id: b.id, cue: 7 })).arc.palette, 'ember');
  const at = a.steps[1].previewTime;
  const comparison = await call('compare_output', { id: b.id, against: a.id, times: [cue.time - .1, at, cue.end + 2] });
  assert.equal(comparison.audio, 'measured');
  assert.equal(comparison.samples[0].differences, 0);
  assert.ok(comparison.samples[1].changed > 0);
  assert.equal(comparison.samples[1].addresses, patch.channels);
  assert.equal((await call('inspect_cue', { cue: 7, layer: 2 })).selectedLayer.choreography.keys[2].level, 1);
  const result = await call('export_review', { ids: [a.id, b.id] });
  assert.match(result.file, /^review-[0-9a-f-]+\.versions\.json$/);
  const file = join(path, result.file);
  const packet = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(packet.source, revision);
  assert.deepEqual(packet.versions.map(v => v.name), ['Glacier', 'Ember']);
  assert.deepEqual(Object.keys(packet.versions[0]).sort(), ['created', 'draft', 'name']);
  console.log(result.file, comparison.samples.map(x => [x.time, x.changed, x.after.affectedCount]));
  await call('export_review', { ids: [a.id], path: 'untrusted' }, /invalid|unrecognized/i);
  await call('export_review', { ids: [a.id, a.id] }, /once/);
  await call('discard_draft', { id: a.id });
  await call('inspect_show', { id: a.id }, /Unknown/);
  assert.ok(existsSync(file));
  await client.close();

  const reopened = await connect(t, '--versions', file);
  const drafts = (await reopened.call('inspect_show')).drafts;
  assert.equal(drafts.length, 2);
  const saved = await reopened.call('review_changes', { id: drafts[0].id });
  assert.deepEqual(saved.draft.lines, a.lines);
  assert.ok(!(await reopened.client.listTools()).tools.some(x => x.name === 'export_review'));
});

test('plain language, follow-ups, protected targets and whole-song composition use the Studio engine', async t => {
  const { call } = await connect(t);
  const { revision } = await call('inspect_show');
  const a = await call('propose_edit', { revision, name: 'Cold', direction: 'Make the first drop glacier blue with 70% motion' });
  assert.equal(a.focusCue, 7);
  const b = await call('propose_edit', { revision, name: 'Dim', parent: a.id, direction: 'a little dimmer' });
  assert.equal(b.lines.length, a.lines.length + 1);
  assert.match(b.lines.at(-1), /^cue 7 arc level/);
  assert.deepEqual((await call('review_changes', { id: a.id })).draft.lines, a.lines);
  const score = await call('propose_edit', { revision, name: 'Midnight', style: 'noir' });
  assert.equal(score.changes, 32);
  assert.ok(score.lines.length <= 24);
  const invalid = (args, error) => call('propose_edit', { name: 'Invalid', revision, ...args }, error);
  await invalid({ revision: '0'.repeat(64), direction: 'blue' }, /revision/);
  await invalid({ lines: ['start strip120'] }, /in Studio/);
  await invalid({ lines: ['cue 7 arc unlock'] }, /lock/);
  await invalid({ lines: ['master 2%', 'send output'] }, /Step 2/);
  await invalid({ direction: 'dimmer', lines: ['master 2%'] }, /exactly one/);
  await invalid({ lines: ['master 2%\nmaster 3%'] }, /one command/);
  await invalid({ lines: Array(25).fill('master 2%') }, /invalid/i);
  assert.equal((await call('inspect_show')).drafts.length, 3);
  await call('compare_output', { id: a.id, times: [190] }, /inside/);
  await call('inspect_fixtures', { count: 26 }, /invalid/i);
});

test('wheel rehearsal separates preview patterns from encoded slots and follows the restored source', async t => {
  const { client, call } = await connect(t);
  const { tools } = await client.listTools();
  assert.equal(tools.find(x => x.name === 'inspect_optics').annotations.readOnlyHint, true);
  const { revision } = await call('inspect_show');
  const guide = (await call('command_guide', { topic: 'optics' })).reference;
  // Keep the Nightfall rehearsal examples in the client resource executable.
  const [target, previewEdit, wheelEdit] = Array.from(guide.matchAll(/```json\n([\s\S]+?)\n```/g), m => JSON.parse(m[1]));
  const inspect = (args = {}) => call('inspect_optics', { ...target, ...args });
  const source = await inspect();
  assert.deepEqual(source.before, source.after);
  assert.equal(source.revision, revision);
  assert.equal(source.audio, 'measured');
  assert.equal(source.before.catalog, 'rivale-65');
  assert.equal(source.before.cue, 7);
  assert.ok(source.before.start < target.time && target.time < source.before.end);
  assert.equal(source.menus.length, 1);
  const chart = source.menus.find(m => m.number === source.before.menu);
  const indexed = chart.wheels.find(w => w.key === 'indexedGobo');
  assert.equal(indexed.selector, 32);
  assert.equal(indexed.drive, 2);
  assert.equal(indexed.stepped, false);
  assert.equal(indexed.slots.find(s => s.slot === '7').pattern, 'Nested rings');
  assert.deepEqual(indexed.slots.find(s => s.slot === '0').motions, ['rest']);
  assert.deepEqual(indexed.slots.find(s => s.slot === '3').motions, ['rest','index','forward','reverse']);
  assert.deepEqual(chart.wheels.find(w => w.key === 'fixedGobo').slots[1].motions, ['rest']);
  assert.match(indexed.slots.find(s => s.slot === '3').label, /Nested triangle/);
  assert.equal(chart.wheels.find(w => w.key === 'fixedGobo').drive, 0);
  assert.equal((await call('inspect_show')).drafts.length, 0);

  const preview = await call('propose_edit', { ...previewEdit, revision });
  const simulated = await inspect({ id: preview.id });
  assert.equal(simulated.after.preview, 'dots');
  assert.equal(simulated.changes.find(x => x.key === 'gobo').status, 'preview');
  assert.ok(simulated.changes.every(x => x.changedBytes === 0));
  const compare = (id) => call('compare_output', { id, fixture: 1, times: [30, 31, 39] });
  assert.deepEqual((await compare(preview.id)).samples.map(s => s.changed), [0, 0, 0]);

  const physical = await call('propose_edit', { ...wheelEdit, revision });
  const result = await inspect({ id: physical.id, against: preview.id });
  assert.equal(result.left, preview.id);
  assert.equal(result.right, physical.id);
  assert.equal(result.before.preview, 'dots');
  const wheel = (r, key = 'indexedGobo') => r.after.wheels.find(w => w.key === key);
  const reading = wheel(result);
  assert.equal(reading.status, 'matched');
  assert.equal(reading.origin.owner, 'assistant');
  assert.equal(reading.origin.cue, 7);
  assert.equal(reading.requested, 'rivale-65:3@forward35');
  assert.equal(reading.resolved, reading.requested);
  assert.equal(reading.readback, reading.requested);
  assert.ok(result.after.projectedMasks.some(mask => mask.wheel === 'indexedGobo' && mask.value === reading.requested));
  assert.equal(result.changes.find(x => x.key === reading.key).changedBytes, 3);
  const addresses = reading.bytes.map(x => [x.universe, x.channel, x.value]);
  assert.deepEqual(addresses, [[1, 32, 34], [1, 33, 168], [1, 34, 180]]);
  const wire = await compare(physical.id);
  assert.deepEqual(wire.samples.map(s => s.changed), [0, 3, 0]);
  assert.deepEqual(wire.samples[1].channels.filter(x => x.before.value !== x.after.value)
    .map(x => [x.universe, x.channel, x.after.value]), addresses);
  const restored = wheel(await inspect({ id: physical.id, time: 39 }));
  assert.equal(restored.origin.kind, 'restore');
  assert.equal(restored.status, 'held');
  assert.equal(restored.readback, 'rivale-65:0');
  const carry = await call('propose_edit', { revision, name: 'Carry', lines: [
    'cue 7 fixture 1 indexedgobo 3@forward35 track',
    'cue 7 fixture 97 indexedgobo 2@stepreverse37 only',
    'cue 7 fixture 169 prism1 macro16 only',
  ] });
  const inherited = wheel(await inspect({ id: carry.id, time: 39 }));
  assert.equal(inherited.origin.cue, 7);
  assert.ok(inherited.origin.inherited);
  assert.equal(inherited.readback, reading.readback);
  const stepped = await inspect({ id: carry.id, fixture: 97 });
  const bank = stepped.menus[0].wheels.find(w => w.key === 'indexedGobo');
  assert.ok(bank.stepped);
  assert.ok(bank.slots.find(s => s.slot === '2').motions.includes('stepreverse'));
  assert.equal(wheel(stepped).readback, 'vl3600-54:2@stepreverse37');
  const macro = await inspect({ id: carry.id, fixture: 169 });
  const macros = macro.menus[0].wheels.find(w => w.key === 'prism1').slots.filter(s => s.macro);
  assert.equal(macros.length, 16);
  assert.ok(macros.every(s => s.motions.length === 0));
  assert.equal(wheel(macro, 'prism1').readback, 'lucius-68:macro16');
  assert.equal(wheel(macro, 'prism1').bytes[0].value, 252);

  for (const [line, error] of [
    ['1 fixedgobo 4@forward1', /rotation drive/i],
    ['1 indexedgobo 0@forward1', /position/i],
    ['1 indexedgobo 2@stepreverse37', /position/i],
    ['1 indexedgobo 3@forward101', /position/i],
    ['169 prism1 macro16@forward30', /prism position/i],
  ]) await call('propose_edit', { revision, name: 'Invalid', lines: ['cue 7 fixture ' + line + ' only'] }, error);
  for (const args of [{ time: -1 }, { fixture: 0 }, { fixture: 1.5 }, { fixtureSide: 'bad' }, { slot: 32 }])
    await call('inspect_optics', { ...target, ...args }, /invalid|unrecognized/i);
  await call('inspect_optics', { ...target, time: 182.72 }, /inside/);
  await call('inspect_optics', { ...target, fixture: 401 }, /fixture/i);
  assert.equal((await call('inspect_show')).drafts.length, 3);
  const layered = await call('propose_edit', { revision, name: 'Add static texture', parent: physical.id,
    lines: ['cue 7 fixture 1 fixedgobo 4 only'] });
  const stacked = await inspect({ id: layered.id, against: physical.id });
  assert.deepEqual(stacked.after.projectedMasks.map(x => x.wheel).sort(), ['fixedGobo', 'indexedGobo']);
  assert.equal(stacked.changes.find(x => x.key === 'fixedGobo').changedBytes, 1);
  assert.equal(wheel(stacked).readback, reading.readback);
  const swap = await call('propose_edit', { revision, name: 'Change mode', lines: ['fixtures 2 swap rivale-42'] });
  const replacement = await inspect({ id: swap.id, fixture: 2 });
  assert.equal(replacement.menus.length, 2);
  assert.notEqual(replacement.before.menu, replacement.after.menu);
  assert.equal(replacement.after.enabled, false);
  assert.ok(replacement.after.wheels.every(x => x.status === 'disabled' && !x.example));
  assert.ok(replacement.changes.some(x => x.status === 'incompatible'));
  const patch = await call('propose_edit', { revision, name: 'Repatch', lines: ['fixtures 2 patch 200 1'] });
  const rerouted = await inspect({ id: patch.id, fixture: 2 });
  assert.ok(rerouted.changes.some(x => x.status === 'rerouted'));
  assert.ok(wheel(rerouted).bytes.every(x => x.universe === 200));
  const removal = await call('propose_edit', { revision, name: 'Remove first', lines: ['fixtures 1 remove'] });
  const missing = await inspect({ id: removal.id });
  assert.equal(missing.after, null);
  assert.ok(missing.changes.some(x => x.status === 'removed'));
  const moved = await inspect({ id: removal.id, fixture: 2 });
  assert.equal(moved.after.fixture, 1);
  assert.equal(moved.before.id, moved.after.id);
  assert.deepEqual(await inspect({ id: removal.id, fixtureSide: 'after' }), moved);
  await call('discard_draft', { id: removal.id });
  await call('inspect_optics', { ...target, against: removal.id }, /discarded/);
});

test('structured optics proposals validate the whole interval before returning a reviewable draft', async t => {
  const { call } = await connect(t);
  const { revision } = await call('inspect_show');
  const spin = { key: 'indexedGobo', slot: '3', direction: 'forward', amount: 35 };
  const texture = { key: 'fixedGobo', slot: '9' };
  const args = { revision, name: 'Orbit', cue: 7, fixture: 1, through: 4, wheels: [spin, texture] };
  const guide = (await call('command_guide', { topic: 'wheels' })).reference;
  const example = JSON.parse(guide.match(/\x60{3}json\n([\s\S]+?)\n\x60{3}/)[1]);
  const a = await call('propose_optics', { ...example, revision });
  assert.deepEqual(a.draft.lines, ['cue 7 fixture 1-4 fixedgobo 9 only', 'cue 7 fixture 1-4 indexedgobo 3@forward35 only']);
  assert.deepEqual(a.samples.map(s => [s.cue, s.changedFixtures, s.changedBytes, s.reviewCount]), [[7,4,16,0],[8,0,0,0]]);
  assert.equal(a.firstEndCue, 7);
  assert.equal(a.lastEndCue, 7);
  assert.equal((await call('inspect_optics', { fixture: 4, id: a.draft.id, time: 31 })).after.projectedMasks.length, 2);
  const b = await call('propose_optics', { ...args, parent: a.draft.id, name: 'Reply', cue: 8, wheels: [spin], scope: 'track' });
  assert.equal(b.draft.lines.length, 3);
  assert.equal(b.firstEndCue, 32);
  assert.equal(b.samples[1].changedBytes, 12);
  const c = await call('propose_optics', { ...args, name: 'Ending', cue: 32, wheels: [texture] });
  assert.equal(c.samples.length, 1);
  const lock = await call('propose_edit', { revision, name: 'Hold', lines: ['cue 8 arc lock'] });
  for (const [opts, pattern] of [
    [{ fixture: 96, through: 97 }, /same verified mode/i],
    [{ through: 257 }, /tracking scope/i],
    [{ wheels: [spin, spin] }, /once/i],
    [{ wheels: [{ key: 'indexedGobo' }] }, /pattern or slot/i],
    [{ wheels: [{ ...spin, pattern: 'Nested rings' }] }, /matching position/i],
    [{ wheels: [{ key: 'fixedGobo', pattern: 'Nested rings' }] }, /matching position/i],
    [{ wheels: [{ key: 'indexedGobo', pattern: 'rings' }] }, /matching position/i],
    [{ wheels: [{ ...spin, slot: '0' }] }, /motion/i],
    [{ wheels: [{ ...texture, amount: 30 }] }, /at rest/i],
    [{ wheels: [{ ...texture, direction: 'reverse', amount: 12 }] }, /motion/i],
    [{ wheels: [{ ...spin, slot: 'macro1' }] }, /invalid/i],
    [{ wheels: [{ ...spin, slot: '3@forward30' }] }, /invalid/i],
    [{ cue: 8, parent: lock.id }, /locked/i],
    [{ scope: 'track', parent: lock.id }, /locked/i],
    [{ revision: '0'.repeat(64) }, /revision/i],
  ]) await call('propose_optics', { ...args, name: 'Invalid', ...opts }, pattern);
  assert.equal((await call('inspect_show')).drafts.length, 4);
  const rings = await call('propose_optics', { ...args, name:'Halo',
    wheels:[{ key:'indexedGobo', pattern:'nested rings', direction:'reverse', amount:23 }] });
  assert.deepEqual(rings.inserts, [{ key:'indexedGobo', slot:'7', pattern:'Nested rings' }]);
  assert.deepEqual(rings.draft.lines, ['cue 7 fixture 1-4 indexedgobo 7@reverse23 only']);
  const triangle = await call('propose_optics', { ...args, name:'Triangle',
    wheels:[{...spin, pattern:'3 · Nested triangle'}] });
  assert.deepEqual(triangle.inserts, [{ key:'indexedGobo', slot:'3', pattern:'Nested triangle' }]);
});

test('studio source, custom rig, locked fields, stale file rejection and writable boundary', async t => {
  const dir = temp(t), file = join(dir, 'home.show.json');
  const jiti = createJiti(import.meta.url);
  const { createShow } = jiti('../../src/studio/presets.ts');
  const { serializeTourShow } = jiti('../../src/studio/tourShow.ts');
  const s = createShow('strip120');
  s.cues[0].notes = 'confidential note';
  s.fixtures[0].circuit = 'confidential circuit';
  s.fixtures[0].name = 'confidential.wav';
  s.cues[0].layers[0].program = { origin: 'operator', pinned: ['level'] };
  const text = '\uFEFF' + serializeTourShow(s);
  writeFileSync(file, text);
  const { call } = await connect(t, '--show', file, '--out', dir);
  const { revision, rig } = await call('inspect_show');
  assert.equal(rig.pixels, 120);
  const optics = await call('inspect_optics', { fixture: 1, time: 1 });
  assert.equal(optics.audio, 'neutral');
  assert.deepEqual(optics.menus, []);
  assert.deepEqual(optics.after.wheels, []);
  assert.match(optics.after.note, /no verified/i);
  assert.doesNotMatch(JSON.stringify(optics), /confidential/);
  await call('propose_edit', { revision, name: 'No wheel', lines: ['cue 1 fixture 1 indexedgobo 2 only'] }, /slot/i);
  await call('propose_edit', { revision, name: 'Protected', lines: ['cue 1 layer 1 level 5%'] }, /protected/i);
  const redacted = await call('propose_edit', { revision, name: 'Public', lines: [
    'cue 1 note replace', 'fixtures 1 name New', 'fixtures 1 circuit New',
  ] });
  const details = await call('review_changes', { id: redacted.id });
  assert.doesNotMatch(JSON.stringify(details), /confidential/);
  assert.ok(details.changes.filter(c => c.before === '[hidden]').length >= 3);

  const parent = await call('propose_edit', { revision, name: 'Add', lines: ['add 1 spot wings'] });
  const added = await call('inspect_optics', { id: parent.id, time: 1, fixture: 2, fixtureSide: 'after' });
  assert.equal(added.before, null);
  assert.equal(added.after.fixture, 2);
  const child = await call('propose_edit', { revision, name: 'Rename', parent: parent.id, lines: ['show name Different'] });
  const compared = await call('compare_output', { id: child.id, against: parent.id, times: [.5], fixture: 2 });
  assert.deepEqual(compared.fixture, { before: 2, after: 2 });
  assert.equal(compared.samples[0].differences, 0);

  const d = await call('propose_edit', { revision, name: 'Home', lines: ['master 42%'] });
  const test = await call('compare_output', { id: d.id, times: [1], fixture: 1 });
  assert.equal(test.audio, 'neutral');
  assert.equal(test.fixture.before, 1);
  assert.equal(readFileSync(file, 'utf8'), text);
  writeFileSync(file, text + '\n');
  await call('export_review', { ids: [d.id] }, /Source file changed/);
  await call('propose_edit', { revision, name: 'Later', lines: ['master 3%'] }, /Source file changed/);
  assert.deepEqual(readdirSync(dir), ['home.show.json']);
});
