// Offline, opt-in end-to-end rehearsal. Requires Node 22, Chrome and WebGL 2.
// node scripts/mcp/qualify_color.mjs [--out DIRECTORY]
// No model, network media, interface to a lighting device or operator files.
// The client scores BOTH directions as one case. A correct abstention on a
// guard is never counted as a correct warm/cool judgement.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createJiti } from 'jiti';
import { chromium } from 'playwright-core';

const { values: { out } } = parseArgs({ options: { out: { type: 'string' } } });
if (out !== undefined && !out.trim()) throw Error('Supply a directory after --out.');
const server = fileURLToPath(new URL('./server.mjs', import.meta.url));
const dir = out && resolve(out);
if (dir) mkdirSync(dir, { recursive: true });
const evidence = dir && mkdtempSync(join(dir, 'screen-color-'));
const save = (name, bytes) => {
  if (evidence) writeFileSync(join(evidence, name), bytes, { flag: 'wx' });
};

// Expectations are fixed before asking the server. Color names, requests
// and intent do not participate in the screen measurement. Two rows are
// intentionally swapped in the split wash to test spatial cancellation.
const controls = [
  ['blue-to-orange', '#3174d8', '#e27721', 'warmer'],
  ['brighter-blue', '#a1462a', '#50a8f0', 'cooler'],
  ['darker-amber', '#4ac7e8', '#853312', 'warmer'],
  ['saturated', '#ff0000', '#00ffff', 'cooler'],
  ['muted', '#195280', '#7d4723', 'warmer'],
  ['pastel', '#ecbba0', '#a0c5ec', 'cooler'],
  ['identical', '#114499', '#114499', 'similar'],
  ['one-step', '#b05725', '#b15825', 'similar'],
  ['dimmer-same-hue', '#f08030', '#784018', 'similar'],
  ['dark', '#061023', '#250a04', 'uncertain'],
  ['blackout', '#000000', '#ff7010', 'uncertain'],
  ['whiteout', '#ec6810', '#ffffff', 'uncertain'],
  ['gray', '#767676', '#cecece', 'uncertain'],
  ['near-gray', '#acadb1', '#b1afa9', 'uncertain'],
  ['split-wash', ['#e27721', '#3174d8'], ['#3174d8', '#e27721'], 'uncertain'],
  ['richer-orange', '#c4aaa0', '#e64e24', 'richer'],
  ['softer-blue', '#004dce', '#90b4d0', 'softer'],
  ['gray-to-cyan', '#a8a8a8', '#04cac0', 'richer'],
].map(([name, a, b, expect], i) => ({
  name, expect, time: i + .5,
  group: expect === 'similar' ? 'similar' : expect === 'uncertain' ? 'guards' :
    ['richer', 'softer'].includes(expect) ? 'colorfulness' : 'strips',
  before: Array.isArray(a) ? a : [a, a], after: Array.isArray(b) ? b : [b, b],
}));
const nightfall = ['cue 7 arc glacier swell level 98 motion 78 width 100',
  'cue 7 arc ember strike level 98 motion 45 width 30'];

function strips(file) {
  const jiti = createJiti(import.meta.url);
  const { createShow, fixture, makeLayer } = jiti('../../src/studio/presets.ts');
  const { autoPatch } = jiti('../../src/studio/patch.ts');
  const { serializeTourShow } = jiti('../../src/studio/tourShow.ts');
  const s = createShow('blank');
  const groups = ['center', 'floor'];
  s.master = s.levels.center = s.levels.floor = 1;
  s.duration = controls.length;
  s.fixtures = autoPatch(groups.map((group, i) =>
    fixture('strip', group, .5, .3 + .4 * i, .5, { id: 'rail' + i, ledCount: 120 })));
  s.cues = controls.map(({ before }, i) => ({
    id: 'q' + i, name: 'Cue ' + (i + 1), time: i, fade: 0, focus: {}, notes: '',
    layers: groups.map((target, j) => makeLayer({ id: 'l' + i + '-' + j,
      effect: 'solid', signal: 'off', target, colors: Array(3).fill(before[j]), level: 1 })),
  }));
  writeFileSync(file, serializeTourShow(s), { flag: 'wx' });
  return controls.flatMap(({ before, after }, i) => {
    if (before.every((c, j) => c === after[j])) return [];
    const base = 'cue ' + (i + 1) + ' layer ';
    return after[0] === after[1] ? [base + 'all ' + after[0]] :
      after.map((color, j) => base + (j + 1) + ' ' + color);
  });
}

async function withServer(file, run) {
  const client = new Client({ name: 'ambilight-screen-color', version: '1' });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [server, '--render', ...(file ? ['--show', file] : [])],
    }));
    async function call(name, args = {}) {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 210000 });
      if (result.isError) throw Error(result.content[0].text);
      const data = result.structuredContent;
      if (name !== 'render_comparison') return data;
      const images = result.content.filter(c => c.type === 'image' && c.mimeType === 'image/png');
      assert.equal(images.length, args.times.length * 2);
      assert.deepEqual(data.samples.map(s => s.time), args.times);
      assert.equal(data.left, args.against ?? 'source');
      assert.equal(data.right, args.id ?? 'source');
      return data.samples.map((sample, i) => ({ sample,
        images: images.slice(i * 2, i * 2 + 2).map(c => c.data) }));
    }
    const source = await call('inspect_show');
    async function draft(name, lines) {
      const result = await call('propose_edit', { revision: source.revision, name, lines });
      assert.equal(result.checks.error, 0);
      return result.id;
    }
    await run(source, call, draft);
    assert.equal((await call('inspect_show')).revision, source.revision);
  } finally {
    await client.close();
  }
}

// Decode the actual tool attachments in a separate offline page. Do not
// import the color estimator, renderer or frame measurement code here.
async function pixels(page, images) {
  return page.evaluate(async pair => {
    const canvas = new OffscreenCanvas(640, 360);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const data = [];
    for (const png of pair) {
      const blob = new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' });
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width !== 640 || bitmap.height !== 360) throw Error('Unexpected render dimensions.');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      data.push(ctx.getImageData(0, 0, 640, 360).data);
    }
    const [a, b] = data;
    let changed = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i + 3] !== 255 || b[i + 3] !== 255) throw Error('Expected opaque output.');
      if ([0, 1, 2].some(c => Math.abs(a[i + c] - b[i + c]) >= 8)) changed++;
    }
    const rows = data.map(image => [.25, .75].map(y => {
      const colors = new Set();
      for (let cell = 0; cell < 120; cell++) {
        const x = 10 + Math.floor((cell + .5) * 620 / 120);
        const i = 4 * (Math.floor(y * 360) * 640 + x);
        colors.add('#' + Array.from(image.slice(i, i + 3), n => n.toString(16).padStart(2, '0')).join(''));
      }
      return [...colors];
    }));
    return { changed, rows };
  }, images);
}

const reverse = { warmer: 'cooler', cooler: 'warmer', similar: 'similar', uncertain: 'uncertain',
  richer: 'softer', softer: 'richer' };
function decision(color, group) {
  const direction = group === 'colorfulness' ? color.colorfulnessDirection : color.direction;
  const confidence = group === 'colorfulness' ? color.colorfulnessConfidence : color.confidence;
  assert.ok(Object.hasOwn(reverse, direction));
  assert.ok(['high', 'medium', 'low', 'none'].includes(confidence));
  return confidence === 'medium' || confidence === 'high' ? direction : 'uncertain';
}

const cases = [];
async function compare(page, call, rows, left, right, camera, replayFrom) {
  const args = { camera, times: rows.map(row => row.time), replayFrom };
  const ab = await call('render_comparison', { ...args, against: left, id: right });
  const ba = await call('render_comparison', { ...args, against: right, id: left });
  for (const [i, row] of rows.entries()) {
    const key = camera + '-' + row.name;
    const sides = [];
    for (const [j, { sample, images }] of [ab[i], ba[i]].entries()) {
      assert.equal(sample.camera, camera);
      if (replayFrom !== undefined) {
        assert.equal(sample.beforeCue, 7);
        assert.equal(sample.afterCue, 7);
        assert.equal(sample.history.start, replayFrom);
        assert.equal(sample.history.frames, Math.round((row.time - replayFrom) * 40) + 1);
      }
      const proof = await pixels(page, images);
      assert.equal(proof.changed, sample.delta.changedPixels, key + ' changed pixel count');
      if (camera === 'pixels') {
        const expected = [row.before, row.after].map(rows => rows.map(c => [c]));
        assert.deepEqual(proof.rows, j ? expected.reverse() : expected, key + ' emitted RGB');
      }
      const hashes = images.map((base64, side) => {
        const png = Buffer.from(base64, 'base64');
        save(key + (j ? '-ba-' : '-ab-') + side + '.png', png);
        return createHash('sha256').update(png).digest('hex');
      });
      const { before, after, delta, history } = sample;
      const color = delta.color;
      assert.ok(color && before.color && after.color, 'This build does not report screen color.');
      sides.push({ decision: decision(color, row.group), before: before.color, after: after.color,
        color, history, changedPixels: proof.changed, hashes });
    }
    const [forward, backward] = sides;
    const swapped = forward.hashes.every((hash, side) => hash === backward.hashes[1 - side]);
    const symmetric = forward.decision === reverse[backward.decision] &&
      Math.abs(forward.color.warmthPoints + backward.color.warmthPoints) < 1e-5 &&
      Math.abs(forward.color.colorfulnessPoints + backward.color.colorfulnessPoints) < 1e-5;
    const matched = forward.decision === row.expect && backward.decision === reverse[row.expect];
    const status = !swapped ? 'render drift' : !symmetric ? 'order error' :
      matched ? 'matched' : forward.decision === 'uncertain' ? 'abstained' :
        forward.decision === 'similar' ? 'tie' : 'wrong direction';
    cases.push({ ...row, camera, status, swapped, symmetric, forward, backward });
    console.log(key, 'expected', row.expect, 'observed', forward.decision, '/', backward.decision, status);
  }
}

async function run(page, folder) {
  const file = join(folder, 'rails.show.json');
  const lines = strips(file);
  await withServer(file, async (source, call, draft) => {
    assert.equal(source.rig.pixels, 240);
    const next = await draft('Rail B', lines);
    for (let i = 0; i < controls.length; i += 3)
      await compare(page, call, controls.slice(i, i + 3), undefined, next, 'pixels');
  });
  await withServer(undefined, async (source, call, draft) => {
    assert.equal(source.rig.fixtures, 400);
    assert.equal(source.patch.universes, 101);
    const { time } = await call('inspect_cue', { cue: 7 });
    const a = await draft('A', [nightfall[0]]);
    const b = await draft('B', [nightfall[1]]);
    const moments = [.475, 2.75, 6.5].map((offset, i) => ({
      name: 'nightfall-' + (i + 1), group: 'nightfall', expect: 'warmer', time: time + offset,
    }));
    for (const camera of ['front', 'audience', 'rear'])
      await compare(page, call, moments, a, b, camera, time);
    // Separate sampling positions from the earlier 15-pair visual review.
    // These are still views of the same cue, not independent performances.
    const other = [.875, 3.15, 5.475].map((offset, i) => ({
      name: 'extra-' + (i + 1), group: 'otherViews', expect: 'warmer', time: time + offset,
    }));
    for (const camera of ['wide', 'side'])
      await compare(page, call, other, a, b, camera, time);
  });
}

const folder = mkdtempSync(join(tmpdir(), 'ambilight-color-'));
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true,
    args: ['--mute-audio', '--disable-background-networking'] });
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => route.abort());
  await run(page, folder);
  const summary = {};
  for (const row of cases) {
    const counts = summary[row.group] ??= { pairs: 0, matched: 0 };
    counts.pairs++;
    counts[row.status] = (counts[row.status] ?? 0) + 1;
  }
  console.table(summary);
  console.log('Each pair includes both orders. Guard matches are abstentions, not successful directions.');
  console.log('Nightfall samples are correlated observations of one cue. They do not evaluate creative quality.');
  save('report.json', JSON.stringify({
    node: process.version, chrome: browser.version(), nightfall, summary,
    scope: 'Rendered pixels only. Nightfall is a single cue. Each pair must match in both orders.',
    controls: 'Two 120-cell rails. Check all cell centers and count changed pixels from each decoded PNG pair.',
    decision: 'Medium and high confidence only. Lower confidence is scored as uncertain.',
    cases,
  }, null, 2) + '\n');
  if (evidence) console.log('Report and rendered PNG pairs:', evidence);
  if (cases.some(row => row.status !== 'matched')) process.exitCode = 1;
} finally {
  await browser?.close();
  rmSync(folder, { recursive: true, force: true });
}
