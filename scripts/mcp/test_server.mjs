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
    'capture_artist', 'command_guide', 'compare_output', 'discard_draft', 'explain_output', 'export_review', 'inspect_cue', 'inspect_fixtures',
    'inspect_modes', 'inspect_optics', 'inspect_production', 'inspect_show', 'propose_artist', 'propose_edit', 'propose_optics', 'propose_substitution', 'rehearse_output', 'review_changes',
  ]);
  const directory = await client.readResource({ uri: 'ambilight://studio/capabilities' });
  const caps = JSON.parse(directory.contents[0].text);
  assert.deepEqual([...caps.tools].sort(), tools.map(t=>t.name).sort());
  assert.equal(caps.review, 'export_review');
  assert.equal(caps.render, false);
  const topics = (await call('command_guide')).topics;
  for (const { topics: group } of caps.workflows)
    for (const topic of group) assert.ok(topics.includes(topic), topic);
  assert.match((await call('command_guide', {topic:'comparison'})).reference,/operatorBrief/);
  const guide = await client.readResource({ uri: 'ambilight://studio/commands' });
  assert.match(guide.contents[0].text, /rescore STYLE/);
  assert.match((await call('command_guide', { topic: 'motion' })).reference, /phrase key/);
  const prompt = await client.getPrompt({ name: 'rehearse_alternatives', arguments: { brief: 'thawing ice' } });
  assert.match(prompt.messages[0].content.text, /thawing ice/);
  const reuse = await client.getPrompt({ name:'reuse_artist', arguments:{ brief:'Keep the lighting and use only the matrix' } });
  const reuseGuide = reuse.messages[0].content.text;
  assert.match(reuseGuide,/propose_artist = reuse/);
  assert.match(reuseGuide,/lighting=false/);
  assert.match(reuseGuide,/replacePixels=false/);
  assert.ok(reuseGuide.endsWith('Keep the lighting and use only the matrix'));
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

test('artist capture requires approval, isolates the chosen comparison and returns anonymous corrections', async t => {
  const { call } = await connect(t);
  const { revision, artist } = await call('inspect_show');
  assert.deepEqual(artist, { shared: false, examples: 0 });
  const first = await call('propose_edit', { revision, name: 'Private working version',
    lines: ['cue 7 arc palette orchid', 'cue 7 layer 1 rename Personal notes'] });
  const edit = await call('propose_edit', { revision, parent: first.id, name: 'Second rehearsal',
    lines: ['cue 7 arc level 85%', 'cue 8 arc lock'] });
  const request = { revision, id: edit.id, approved: true, cues: [7, 8] };
  const stale = '0'.repeat(64);
  for (const [bad, error] of [
    [{ approved: false }, /invalid|approv/i], [{ approved: undefined }, /invalid|approv/i],
    [{ revision: stale }, /revision/i], [{ cues: [7, 7] }, /distinct|once|duplicate/i],
    [{ cues: [0] }, /invalid|cue/i], [{ cues: [33] }, /cue/i],
    [{ cues: Array.from({ length: 49 }, (_, i) => i + 1) }, /invalid|cue/i],
    [{ filename: 'raw' }, /invalid|unrecognized/i],
  ]) await call('capture_artist', { ...request, ...bad }, error);
  const measured = await call('capture_artist', request);
  assert.deepEqual(measured.sources, [7]);
  assert.equal(measured.skipped[0].cue, 8);
  assert.match(measured.skipped[0].reason, /locked/);
  const { profile } = measured;
  assert.deepEqual(Object.keys(profile).sort(), ['format', 'samples']);
  assert.equal(profile.format, 'open-ambilight/artist/1');
  assert.equal(profile.samples.length, 1);
  const [sample] = profile.samples;
  assert.deepEqual(Object.keys(sample).sort(), [
    'air', 'attacks', 'bass', 'contrast', 'edits', 'energy', 'live', 'rise', 'role', 'target', 'tone',
  ]);
  assert.equal(sample.role, 'impact');
  assert.deepEqual(sample.edits, { level: -13, palette: 'orchid' });
  assert.doesNotMatch(JSON.stringify(profile), /Personal notes|Private|Nightfall|fixture|artistName|reason/);
  const isolated = await call('capture_artist', { ...request, against: first.id });
  assert.deepEqual(isolated.profile.samples[0].edits, { level: -13 });
  const empty = await call('capture_artist', { ...request, cues: [8] });
  assert.equal(empty.profile, null);
  assert.deepEqual(empty.sources, []);
  // A capture does not implicitly share an artist, allocate a proposal or write a file.
  assert.deepEqual((await call('inspect_show')).artist, artist);
  assert.equal((await call('inspect_show')).drafts.length, 2);

  const ask = { revision, name: 'Apply to reprises', cues: [12, 23], profile };
  for (const bad of [
    { profile: undefined }, { useShared: true }, { profile: undefined, useShared: true },
    { profile: { ...profile, artistName: 'No names' } }, { profile: { ...profile, samples: [] } },
    { profile: { ...profile, samples: [sample, sample] } },
    ...[{ level: 21 }, { level: 0 }, { palette: 'cue 1 arc unlock' }, { effect: 'laser' }, { peak: 1 }]
      .map(edits => ({ profile: { ...profile, samples: [{ ...sample, edits }] } })),
  ]) await call('propose_artist', { ...ask, ...bad }, /profile|artist|invalid|shared|adjustment|example|unsupported|choose|provide|supply/i);
  await call('propose_artist', { ...ask, revision: stale }, /revision/i);
  const locked = await call('propose_edit', { revision, name: 'Preserve entrance', lines: ['cue 12 arc lock'] });
  const result = await call('propose_artist', { ...ask, parent: locked.id });
  assert.equal(result.skipped[0].cue, 12);
  assert.match(result.skipped[0].reason, /locked/);
  assert.deepEqual(result.changes.map(c => c.field).sort(), ['level', 'palette']);
  for (const change of result.changes) {
    assert.equal(change.cue, 23);
    assert.deepEqual(change.examples, [1]);
    assert.ok(change.strength > 0 && change.strength < 100);
  }
  assert.deepEqual(result.unsupported, []);
  const id = result.proposal.id;
  const before = await call('inspect_cue', { cue: 23 });
  const after = await call('inspect_cue', { cue: 23, id });
  assert.equal(after.arc.palette, 'orchid');
  assert.ok(after.arc.level < before.arc.level);
  assert.deepEqual(after.simulatedEffects, before.simulatedEffects);
  assert.deepEqual((await call('inspect_cue', { cue: 12, id })).arc,
    (await call('inspect_cue', { cue: 12, id: locked.id })).arc);
  const repeated = await call('propose_artist', { ...ask, name: 'No stacking', parent: id });
  assert.equal(repeated.proposal, null);
  assert.deepEqual(repeated.changes, []);
  assert.match(repeated.skipped.find(c => c.cue === 23).reason, /personalized|artist/i);
  assert.equal((await call('capture_artist', { ...request, id, cues: [23] })).profile, null);
  const pixels = { ...profile, samples: [{ ...sample, surface: 'strip', edits: { pattern: 'silk', optic: 'fan' } }] };
  const other = await call('propose_artist', { ...ask, name: 'Review other channels', profile: pixels });
  assert.equal(other.proposal, null);
  assert.deepEqual(other.unsupported.sort(), ['optic', 'pattern']);
  assert.deepEqual((await call('inspect_cue', { cue: 23 })).arc, before.arc);
  assert.equal((await call('inspect_show')).drafts.length, 4);
});

test('Nightfall artist opt-in carries nine fields to a compatible rig, verifies bytes and reopens without drift', async t => {
  const path = temp(t);
  const { call, client } = await connect(t, '--out', path);
  const { revision, artistTools } = await call('inspect_show');
  assert.deepEqual(artistTools.surfaces.slice().sort(), ['matrix','strip']);
  assert.deepEqual(artistTools.personalized, []);
  assert.equal(artistTools.optics.fan, 168);
  const guide = await call('command_guide', { topic: 'design' });
  assert.match(guide.reference, /cue 7 design matrix pattern orbit backing jade pixels 61 optic fan/);
  const create = (name, lines, parent) => call('propose_edit', { revision, name, lines, parent });
  const cue = (cue, id) => call('inspect_cue', { cue, id });
  const parent = await create('Private first pass', ['cue 7 arc echo orchid level 85 motion 80 width 70']);
  const human = await create('Correction', ['cue 7 design matrix pattern orbit backing jade pixels 61 optic fan'], parent.id);
  const scope = { optics: true, surface: 'matrix' };
  const request = { revision, id: human.id, approved: true, cues: [7] };
  const arc = { level: -13, palette: 'orchid', width: -20, motion: -20, shape: 'echo' };
  const design = { pattern: 'orbit', backing: 'jade', pixelLevel: -14, optic: 'fan' };
  const ordinary = await call('capture_artist', request);
  assert.deepEqual(ordinary.profile.samples[0].edits, arc);
  assert.equal(ordinary.profile.samples[0].surface, undefined);
  const isolated = await call('capture_artist', { ...request, ...scope, against: parent.id });
  assert.deepEqual(isolated.profile.samples[0].edits, design);
  const { profile } = await call('capture_artist', { ...request, ...scope });
  assert.equal(profile.samples.length, 1);
  assert.equal(profile.samples[0].surface, 'matrix');
  assert.deepEqual(profile.samples[0].edits, { ...arc, ...design });
  assert.doesNotMatch(JSON.stringify(profile), /Nightfall|rivale|Private|@index|fixture|tracking/i);
  await call('capture_artist', { ...request, ...scope, approved: false }, /invalid|approved/i);

  const ask = { revision, profile, cues: [23], name: 'Only lighting' };
  await call('propose_artist', { ...ask, surface: 'strip-ambient' }, /invalid|surface/i);
  await call('capture_artist', { ...request, lighting: false }, /choose|surface/i);
  await call('propose_artist', { ...ask, lighting: false }, /choose|surface/i);
  await call('propose_artist', { ...ask, replacePixels: true }, /surface/i);
  const wrong = await call('propose_artist', { ...ask, lighting: false, surface: 'strip', replacePixels: true });
  assert.equal(wrong.proposal, null);
  assert.deepEqual(wrong.changes, []);
  assert.deepEqual(wrong.unsupported.sort(), Object.keys(profile.samples[0].edits).sort());
  const original = await cue(23);
  const defaults = await call('propose_artist', ask);
  assert.deepEqual(defaults.unsupported.sort(), Object.keys(design).sort());
  assert.deepEqual(defaults.changes.map(c => c.field).sort(), Object.keys(arc).sort());
  const lights = await cue(23, defaults.proposal.id);
  assert.deepEqual(lights.pixelTracks, original.pixelTracks);
  assert.deepEqual(lights.tracking, original.tracking);

  const locked = await create('Preserve finale', ['cue 28 arc lock']);
  const both = await call('propose_artist', {
    ...ask, ...scope, parent: locked.id, cues: [12, 23, 28], name: 'Concert treatment',
  });
  assert.deepEqual(both.unsupported, []);
  assert.deepEqual(both.changes.filter(c => c.cue === 23).map(c => c.field).sort(), Object.keys(profile.samples[0].edits).sort());
  assert.equal(both.changes.some(c => c.cue === 28), false);
  assert.match(both.skipped.find(c => c.cue === 28).reason, /lock/i);
  assert.deepEqual(both.optics.map(r => [r.cue, r.intent, r.applied, r.kept, r.unavailable, r.restore]),
    [[12, 'fan', 144, 24, 232, 13], [23, 'fan', 168, 0, 232, 24]]);
  assert.equal(both.surface, 'matrix');
  assert.equal(both.omittedOptics, 0);
  const combined = both.proposal.id;
  assert.deepEqual((await call('inspect_show', { id: combined })).artistTools.personalized, [12, 23]);
  // The restoration after cue 23 adds inherited tracking history to later
  // cues. Check the locked cue's direct edits and all simulated DMX bytes.
  const { tracking: priorTracking, ...prior } = await cue(28, locked.id);
  const { tracking: finalTracking, ...finale } = await cue(28, combined);
  assert.deepEqual(finale, prior);
  assert.equal(finalTracking.editsHere, priorTracking.editsHere);
  assert.equal(finalTracking.operator, priorTracking.operator);
  const finalFrame = await call('compare_output', { id: combined, against: locked.id, times: [152], playback: 'score' });
  assert.equal(finalFrame.samples[0].changed, 0);
  const changed = await cue(23, combined);
  assert.deepEqual(changed.arc, lights.arc);
  assert.deepEqual(changed.pixelTracks.filter(p => p.target !== 'matrix'), original.pixelTracks);
  assert.deepEqual(changed.pixelTracks.find(p => p.target === 'matrix'),
    { target: 'matrix', pattern: 'orbit', palette: 'jade', level: 61, speed: 75, detail: 4, response: 50 });
  assert.deepEqual(changed.simulatedEffects, original.simulatedEffects);
  assert.equal(changed.tracking.editsHere, 168);
  assert.equal(changed.program.fields.pixels, 'assistant');
  assert.deepEqual(await cue(23), original);
  const reserved = await call('inspect_optics', { fixture: 1, id: combined, time: 61 });
  assert.deepEqual(reserved.after.wheels, reserved.before.wheels);
  // Recompute after the arc correction. The narrower fan has a
  // different indexed position from the same intent on the untouched arc.
  const corrected = await call('inspect_optics', { fixture: 1, id: combined, time: 121 });
  const adjusted = corrected.after.wheels.find(w => w.key === 'prism2');
  assert.equal(adjusted.readback, 'rivale-65:1@index27');
  assert.deepEqual(adjusted.bytes.map(x => x.value), [192,34,143]);

  // Isolate design fields. The unmodified width on this rig indexes prism 2
  // at 23%. Read back the physical selector and both motion bytes in software.
  const only = await call('propose_artist', { ...ask, ...scope, lighting: false, name: 'Glass and pixels' });
  assert.deepEqual(only.changes.map(c => c.field).sort(), Object.keys(design).sort());
  const id = only.proposal.id;
  assert.deepEqual((await cue(23, id)).arc, original.arc);
  assert.match(only.proposal.lines.join('\n'), /design artist/);
  const prism = async time => (await call('inspect_optics', { id, fixture: 1, time })).after.wheels.find(w => w.key === 'prism2');
  const on = await prism(121);
  assert.equal(on.status, 'matched');
  assert.equal(on.readback, 'rivale-65:1@index23');
  assert.deepEqual(on.bytes.map(x => [x.universe, x.channel, x.value]), [[1,42,192],[1,43,29],[1,44,112]]);
  const off = await prism(129);
  assert.equal(off.origin.kind, 'restore');
  assert.equal(off.readback, 'rivale-65:0');
  const sample = { fixture: 193, times: [119, 121, 129], playback: 'score' };
  const { samples } = await call('compare_output', { id, ...sample });
  assert.deepEqual(samples.map(x => x.changed > 0), [false, true, false]);
  const channel = await call('explain_output', { id, fixture: 193, time: 121, attr: 'color', cell: 1 });
  const rgb = channel.channels.map(x => [x.universe, x.channel, x.value]);
  assert.deepEqual(rgb, [[36,1,6],[36,2,47],[36,3,28]]);
  assert.deepEqual(samples[1].channels.filter(x => x.after.cell === 1).map(x => [x.universe,x.channel,x.after.value]), rgb);

  const file = await call('export_review', { ids: [combined, id] });
  const packet = join(path, file.file);
  assert.doesNotMatch(readFileSync(packet, 'utf8'), /open-ambilight\/artist|Private first pass/);
  await client.close();
  const reload = await connect(t, '--versions', packet);
  const info = await reload.call('inspect_show');
  const [concert, accents] = info.drafts;
  assert.deepEqual(await reload.call('inspect_cue', { id: concert.id, cue: 23 }), changed);
  assert.deepEqual((await reload.call('compare_output', { id: accents.id, ...sample })).samples, samples);
  for (const version of info.drafts) {
    const again = await reload.call('propose_artist', {
      ...ask, ...scope, revision: info.revision, name: 'No drift', parent: version.id, lighting: false, replacePixels: true,
    });
    assert.equal(again.proposal, null);
    assert.deepEqual(again.changes, []);
    const learned = await reload.call('capture_artist', {
      ...request, ...scope, revision: info.revision, id: version.id, cues: [23],
    });
    assert.equal(learned.profile, null);
  }
  assert.equal((await reload.call('inspect_show')).drafts.length, 2);
});

test('a whole Nightfall pass packs adjacent designs and restores each wheel on its own boundary', async t => {
  const { call } = await connect(t);
  const { revision } = await call('inspect_show');
  const scope = { revision, surface: 'matrix', optics: true, lighting: false };
  const passage = 'cue 7-8 design matrix pattern orbit backing jade pixels 61 optic fan' +
    ' | matrix pattern ripple backing ember pixels 58 optic halo';
  const human = await call('propose_edit', { revision, name: 'Two cues', lines: [passage] });
  const { profile } = await call('capture_artist', { ...scope, id: human.id, cues: [7, 8], approved: true });
  assert.deepEqual(profile.samples.map(s => s.edits.optic), ['fan', 'halo']);
  const pass = await call('propose_artist', { ...scope, name: 'Whole song', profile });
  const { id, lines } = pass.proposal;
  const cues = [7, 8, 9, 10, 12, 13, 14, 15, 23, 24, 25, 26, 28, 29];
  assert.deepEqual((await call('inspect_show', { id })).artistTools.personalized, cues);
  assert.deepEqual(pass.optics.map(r => r.cue), cues);
  assert.equal(pass.changes.length, cues.length * 4);
  assert.equal(pass.omittedChanges + pass.omittedOptics, 0);
  assert.ok(lines.length < cues.length && lines.every(line => line.length <= 240));
  const wheels = async time => (await call('inspect_optics', { id, fixture: 1, time })).after.wheels
    .filter(w => w.key.startsWith('prism')).map(w => [w.key, w.origin.cue, w.origin.kind, w.readback]);
  assert.deepEqual((await wheels(121))[1], ['prism2', 23, 'move', 'rivale-65:1@index23']);
  assert.deepEqual(await wheels(129), [
    ['prism1', 24, 'move', 'rivale-65:1@forward35'], ['prism2', 24, 'restore', 'rivale-65:0'],
  ]);
  assert.deepEqual((await wheels(148))[0], ['prism1', 27, 'restore', 'rivale-65:0']);
  assert.equal((await call('capture_artist', { ...scope, id, cues, approved: true })).profile, null);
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
  const seek = { id: physical.id, fixture: 1, time: 31, attr: 'indexedGobo' };
  const trace = await call('explain_output', seek);
  assert.equal(trace.view, physical.id);
  assert.equal(trace.revision, revision);
  assert.equal(trace.cue, 7);
  assert.equal(trace.audio, 'measured');
  assert.equal(trace.history.start, 31);
  assert.equal(trace.history.frames, 1);
  assert.deepEqual(trace.channels.map(x => [x.universe, x.channel, x.value]), addresses);
  assert.ok(trace.source.rows.length);
  assert.equal((await call('explain_output', { ...seek, slot: 33 })).channels.find(x => x.slot === 33).value, 168);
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
  await call('propose_edit', { revision, name:'Factory reset', lines:['fixtures 2 swap rivale-42'] }, /propose_substitution/);
  const swap = await call('propose_edit', { revision, name: 'Change mode', lines: ['fixtures 2 substitute rivale-42'] });
  assert.equal(swap.confirmation,true);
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

test('point explanations preserve competing recorded claims, split addresses and operator privacy', async t => {
  const jiti = createJiti(import.meta.url);
  const { createShow, fixture, makeLayer } = jiti('../../src/studio/presets.ts');
  const { makeExecutor } = jiti('../../src/studio/executorDesign.ts');
  const { serializeTourShow } = jiti('../../src/studio/tourShow.ts');
  const show = createShow('blank');
  show.fixtures = [fixture('strip', 'center', .5, .5, .5, {
    id: 'rail', name: 'confidential.wav', ledCount: 120, dmxUniverse: 72, dmxChannel: 508, circuit: 'confidential circuit',
  })];
  show.duration = 10;
  show.master = show.levels.center = 1;
  show.cues = [{ time: 0, id: 'cue', name: 'confidential.mp3', notes: 'confidential note', fade: 0, focus: {},
    layers: [makeLayer({ effect: 'solid', target: 'all', level: 1, signal: 'off',
      colors: ['#ff0000', '#ff0000', '#ff0000'] })] }];
  const move = value => ({ value, owner: 'operator', kind: 'move' });
  const playback = (slot, trackingPriority, color, level) => {
    const x = { ...makeExecutor(slot, show.cues), trackingPriority, attack: 0, release: 0 };
    x.steps[0].tracking = { rail: { 'cell:2:color': move(color), 'cell:2:level': move(level) } };
    return x;
  };
  const top = playback(5, 80, '#0000ff', .6), lower = playback(3, 40, '#00ff00', .25);
  show.executors = [top, lower];
  show.take = [
    { at: 1, executor: top.id, action: 'go' },
    { at: 2, executor: lower.id, action: 'go' },
    { at: 3, executor: top.id, action: 'off' },
    { at: 4, executor: lower.id, action: 'off' },
  ];
  const path = join(temp(t), 'split.show.json');
  const text = serializeTourShow(show);
  writeFileSync(path, text);
  const { call, client } = await connect(t, '--show', path);
  const tool = (await client.listTools()).tools.find(x => x.name === 'explain_output');
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.openWorldHint, false);
  const choices = tool.inputSchema.properties.attr.enum;
  for (const attr of ['blade3b', 'moduleturn', 'zoom', 'prism2', 'iris', 'frost', 'focusDistance'])
    assert.ok(choices.includes(attr));

  const point = { fixture: 1, cell: 2, time: 2.5, attr: 'color' };
  const inspect = overrides => call('explain_output', { ...point, ...overrides });
  const { revision } = await call('inspect_show');
  const trace = await inspect({});
  assert.equal(trace.view, 'source');
  assert.equal(trace.revision, revision);
  assert.equal(trace.take, true);
  assert.equal(trace.audio, 'clock');
  assert.deepEqual(trace.latest, { at: 2, slot: 3, action: 'go' });
  assert.equal(trace.cell, 2);
  assert.equal(trace.time, 2.5);
  assert.deepEqual(trace.rgb, [0, 0, 153]);
  assert.deepEqual(trace.channels.map(x => [x.slot, x.universe, x.channel, x.value]),
    [[4, 73, 1, 0], [5, 73, 2, 0], [6, 73, 3, 153]]);
  const extra = (await inspect({ slot: 1 })).channels.find(x => x.slot === 1);
  assert.deepEqual([extra.related, extra.universe, extra.channel, extra.value], [false, 72, 508, 255]);
  assert.deepEqual([...new Set(trace.claims.map(c => c.slot))].sort(), [3, 5]);
  assert.ok(trace.claims.every(c => c.reason && c.step === 1));
  assert.equal(trace.totalClaims, 2);
  assert.deepEqual(trace.contributingSlots, [5]);
  assert.equal(trace.claimSummary, 'Executor 5 wins this tracked attribute.');
  const page1 = await inspect({ count: 1 });
  assert.equal(page1.nextStart, 2);
  const page2 = await inspect({ start: page1.nextStart, count: 1 });
  assert.equal(page2.nextStart, null);
  assert.deepEqual([...page1.claims, ...page2.claims], trace.claims);
  for (const part of [page1, page2]) {
    assert.deepEqual(part.rgb, trace.rgb);
    assert.deepEqual(part.channels, trace.channels);
    assert.deepEqual(part.contributingSlots, [5]);
  }
  await call('explain_output', { ...point, start: 3 }, /number/i);
  assert.doesNotMatch(JSON.stringify(trace), /confidential/);
  const next = await inspect({ cell: 3 });
  assert.deepEqual(next.rgb, [255, 0, 0]);
  assert.equal(next.claimSummary, 'No recorded executor contributes a tracked claim here.');
  assert.deepEqual((await inspect({ time: 3.5 })).rgb, [0, 64, 0]);
  assert.deepEqual((await inspect({ time: 4.5 })).rgb, [255, 0, 0]);
  assert.deepEqual((await inspect({ time: .5 })).rgb, [255, 0, 0]);
  const blend = await call('propose_edit', { revision, name: 'Blend', lines: ['executor 5 level 60%'] });
  const shared = await inspect({ id: blend.id, count: 1 });
  assert.deepEqual(shared.contributingSlots, [3, 5]);
  assert.equal(shared.claimSummary, 'Executors 3, 5 contribute to this tracked attribute.');
  assert.deepEqual(shared.rgb, [0, 78, 117]);
  const solo = await inspect({ id: blend.id, time: 1.5 });
  assert.equal(solo.claimSummary, 'Executor 5 blends into this tracked attribute.');
  const mute = await call('propose_edit', { revision, name: 'Unmask', lines: ['executor 5 level 0%'] });
  const seekTimes = { id: mute.id, times: [.5, 1.5, 2.5, 3.5] };
  const capture = await call('compare_output', seekTimes);
  assert.equal(capture.playback, 'take');
  assert.deepEqual(capture.samples.map(x => x.changed > 0), [false, true, true, false]);
  assert.ok((await call('compare_output', { ...seekTimes, playback: 'score' })).samples.every(x => x.changed === 0));
  const range = { id: mute.id, scope: 'show' };
  const report = await call('rehearse_output', range);
  assert.equal(report.history.frames, 400);
  assert.equal(report.changedCues, 1);
  assert.equal(report.changedFrames, 80);
  assert.equal(report.revision, revision);
  assert.equal(report.right, mute.id);
  assert.equal(report.left, 'source');
  assert.equal(report.rows.length, 1);
  const { time, replayFrom, universe, channel, from, to, before, after } = report.rows[0].peak;
  assert.equal(before.cell, 2);
  assert.equal(after.cell, 2);
  for (const [side, value, view] of [[before, from, { peer: mute.id }], [after, to, { id: mute.id, peer: 'source' }]]) {
    const probe = { ...view, ...side, time, replayFrom, expected: { universe, channel, value } };
    const check = await call('explain_output', probe);
    assert.equal(check.verified, true);
    assert.equal(check.observed, value);
    const conflict = await call('explain_output', { ...probe, expected: { universe, channel, value: value ^ 1 } });
    assert.equal(conflict.verified, false);
  }
  await call('rehearse_output', { ...range, against: mute.id }, /different/i);
  await call('rehearse_output', { ...range, music: {} }, /invalid/i);
  await call('explain_output', { ...point, replayFrom: .001 }, /grid|sample|frame/i);
  const exposed = await inspect({ id: mute.id });
  assert.equal(exposed.claimSummary, 'Executor 3 wins this tracked attribute.');
  assert.deepEqual(exposed.rgb, [0, 64, 0]);
  const dimmer = await call('propose_edit', { revision, name: 'Half', lines: ['master 50%'] });
  const dimmed = await inspect({ id: dimmer.id, attr: 'level' });
  assert.deepEqual(dimmed.rgb, [0, 0, 77]);
  assert.equal(dimmed.view, dimmer.id);
  assert.deepEqual(await inspect({}), trace);
  for (const bad of [
    { cell: 0 }, { attr: 'cell:2:color' }, { attr: 'unknown' }, { time: -1 }, { time: '2' },
    { fixture: .5 }, { slot: 0 }, { count: 26 }, { start: 0 }, { arm: true }, { music: {} }, { path }, { programmer: {} },
  ]) await call('explain_output', { ...point, ...bad }, /invalid/i);
  for (const bad of [{ cell: 121 }, { fixture: 2 }, { slot: 361 }, { time: 10 }])
    await call('explain_output', { ...point, ...bad }, /cell|emitter|fixture|slot|channel|time|show|position|seconds/i);
  await call('discard_draft', { id: dimmer.id });
  await call('explain_output', { ...point, id: dimmer.id }, /discarded/i);
  assert.equal(readFileSync(path, 'utf8'), text);

  // All 64 slots compete on a single level. The final winner is deliberately
  // outside page one, and the latest GO has the lowest priority.
  const bank = Array.from({ length: 64 }, (_, i) => playback(i + 1, i + 1, '#0000ff', (i + 1) / 64));
  show.executors = bank;
  show.take = bank.toReversed().map((x, i) => ({ at: i / 64, executor: x.id, action: 'go' }));
  const other = join(temp(t), 'full-bank.show.json');
  writeFileSync(other, serializeTourShow(show));
  const full = await connect(t, '--show', other);
  const all = [];
  for (let start = 1; start; ) {
    const part = await full.call('explain_output', { ...point, attr: 'level', start });
    assert.equal(part.start, start);
    assert.equal(part.totalClaims, 64);
    assert.equal(part.claims.length, Math.min(25, 65 - start));
    assert.deepEqual(part.rgb, [0, 0, 255]);
    assert.deepEqual(part.contributingSlots, [64]);
    assert.equal(part.claimSummary, 'Executor 64 wins this tracked attribute.');
    assert.ok(Buffer.byteLength(JSON.stringify(part)) <= 128 * 1024);
    all.push(...part.claims);
    assert.ok(part.nextStart == null || part.nextStart > start);
    start = part.nextStart;
  }
  assert.deepEqual(all.map(c => c.slot), Array.from({ length: 64 }, (_, i) => i + 1));
  assert.ok(all.slice(0, -1).every(c => c.status === 'overridden'));
  assert.equal(all.at(-1).status, 'winner');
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
  // Like inspect_show, a point query reads the original session snapshot.
  const snapshot = await call('explain_output', { fixture: 1, cell: 1, time: .75, attr: 'color' });
  assert.equal(snapshot.revision, revision);
  assert.doesNotMatch(JSON.stringify(snapshot), /confidential/);
  await call('export_review', { ids: [d.id] }, /Source file changed/);
  await call('propose_edit', { revision, name: 'Later', lines: ['master 3%'] }, /Source file changed/);
  assert.deepEqual(readdirSync(dir), ['home.show.json']);
});

test('mode comparison only offers a muted draft after testing the entire selection and a playback frame', async t => {
  const out = temp(t);
  const { call } = await connect(t,'--out',out);
  const { revision } = await call('inspect_show');
  const guide = await call('command_guide',{topic:'modes'});
  const args = JSON.parse(guide.reference.split('```json')[1].split('```')[0]);
  const list = await call('inspect_modes',{selection:'1,2-4'});
  assert.equal(list.selection,'1-4');
  assert.equal(list.options[0].key,args.key);
  assert.ok(list.options[0].sameProduct);
  await call('inspect_modes',{selection:'1-3; master 0%'},/invalid/i);
  await call('inspect_modes',{...args,key:'made-up'},/factory/);
  await call('inspect_modes',{...args,selection:'400-401'},/ascending/);
  await call('propose_substitution',{...args,name:'Mismatch',revision:'0'.repeat(64)},/revision/);
  const orig = await call('propose_edit',{revision,name:'Protected direction',
    lines:['cue 7 fixture 1-4 indexedgobo 2@reverse25 only','cue 8 arc lock']});
  const parent = orig.id;
  const request = {...args,revision,name:'Standard mode',parent};
  const search = limits => call('inspect_modes',{selection:request.selection,id:parent,...limits});
  const compact = await search({keepFine:false});
  assert.equal(compact.decision,'substitute');
  assert.equal(compact.recommended,'rivale-42');
  assert.equal(compact.options.find(o=>o.key==='rivale-42').slots,168);
  const precise = await search({keepFine:true});
  assert.equal(precise.decision,'keep');
  assert.equal(precise.recommended,'rivale-65');
  const impossible = await search({maxSlots:100});
  assert.equal(impossible.decision,'decline');
  assert.equal(impossible.recommended,null);
  assert.deepEqual(impossible.eligible,[]);
  const strict = await call('propose_substitution',{...request,keepFine:true,maxSlots:167});
  assert.equal(strict.review.status,'blocked');
  assert.match(strict.review.reason,/168 slots.*167.*Fine control/);
  assert.ok(!strict.draft && !strict.sample);
  const bad = await call('propose_substitution',{...request,key:'jdc1-easy-11'});
  assert.equal(bad.review.status,'blocked');
  assert.ok(!bad.sample && !bad.draft);
  assert.equal((await call('inspect_show')).drafts.length,1);
  const {review,sample,draft} = await call('propose_substitution',{...request,maxSlots:168});
  assert.equal(review.status,'ready');
  assert.deepEqual([review.selected,review.changed,review.beforeChannels,review.afterChannels],[4,4,260,168]);
  assert.ok(review.groups[0].fineLost.includes('prism1'));
  assert.deepEqual([sample.cue,sample.history.frames,sample.active],[7,33,4]);
  assert.ok(sample.reduced>0);
  const wheel = sample.rows.find(r=>r.control==='indexedGobo');
  assert.equal(wheel.before.detent.token,'rivale-65:2@reverse25');
  assert.equal(wheel.after.detent.token,'rivale-42:2@reverse25');
  assert.equal(wheel.before.detent.identity,wheel.after.detent.identity);
  assert.equal(draft.confirmation,true);
  assert.deepEqual(draft.lines,[...orig.lines,'fixtures 1-4 substitute rivale-42 slots 168']);
  const next = await call('inspect_modes',{...args,id:parent,start:sample.nextStart,count:5});
  assert.equal(next.sample.start,sample.nextStart);
  assert.ok(!next.draft);
  const rows = async id => (await call('inspect_fixtures',{id,count:5})).fixtures;
  const a = await rows(parent), b = await rows(draft.id);
  for (let i=0;i<4;i++) {
    assert.equal(a[i].id,b[i].id);
    assert.equal(a[i].patch.channel,b[i].patch.channel);
    assert.ok(a[i].enabled && !b[i].enabled);
  }
  assert.deepEqual(a[4],b[4]);
  assert.equal((await call('inspect_cue',{id:draft.id,cue:8})).arc.locked,true);
  const packet=await call('export_review',{ids:[draft.id]});
  const reopened=await connect(t,'--versions',join(out,packet.file));
  const [stored]=(await reopened.call('inspect_show')).drafts;
  assert.deepEqual((await reopened.call('inspect_fixtures',{id:stored.id,count:5})).fixtures,b);
  assert.equal((await call('inspect_show')).revision,revision);
});
