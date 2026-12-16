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
    'inspect_production', 'inspect_show', 'propose_edit', 'review_changes',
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
  await call('propose_edit', { revision, name: 'Protected', lines: ['cue 1 layer 1 level 5%'] }, /protected/i);
  const redacted = await call('propose_edit', { revision, name: 'Public', lines: [
    'cue 1 note replace', 'fixtures 1 name New', 'fixtures 1 circuit New',
  ] });
  const details = await call('review_changes', { id: redacted.id });
  assert.doesNotMatch(JSON.stringify(details), /confidential/);
  assert.ok(details.changes.filter(c => c.before === '[hidden]').length >= 3);

  const parent = await call('propose_edit', { revision, name: 'Add', lines: ['add 1 spot wings'] });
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
