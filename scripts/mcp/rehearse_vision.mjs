// Opt-in, loopback-only visual qualification on Nightfall. The model sees
// unlabelled PNGs, never the calibration answers or Studio's measurements.
// Exit 1 on failed controls or an unusable draft. Exit 2 if only the model's
// brightness ranking failed, leaving a reviewable draft. No edits are applied.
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

async function ask(images, prompt, schema) {
  const response = await fetch('http://127.0.0.1:' + port + '/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
    headers: { 'Content-Type': 'application/json',
      ...(process.env.OA_MODEL_KEY ? { Authorization: 'Bearer ' + process.env.OA_MODEL_KEY } : {}) },
    body: JSON.stringify({ model, temperature: 0, max_tokens: 300,
      chat_template_kwargs: { enable_thinking: false }, response_format: {
        type: 'json_schema', json_schema: { name: 'stage', strict: true, schema: z.toJSONSchema(schema) },
      },
      messages: [{ role: 'user', content: [
        ...images.flatMap((data, i) => [
          { type: 'text', text: i === 0 ? 'First image' : 'Second image' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,' + data } },
        ]),
        { type: 'text', text: prompt + ' Return only JSON.' },
      ] }],
    }),
  });
  if (!response.ok) throw Error('Local model returned HTTP ' + response.status);
  return schema.parse(JSON.parse((await response.json()).choices[0].message.content));
}

const client = new Client({ name: 'nightfall-visual-director', version: '1' });
const entry = fileURLToPath(new URL('./server.mjs', import.meta.url));
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw Error(result.content[0].text);
  return result.structuredContent;
}
async function frames(against, id, times) {
  const result = await client.callTool({ name: 'render_comparison', arguments: { against, id, times } });
  if (result.isError) throw Error(result.content[0].text);
  const images = result.content.filter(x => x.type === 'image' && x.mimeType === 'image/png').map(x => x.data);
  assert.equal(images.length, times.length * 2);
  return { images, samples: result.structuredContent.samples };
}

// Verify the two control looks really diverge in the displayed pixels. An
// invariant wall can dominate the middle, so check both outer thirds.
function cool({ zones }) {
  return [zones[0], zones[2]].map(hex => parseInt(hex.slice(5), 16) - parseInt(hex.slice(1, 3), 16));
}
const side = z.enum(['first', 'second', 'same']);
const tone = z.enum(['cool', 'warm', 'neutral']);
const temperature = z.strictObject({ first: tone, second: tone });
const colorPrompt = 'Focus on the hazy, brightly lit areas to the far left and far right of the central video screen. ' +
  'Classify each stage wash as either warm (amber, orange), cool (blue, cyan) or neutral. The images can be the same or different.';
try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, '--render', ...(out ? ['--out', out] : [])] }));
  const { revision, rig } = await call('inspect_show');
  const { rows: [{ start }] } = await call('inspect_production', { section: 'music', start: 7, count: 1 });
  const times = [.3, .8, 1.3].map(t => start + t);
  console.log({ model, revision, fixtures: rig.fixtures, times });
  async function propose(name, line, parent) {
    const draft = await call('propose_edit', { revision, name, parent, lines: [line] });
    assert.equal(draft.checks.error, 0);
    const review = await call('review_changes', { id: draft.id, count: 25 });
    assert.equal(review.total, review.changes.length);
    assert.deepEqual([...new Set(review.changes.map(x => x.cue))], [7]);
    return draft.id;
  }
  const glacier = await propose('Ice', 'cue 7 arc glacier steady level 70 motion 70');
  const ember = await propose('Ember', 'cue 7 arc ember steady level 70 motion 70');
  const { images: [a, b], samples: [pair] } = await frames(glacier, ember, [times[0]]);
  const blue = cool(pair.before), red = cool(pair.after);
  assert.ok(blue.every(d => d > 20) && red.every(d => d < -20));
  const forward = await ask([a, b], colorPrompt, temperature);
  const reverse = await ask([b, a], colorPrompt, temperature);
  const warmControl = await ask([b, b], colorPrompt, temperature);
  const coolControl = await ask([a, a], colorPrompt, temperature);
  console.log({ blueMinusRed: [blue, red], forward, reverse, warmControl, coolControl });
  assert.deepEqual(forward, { first: 'cool', second: 'warm' });
  assert.deepEqual(reverse, { first: 'warm', second: 'cool' });
  assert.deepEqual(warmControl, { first: 'warm', second: 'warm' });
  assert.deepEqual(coolControl, { first: 'cool', second: 'cool' });

  const choice = forward.first === 'cool' ? 0 : 1;
  const parent = [glacier, ember][choice];
  const author = feedback => ask([[a, b][choice]],
    'Revise this first-drop lighting look to leave headroom for a later peak. Keep the cool atmosphere, soften the glare and slow the movement. ' +
    'The current level and motion are both 70 percent. Give "palette" (glacier, moon, lagoon, ember, gold or citrus), ' +
    '"level" (integer 15-95) and "motion" (integer 0-100). ' + feedback,
    z.strictObject({ palette: z.enum(['glacier', 'moon', 'lagoon', 'ember', 'gold', 'citrus']),
      level: z.int().min(15).max(95), motion: z.int().min(0).max(100) }));
  let edit = await author('');
  if (edit.level >= 70 || edit.motion >= 70) {
    console.log('Requested a correction', edit);
    edit = await author('Your previous proposal ' + JSON.stringify(edit) + ' left a value at 70 or higher. ' +
      'Lower BOTH level and motion by at least 15 percentage points below 70. Pick new values between 15 and 55.');
  }
  const line = 'cue 7 arc ' + edit.palette + ' steady level ' + edit.level + ' motion ' + edit.motion;
  console.log({ line });
  assert.ok(edit.level < 70 && edit.motion < 70);
  const id = await propose('Afterglow', line, parent);
  const output = await call('compare_output', { id, against: parent, times: [start - 1, ...times] });
  assert.equal(output.samples[0].differences, 0);
  assert.ok(output.samples.slice(1).every(x => x.changed > 0 && x.after.cue === 7));
  const { images, samples } = await frames(parent, id, times);
  // Hold back a later frame of the revised look. Check color consistency
  // without including the requested palette or any comparison data.
  const revised = await ask([b, images.at(-1)], colorPrompt, temperature);
  console.log({ revised });
  assert.deepEqual(revised, { first: 'warm', second: 'cool' });
  const brightness = (left, right) => ask([left, right],
    'Which stage has the dimmer overall lighting across the wide side washes? Give "dimmer" as "first", "second" or "same".',
    z.strictObject({ dimmer: side }));
  const normal = await brightness(images[0], images[1]);
  const flipped = await brightness(images[1], images[0]);
  const same = await brightness(images[1], images[1]);
  console.log({ normal, flipped, same });
  console.log(samples.map(({ time, before, after, delta }) =>
    ({ time, lumaPct: [before.lumaPct, after.lumaPct], blueMinusRed: cool(after), changedPct: delta.changedPct })));
  // Treat brightness ranking as a separate diagnostic. Never rely on the
  // model as a light meter, even when the blind color checks pass.
  const brightnessPassed = normal.dimmer === 'second' && flipped.dimmer === 'first' && same.dimmer === 'same';
  console.log('Blind model brightness ranking', brightnessPassed ? 'PASS' : 'FAIL. Do not rely on this model to judge brightness.');
  assert.ok(samples.every(s => s.delta.lumaPoints < -1 && cool(s.after).every(d => d > 5)));
  if (out) console.log((await call('export_review', { ids: [glacier, ember, id] })).file);
  console.log('Passed blind color checks, one constrained revision and measured dimming. Simulation only.');
  if (!brightnessPassed) process.exitCode = 2;
} finally {
  await client.close();
}
