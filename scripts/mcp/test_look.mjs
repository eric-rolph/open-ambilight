// Opt-in rehearsal in a new Chrome instance with no hardware or live media.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openSession } from './session.mjs';
import { renderReview } from './render.mjs';

const entry = fileURLToPath(new URL('./server.mjs', import.meta.url));
const tool = 'propose_look';
const colorTool = 'propose_color';
const defaultGoal = { cue: 7, delta: -5 };

async function connect(t, ...flags) {
  const client = new Client({ name: 'look-rehearsal', version: '1' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, ...flags], cwd: tmpdir() }));
  const { tools } = await client.listTools();
  async function call(name, args = {}, failure) {
    const result = await client.callTool({ name, arguments: args });
    const [meta, ...images] = result.content;
    if (name !== 'render_comparison' || failure) assert.equal(images.length, 0);
    if (failure) {
      assert.equal(result.isError, true, name);
      assert.match(meta.text, failure);
      assert.doesNotMatch(meta.text, /page\.evaluate|<anonymous>|\n\s+at /);
      return;
    }
    assert.ok(!result.isError, meta.text);
    assert.deepEqual(result.structuredContent, JSON.parse(meta.text));
    return result.structuredContent;
  }
  return { tools, call };
}

function stripFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ambilight-look-'));
  const file = join(dir, 'strip.show.json');
  t.after(() => { unlinkSync(file); rmdirSync(dir); });
  const jiti = createJiti(import.meta.url);
  const { createShow } = jiti('../../src/studio/presets.ts');
  const { serializeTourShow } = jiti('../../src/studio/tourShow.ts');
  const { neutralArc } = jiti('../../src/studio/arcLook.ts');
  const show = createShow('strip120');
  show.cues[0].arc = { ...neutralArc(), locked: true };
  show.cues[1].program = { pinned: ['arc.level'] };
  show.cues[2].arc = { ...neutralArc(), palette: 'ember' };
  show.cues[2].program = { origin: 'operator' };
  show.cues[4].fade = 12;
  const text = serializeTourShow(show);
  writeFileSync(file, text);
  return { file, text, dir };
}

test('look rehearsal requires an explicit opt-in and a bounded set of validated goals', async t => {
  const basic = await connect(t);
  const { tools, call } = await connect(t, '--render');
  for (const name of [tool, colorTool]) {
    assert.ok(!basic.tools.some(x => x.name === name));
    const { annotations } = tools.find(x => x.name === name);
    assert.equal(annotations.readOnlyHint, false);
    assert.equal(annotations.destructiveHint, false);
  }
  assert.ok(!tools.some(x => x.name === 'export_review'));
  const { revision } = await call('inspect_show');
  const args = { revision, goals: [defaultGoal], name: 'Test' };
  for (const extra of [
    { goals: [] }, { goals: [{ cue: 0, delta: -1 }] }, { goals: [{ cue: 7, delta: -31 }] },
    { goals: [{ ...defaultGoal, palette: 'unlock' }] }, { goals: [{ ...defaultGoal, lines: ['cue 7 arc unlock'] }] },
    { wall: 'unsafe' }, { cameras: [] }, { cameras: ['front', 'wide', 'rear', 'side'] },
    { cameras: ['missing'] }, { apply: true }, { path: 'unsafe' }, { output: true },
  ]) await call(tool, { ...args, ...extra }, /invalid/i);
  await call(tool, { ...args, revision: '0'.repeat(64) }, /revision/);
  await call(tool, { ...args, parent: randomUUID() }, /Unknown/);
  await call(tool, { ...args, goals: [defaultGoal, defaultGoal] }, /per cue/);
  await call(tool, { ...args, cameras: ['front', 'front'] }, /once/);
  await call(tool, { ...args, goals: [{ cue: 33, delta: 3 }] }, /inside/);
  const goals = [7, 12, 17].map(cue => ({ cue, delta: -5 }));
  await call(tool, { ...args, goals, cameras: ['front', 'side'] }, /four/);
  const color = { revision, name: 'Test', cue: 7, intent: 'warmer' };
  for (const extra of [
    { cue: 0 }, { intent: 'brighter' }, { palettes: [] }, { palettes: ['unknown'] },
    { palettes: ['ember', 'gold', 'rose', 'prism', 'glacier', 'lagoon', 'moon'] },
    { maxLumaShift: -1 }, { maxLumaShift: 101 }, { cameras: [] }, { cameras: ['front', 'wide', 'rear', 'side'] },
    { lines: ['cue 7 arc unlock'] }, { apply: true },
  ]) await call(colorTool, { ...color, ...extra }, /invalid/i);
  await call(colorTool, { ...color, revision: '0'.repeat(64) }, /revision/);
  await call(colorTool, { ...color, parent: randomUUID() }, /Unknown/);
  await call(colorTool, { ...color, cue: 33 }, /inside/);
  await call(colorTool, { ...color, cameras: ['front', 'front'] }, /once/);
  await call(colorTool, { ...color, palettes: ['ember', 'ember'] }, /once/);
  assert.deepEqual((await call('inspect_show')).drafts, []);
});

test('color auditions preserve the parent, skip a failed goal and replay the winning palette edit', async t => {
  const { call } = await connect(t, '--render');
  const { revision } = await call('inspect_show');
  const lines = ['cue 12 arc motion 78'];
  const parent = await call('propose_edit', { revision, name: 'Gentle motion', lines });
  const args = { revision, parent: parent.id, name: 'Warm follow-up', cue: 12, intent: 'warmer', palettes: ['citrus'] };
  const miss = await call(colorTool, { ...args, maxLumaShift: 0 });
  assert.equal(miss.status, 'unreachable');
  assert.equal(miss.line, undefined);
  assert.equal(miss.draft, undefined);
  assert.equal(miss.candidates[0].status, 'rejected');
  assert.match(miss.candidates[0].reason, /luma limit/);
  assert.deepEqual((await call('inspect_show')).drafts.map(d => d.id), [parent.id]);

  const report = await call(colorTool, args);
  assert.equal(report.status, 'met', report.candidates[0]?.reason);
  assert.equal(report.parent, parent.id);
  assert.equal(report.previousPalette, 'source');
  assert.equal(report.palette, 'citrus');
  assert.equal(report.line, 'cue 12 arc palette citrus');
  assert.deepEqual(report.draft.lines, [...lines, report.line]);
  assert.equal(report.draft.checks.error, 0);
  assert.equal(report.maxLumaShift, 12);
  assert.equal(report.rate, 40);
  assert.equal(report.audio, 'measured');
  const [winner] = report.candidates;
  assert.equal(report.candidates.length, 1);
  assert.equal(winner.palette, report.palette);
  assert.ok(winner.peakLumaShift > 0 && winner.peakLumaShift <= report.maxLumaShift);
  assert.equal(winner.samples.length, 3);
  const chosen = winner.samples.find(s => s.direction === 'warmer');
  assert.ok(chosen && chosen.camera === 'front');
  const { samples: [checked] } = await call('render_comparison', {
    against: parent.id, id: report.draft.id, camera: chosen.camera, times: [chosen.time], replayFrom: report.start,
  });
  assert.equal(checked.delta.color.direction, chosen.direction);
  // Allow small quantization differences from independent GPU draws.
  assert.ok(Math.abs(checked.delta.lumaPoints - chosen.lumaPoints) < .03);
  assert.ok(Math.abs(checked.delta.color.warmthPoints - chosen.warmthPoints) < .1);
  assert.ok(Math.abs(checked.delta.color.colorfulnessPoints - chosen.colorfulnessPoints) < .1);
  const prior = await call('inspect_cue', { id: parent.id, cue: args.cue });
  const edited = await call('inspect_cue', { id: report.draft.id, cue: args.cue });
  assert.equal(prior.time, report.start);
  assert.equal(prior.arc.motion, 78);
  assert.equal(prior.arc.palette, 'source');
  assert.deepEqual(edited.arc, { ...prior.arc, palette: 'citrus' });
  assert.deepEqual((await call('review_changes', { id: parent.id })).draft.lines, lines);
  const summary = await call('inspect_show');
  assert.equal(summary.revision, revision);
  assert.deepEqual(summary.drafts.map(d => d.id), [parent.id, report.draft.id]);
});

test('an editable follow-up fits two actual rendered views and preserves its parent and human motion key', async t => {
  const { call } = await connect(t, '--render');
  const { revision } = await call('inspect_show');
  const lines = ['cue 7 arc glacier steady level 70 motion 37', 'cue 7 layer 2 phrase key 3 level 52%'];
  const parent = await call('propose_edit', { revision, name: 'Cool', lines });
  const cameras = ['front', 'side'];
  const report = await call(tool, { revision, name: 'Soft', parent: parent.id, goals: [defaultGoal], cameras });
  assert.equal(report.parent, parent.id);
  assert.equal(report.revision, revision);
  assert.equal(report.wall, 'show');
  assert.match(report.audio, /Nightfall/);
  const { draft, solutions: [fit] } = report;
  assert.ok(['met', 'partial'].includes(fit.status), fit.reason);
  assert.equal(fit.target, -5);
  assert.ok(fit.delta < -1 && fit.level < 70);
  assert.equal(fit.previousLevel, 70);
  assert.equal(fit.palette, 'glacier');
  assert.deepEqual(draft.lines, [...lines, fit.line]);
  assert.equal(draft.checks.error, 0);
  assert.deepEqual((await call('review_changes', { id: parent.id })).draft.lines, lines);
  const cue = await call('inspect_cue', { id: draft.id, cue: 7, layer: 2 });
  assert.equal(cue.arc.level, fit.level);
  assert.equal(cue.arc.motion, 37);
  assert.equal(cue.selectedLayer.choreography.keys[2].level, .52);
  for (const camera of cameras) {
    const chosen = fit.samples.filter(s => s.camera === camera);
    assert.equal(chosen.length, 3);
    assert.ok(chosen.every(x => x.time >= cue.time && x.time < cue.end));
    const { samples } = await call('render_comparison', {
      against: parent.id, id: draft.id, camera, times: chosen.map(s => s.time),
    });
    for (const [i, sample] of samples.entries()) {
      // Independent GPU draws may differ by a few RGB code values.
      assert.ok(Math.abs(sample.before.lumaPct - chosen[i].before) < .03);
      assert.ok(Math.abs(sample.after.lumaPct - chosen[i].after) < .03);
    }
    const measured = samples.reduce((sum, s) => sum + s.delta.lumaPoints, 0) / samples.length;
    assert.ok(Math.abs(measured - fit.views.find(v => v.camera === camera).delta) < .03);
  }
  const summary = await call('inspect_show');
  assert.equal(summary.revision, revision);
  assert.deepEqual(summary.drafts.map(d => d.id), [parent.id, draft.id]);
});

test('a mixed strip batch only proposes editable cues and cannot bypass locks or save the source', async t => {
  const { dir, file, text } = stripFile(t);
  const { call } = await connect(t, '--render', '--show', file);
  const { revision } = await call('inspect_show');
  const goals = [3, 1, 2].map(cue => ({ cue, delta: -1, palette: 'glacier' }));
  const args = { revision, name: 'Home', cameras: ['pixels'], wall: 'patch', goals };
  const skipped = await call(tool, args);
  assert.equal(skipped.draft, undefined);
  assert.deepEqual(skipped.solutions.map(s => s.cue), [1, 2, 3]);
  assert.ok(skipped.solutions.every(s => s.status === 'locked' && !s.line));
  assert.equal(skipped.warnings.length, 3);
  assert.deepEqual((await call('inspect_show')).drafts, []);
  const result = await call(tool, { ...args, goals: [{ cue: 4, delta: -2 }, ...goals] });
  assert.equal(result.draft.lines.length, 1);
  assert.match(result.draft.lines[0], /^cue 4 arc level /);
  assert.equal(result.wall, 'patch');
  assert.equal(result.audio, 'Neutral input');
  assert.match(result.units, /percentage points/);
  await call(tool, args, /different draft name/);
  await call(tool, { ...args, name: 'Rear', goals: [{ cue: 4, delta: -2 }], cameras: ['rear'] }, /Red Rocks/);
  await call('render_comparison', { camera: 'rear', times: [1] }, /Red Rocks/);
  assert.equal((await call('inspect_show')).drafts.length, 1);
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.deepEqual(readdirSync(dir), ['strip.show.json']);
  writeFileSync(file, text + '\n');
  await call(tool, { ...args, name: 'Stale' }, /Source file changed/);
});

test('adjacent goals in reverse order include the earlier change throughout the next fade', async t => {
  const { file } = stripFile(t);
  const { call } = await connect(t, '--render', '--show', file);
  const { revision } = await call('inspect_show');
  const goals = [{ cue: 5, delta: -2 }, { cue: 4, delta: -3, palette: 'glacier' }];
  const result = await call(tool, { revision, name: 'Faded', goals, cameras: ['pixels'] });
  const [first, second] = result.solutions;
  assert.equal(first.cue, 4);
  assert.equal(first.palette, 'glacier');
  assert.match(first.line, /^cue 4 arc glacier level /);
  assert.equal(second.cue, 5);
  assert.equal(second.samples.length, 3);
  const times = second.samples.map(s => s.time);
  const { samples } = await call('render_comparison', { id: result.draft.id, camera: 'pixels', times });
  for (const [i, sample] of samples.entries()) {
    assert.equal(sample.before.lumaPct, second.samples[i].before);
    assert.equal(sample.after.lumaPct, second.samples[i].after);
  }
  const firstOnly = await call('propose_edit', { revision, name: 'Earlier only', lines: [first.line] });
  const prior = await call('render_comparison', { id: firstOnly.id, camera: 'pixels', times });
  assert.ok(prior.samples[0].delta.changedPixels > 0);
  assert.equal(prior.samples.at(-1).delta.changedPixels, 0);
});

test('cancellation, discarded parents, changed sources and unexpected solver commands leave no new drafts', async t => {
  const { file, text } = stripFile(t);
  const session = await openSession({ show: file });
  const { revision } = session;
  const parent = session.propose({ revision, name: 'Before', lines: ['master 50%'] });
  const args = { revision, name: 'Next', goals: [{ cue: 4, delta: -1 }], cameras: ['pixels'], wall: 'show' };
  const options = { ...args, parent: parent.id };
  const { request, finish } = session.startLook(options);
  await assert.rejects(renderReview(request, AbortSignal.abort()), /cancel/i);
  const line = 'cue 4 arc level 50';
  const solution = { cue: 4, target: -1, status: 'met', line, level: 50, palette: 'source' };
  assert.throws(() => finish({ solutions: [{ ...solution, line: 'master 5%' }] }), /Unexpected/);
  session.discard({ id: parent.id });
  assert.throws(() => finish({ solutions: [solution] }), /discarded/);
  const pending = session.startLook(args);
  writeFileSync(file, text + '\n');
  assert.throws(() => pending.finish({ solutions: [solution] }), /Source file changed/);
  assert.deepEqual(session.overview({}).drafts, []);
});
