// Optional, reproducible local-model qualification. Exposes only a short
// passage of the built-in example to an operator-selected loopback model.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const { values: { port = '1234', model, out } } = parseArgs({ options: {
  port: { type: 'string' }, model: { type: 'string' }, out: { type: 'string' },
} });
if (!/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535 || !model)
  throw Error('Specify --model NAME with an optional --port NUMBER and --out DIRECTORY.');

const client = new Client({ name: 'nightfall-local-director', version: '1' });
const entry = fileURLToPath(new URL('./server.mjs', import.meta.url));
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw Error(result.content[0].text);
  return result.structuredContent;
}
try {
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, ...(out ? ['--out', out] : [])] }));
  const { revision, rig } = await call('inspect_show');
  const { rows } = await call('inspect_production', { section: 'music', start: 6, count: 3 });
  const cue = await call('inspect_cue', { cue: 7 });
  const times = [rows[0].start - 1, ...rows.flatMap((row, i) => {
    const window = Math.min(.4, (rows[i + 1]?.start ?? row.start + .4) - row.start);
    return [row.start + window * .25, row.start + window * .75];
  })];
  const context = { fixtures: rig.fixtures, capabilities: rig.capabilities, music: rows, drop: cue.music };
  const brief = 'Design a three-cue arc for Nightfall. Hold back during the build, land a vivid cool first drop and let the groove answer in a warmer color. Leave room for a later peak.';
  async function ask(feedback) {
    const response = await fetch('http://127.0.0.1:' + port + '/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
      headers: { 'Content-Type': 'application/json',
        ...(process.env.OA_MODEL_KEY ? { Authorization: 'Bearer ' + process.env.OA_MODEL_KEY } : {}) },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 400, messages: [
        { role: 'system', content: 'You design stage lighting. Give a single JSON object containing three keys "6", "7", "8" with one look each in that order. Each look has palette (glacier, moon, lagoon, orchid, ember, citrus or gold), shape (rise, steady, strike, echo or swell), level (integer 10 to 95), motion (integer 0 to 100). Level and motion are percentages. Return JSON only.' },
        { role: 'user', content: brief + '\n' + JSON.stringify(context) + feedback },
      ], response_format: { type: 'json_object' } }),
    });
    if (!response.ok) throw Error('The local model returned HTTP ' + response.status);
    const looks = JSON.parse((await response.json()).choices[0].message.content);
    assert.deepEqual(Object.keys(looks), ['6', '7', '8']);
    const lines = rows.map(({ cue }) => {
      const { palette, shape, level, motion } = looks[cue];
      assert.ok(['glacier', 'moon', 'lagoon', 'orchid', 'ember', 'citrus', 'gold'].includes(palette));
      assert.ok(['rise', 'steady', 'strike', 'echo', 'swell'].includes(shape));
      assert.ok(Number.isInteger(level) && level >= 10 && level <= 95);
      assert.ok(Number.isInteger(motion) && motion >= 0 && motion <= 100);
      return 'cue ' + cue + ' arc ' + palette + ' ' + shape + ' level ' + level + ' motion ' + motion;
    });
    console.log(model, lines);
    const issues = [];
    if (looks[6].level >= looks[7].level || looks[8].level >= looks[7].level)
      issues.push('Cue 7 must have a higher level than both 6 and 8. Keep cue 6 restrained, let cue 8 relax.');
    if (!['glacier', 'lagoon', 'moon'].includes(looks[7].palette))
      issues.push('Cue 7 is the cool accent. Choose glacier, lagoon or moon.');
    if (!['ember', 'citrus', 'gold'].includes(looks[8].palette))
      issues.push('Cue 8 is the warm reply. Choose ember, citrus or gold.');
    return { lines, issues, looks };
  }
  let feedback = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { lines, issues, looks } = await ask(feedback);
    const { id, checks } = await call('propose_edit', { name: 'Cool release ' + attempt, revision, lines });
    const review = await call('review_changes', { id, count: 25 });
    assert.deepEqual([...new Set(review.changes.map(change => change.cue))], [6, 7, 8]);
    assert.equal(checks.error, 0);
    const report = await call('compare_output', { id, times });
    assert.equal(report.audio, 'measured');
    console.log({ checks, samples: report.samples.map(x => [x.time, x.changed, x.after.affectedCount, x.after.preview.meanPeakRGB]) });
    assert.equal(report.samples[0].differences, 0);
    assert.deepEqual(report.samples.slice(1).map(s => s.after.cue), [6, 6, 7, 7, 8, 8]);
    assert.ok(report.samples[3].changed > 0);
    const levels = rows.map(({ cue }) => Math.max(...report.samples
      .filter(s => s.after.cue === cue).map(s => s.after.preview.meanPeakRGB)));
    if (levels[1] <= Math.max(levels[0], levels[2]))
      issues.push('The measured preview peaks at cues 6, 7 and 8 were ' + levels.join(', ') +
        '. The drop lost to its neighbors. For cue 7 choose steady or swell to hold the color longer. ' +
        'Reduce the brighter neighboring cue by at least 15 points, keeping the warm reply. Do not repeat the same settings.');
    if (!issues.length) {
      if (out) console.log((await call('export_review', { ids: [id] })).file);
      break;
    }
    console.log('Revision requested', issues);
    assert.ok(attempt < 3, 'No acceptable draft within three passes.');
    feedback = '\nPrevious draft ' + JSON.stringify(looks) + '\nRevise it. ' + issues.join(' ') +
      ' Keep the following constraints on every revision: Cue 6 quiet lead-in. Cue 7 cool (glacier, lagoon or moon) and highest level. Cue 8 warm (ember, citrus or gold) and quieter. Return the complete three-cue JSON.';
  }
} finally {
  await client.close();
}
