// Optional Nightfall qualification. A local model chooses the musical intent.
// Studio computes the levels. Verify the resulting editable score before export.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';

const { values: { port = '1234', model, out } } = parseArgs({ options: {
  port: { type: 'string' }, model: { type: 'string' }, out: { type: 'string' },
} });
if (!/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535 || !model)
  throw Error('Specify --model NAME with an optional --port NUMBER and --out DIRECTORY.');

const client = new Client({ name: 'nightfall-look-rehearsal', version: '1' });
const entry = fileURLToPath(new URL('./server.mjs', import.meta.url));
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
  if (result.isError) throw Error(result.content[0].text);
  if (name === 'render_comparison') {
    const images = result.content.filter(x => x.type === 'image' && x.mimeType === 'image/png');
    assert.equal(images.length, 2 * args.times.length);
  }
  return result.structuredContent;
}

// The brief fixes the three passages, leaves the color and amount to the
// model, and prevents a response from requesting arbitrary console commands.
const cues = [7, 17, 23];
const look = (palettes, intents, deltas) => z.strictObject({
  palette: z.enum(palettes), delta: z.literal(deltas),
  feature: z.enum(['bass', 'attacks', 'air', 'energy', 'tone', 'drums', 'kick']),
  intent: z.enum(intents),
});
const bounds = { 7: [-6, -8, -10, -12, -14], 17: [-1, -2, -3, -.75, -.5], 23: [3, 2, 1, 0, -1, -2, -3, -4] };
function scoreSchema(deltas) {
  return z.strictObject({
    7: look(['glacier', 'lagoon', 'moon'], ['accent the rhythm', 'sustain tension', 'mark the first drop'], deltas[7]),
    17: look(['moon', 'orchid', 'jade'], ['clear space', 'give the melody room', 'release tension'], deltas[17]),
    23: look(['gold', 'citrus', 'ember'], ['accent the rhythm', 'release tension', 'mark the return'], deltas[23]),
  });
}
const brief = 'Direct three moments of the same song. Keep the existing rhythm, movement and authored wall. ' +
  'Choose a palette and signed delta in screen luma percentage points for each cue, relative to the original. ' +
  'For 7 hold back a cool first drop (reduce by 6 to 14). For 17 soften a quiet breakdown (reduce by 0.5 to 3). ' +
  'For 23 make the strongest drop warm and brighter than 7. Its source level is already near full. Try a small change between -4 and +3. ' +
  'A reduction uses a negative delta. Choose the musical feature that motivates each change. ' +
  'Feature values are from music analysis and cannot be changed. Choose the lighting intent for each cue. ' +
  'Only screen brightness and palette can change. Return JSON only.';
async function direct(context, feedback, deltas) {
  const schema = scoreSchema(deltas);
  const response = await fetch('http://127.0.0.1:' + port + '/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
    headers: { 'Content-Type': 'application/json',
      ...(process.env.OA_MODEL_KEY ? { Authorization: 'Bearer ' + process.env.OA_MODEL_KEY } : {}) },
    body: JSON.stringify({ model, temperature: 0, max_tokens: 480,
      chat_template_kwargs: { enable_thinking: false },
      response_format: { type: 'json_schema', json_schema: { name: 'looks', strict: true, schema: z.toJSONSchema(schema) } },
      messages: [{ role: 'user', content: brief + '\n' + JSON.stringify(context) + feedback }],
    }),
  });
  if (!response.ok) throw Error('Local model returned HTTP ' + response.status);
  return schema.parse(JSON.parse((await response.json()).choices[0].message.content));
}

try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, '--render', ...(out ? ['--out', out] : [])] }));
  const { revision, rig, bpm } = await call('inspect_show');
  assert.equal(rig.fixtures, 400);
  const passages = [];
  for (const cue of cues) {
    const { rows: [row] } = await call('inspect_production', { section: 'music', start: cue, count: 1 });
    const { arc, time, end, beats, music } = await call('inspect_cue', { cue });
    assert.ok(!arc.locked && music.stemPeaks);
    passages.push({ ...row, drums: music.stemPeaks.drums, kick: music.stemPeaks.kick, beats, end, arc, start: time });
  }
  assert.deepEqual(passages.map(x => x.section), ['drop', 'breakdown', 'drop']);
  // Supply screen readings, never ask the model to rank brightness by eye.
  const times = passages.map(p => p.start + 2 * 60 / bpm);
  const baseline = await call('render_comparison', { times });
  assert.ok(baseline.samples.every((s, i) => s.beforeCue === cues[i] && s.delta.changedPixels === 0));
  const context = { bpm, colorFixtures: rig.capabilities.color, passages,
    frontLumaAtBeatTwo: baseline.samples.map(s => s.before.lumaPct) };
  console.log(JSON.stringify({ model, revision, context }));
  const deltas = structuredClone(bounds);
  const keep = new Map();
  let feedback = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const score = await direct(context, feedback, deltas);
    // A retry may suggest different looks even for approved cues. Carry
    // forward the successful decisions exactly unless contrast needs repair.
    for (const [cue, decision] of keep) score[cue] = decision;
    const goals = cues.map((cue, i) => {
      const { palette, delta, feature, intent } = score[cue];
      const reason = 'Use ' + palette + ' to ' + intent + ' in response to ' + feature + ' (' + passages[i][feature] + ').';
      console.log(JSON.stringify({ cue, palette, delta, reason }));
      return { cue, palette, delta };
    });

    const issues = [];
    const result = await call('propose_look', {
      revision, goals, name: 'Nightfall · Three movements ' + attempt, cameras: ['front'], wall: 'show',
    });
    const { solutions, draft } = result;
    assert.deepEqual(solutions.map(s => s.cue), cues);
    const readings = solutions.map(({ cue, status, line, level, target, delta, samples }) => {
      assert.notEqual(status, 'locked');
      assert.equal(samples.length, 3);
      assert.ok(samples.every(s => s.camera === 'front' && !times.includes(s.time)));
      const mean = k => samples.reduce((sum, s) => sum + s[k], 0) / samples.length;
      const measured = { cue, status, line, target, delta, before: mean('before'), after: mean('after') };
      console.log(JSON.stringify(measured));
      if (status === 'met' && level > 0) {
        const tolerance = target === 0 ? .5 : Math.min(.5, Math.abs(target) / 2);
        assert.ok(Math.abs(measured.after - measured.before - target) <= tolerance + .00001);
        keep.set(cue, score[cue]);
      } else {
        // Limit retries to nearby goals the measurements suggest could
        // be reached. Keep the musical brief and the visible cue intact.
        const achieved = level === 0 ? 0 : delta;
        deltas[cue] = deltas[cue].filter(d => d !== target)
          .sort((a, b) => Math.abs(a - achieved) - Math.abs(b - achieved)).slice(0, 3);
        assert.ok(deltas[cue].length, 'No more candidate goals for cue ' + cue);
        const issue = level === 0 ? 'would remove the light' : 'missed the target';
        issues.push('Cue ' + cue + ' ' + issue + '. Measured ' + delta +
          ' points. Choose a new delta from ' + deltas[cue].join(', ') + '.');
      }
      return measured.after;
    });
    function lowerFirst() {
      keep.delete(7);
      const lower = deltas[7].filter(d => d < score[7].delta);
      if (lower.length) deltas[7] = lower;
      issues.push('Lower 7 more. Keep 23 brighter than 7, and 7 brighter than 17.');
    }
    if (readings[2] < readings[0] + 2 || readings[0] < readings[1] + 2) {
      issues.push('Measured luma ' + readings.join(', ') + '.');
      lowerFirst();
    }
    if (!issues.length) {
      assert.equal(draft.checks.error, 0);
      assert.deepEqual(draft.lines, solutions.map(s => s.line));
      const { id } = draft;
      const review = await call('review_changes', { id, count: 25 });
      assert.equal(review.total, review.changes.length);
      assert.deepEqual([...new Set(review.changes.map(x => x.cue))], cues);
      assert.ok(review.changes.every(x => x.type === 'cue' && /^Song arc · (Palette|Level|Reason)$/.test(x.label)));
      // Verify the stored draft independently at the start of each phrase,
      // away from the solver's three sampled fractions. Include control cues.
      const output = await call('compare_output', { id, times: [...times, ...passages.map(p => p.start - 1)] });
      assert.equal(output.audio, 'measured');
      assert.ok(output.samples.slice(3).every(s => s.differences === 0));
      assert.ok(output.samples.slice(0, 3).every((s, i) => s.changed > 0 && s.after.cue === cues[i]));
      console.log({ changedChannels: output.samples.map(s => s.changed), checks: draft.checks });
      async function verifyView(camera) {
        const { samples } = await call('render_comparison', { id, times, camera });
        assert.ok(samples.every((s, i) => s.afterCue === cues[i] && s.camera === camera));
        const luma = samples.map(s => s.after.lumaPct);
        const visible = samples.every(s => s.delta.changedPixels > 0);
        const ordered = luma[2] > luma[0] && luma[0] > luma[1];
        console.log(JSON.stringify({ camera, atBeatTwo: luma, visible, ordered }));
        return visible && ordered;
      }
      if (await verifyView('front')) {
        // These views were held out of the fit. A miss stays visible in
        // the report and exit status. Only the front view is the target.
        const side = await verifyView('side');
        const rear = await verifyView('rear');
        assert.equal((await call('inspect_show')).revision, revision);
        if (out) console.log((await call('export_review', { ids: [id] })).file);
        console.log('Three front view cue goals met. Contrast verified at a separate instant. Simulation only.');
        if (!side || !rear) {
          console.error('Contrast did not transfer to every view. Review the other cameras.');
          process.exitCode = 2;
        }
        break;
      }
      issues.push('The separate beat-two check failed.');
      lowerFirst();
    }
    if (draft) await call('discard_draft', { id: draft.id });
    console.log('Requesting correction', issues);
    assert.ok(attempt < 3, 'No acceptable proposal in three passes. No review exported.');
    feedback = '\nPrevious request ' + JSON.stringify(score) + '\n' + issues.join(' ') +
      ' Revise only the affected cues. Return all three entries with the original musical constraints.';
  }
} finally {
  await client.close();
}
