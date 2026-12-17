// Opt-in integration test. Requires installed Chrome and usable WebGL 2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createJiti } from 'jiti';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = fileURLToPath(new URL('./server.mjs', import.meta.url));
const render = 'render_comparison';
const drop = 30.43939125;

async function connect(t, ...flags) {
  const client = new Client({ name: 'studio-frame-test', version: '1' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, ...flags], cwd: tmpdir() }));
  const { tools } = await client.listTools();
  async function call(name, args = {}, failure) {
    const result = await client.callTool({ name, arguments: args });
    const [meta, ...images] = result.content;
    assert.equal(meta.type, 'text');
    if (failure) {
      assert.equal(result.isError, true);
      assert.match(meta.text, failure);
      assert.equal(images.length, 0);
      return;
    }
    assert.ok(!result.isError, meta.text);
    const data = result.structuredContent;
    assert.deepEqual(data, JSON.parse(meta.text));
    if (name !== render) return data;
    assert.equal(images.length, args.times.length * 2);
    assert.deepEqual(data.samples.map(x => x.time), args.times);
    assert.equal(data.width, 640);
    assert.equal(data.height, 360);
    const hashes = images.map(image => {
      assert.equal(image.type, 'image');
      assert.equal(image.mimeType, 'image/png');
      const png = Buffer.from(image.data, 'base64');
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(png.readUInt32BE(16), data.width);
      assert.equal(png.readUInt32BE(20), data.height);
      return createHash('sha256').update(png).digest('hex');
    });
    return { ...data, hashes };
  }
  return { tool: tools.find(x => x.name === render), call };
}

test('MCP does not advertise frame rendering by default', async t => {
  const { tool } = await connect(t);
  assert.equal(tool, undefined);
});

test('MCP renders synchronized Studio pairs, without adopting the edit', async t => {
  const { tool, call } = await connect(t, '--render');
  assert.equal(tool.annotations.readOnlyHint, true);
  for (const args of [{ times: [] }, { times: [-1] }, { times: [0, 1, 2, 3] },
    { camera: 'unrecognized' }, { wall: 'unrecognized' }, { id: 'bad' }, { path: 'frame.png' }])
    await call(render, { times: [drop], ...args }, /invalid/i);
  await call(render, { times: [drop, 190] }, /inside/);
  await call(render, { id: randomUUID(), times: [drop] }, /unknown/i);
  await call(render, { against: randomUUID(), times: [drop] }, /unknown/i);

  const { revision, rig } = await call('inspect_show');
  assert.equal(rig.fixtures, 400);
  const { id } = await call('propose_edit', {
    revision, name: 'Moon', lines: ['cue 7 arc moon steady level 80 motion 70'],
  });
  await call(render, { id, times: [drop], operatorBrief:'Keep it' }, /intent/);
  const stage = await call(render, { id, times: [drop, 29, drop], intent:'cooler', operatorBrief:'Keep it unchanged.' });
  assert.match(stage.choice.reason,/brief/);
  assert.doesNotMatch(JSON.stringify(stage),/Keep it unchanged/);
  assert.equal(stage.choice.version, null);
  assert.equal(stage.revision, revision);
  assert.equal(stage.left, 'source');
  assert.equal(stage.right, id);
  assert.match(stage.audio, /Nightfall/);
  const [sample, before, repeated] = stage.samples;
  assert.equal(sample.camera, 'front');
  assert.equal(sample.wall, 'show');
  assert.equal(sample.source, 'demo wall');
  assert.equal(sample.beforeCue, 7);
  assert.equal(sample.afterCue, 7);
  assert.ok(sample.delta.changedPixels > 0 && sample.delta.meanAbsRGB > 0);
  assert.notEqual(stage.hashes[0], stage.hashes[1]);
  assert.equal(before.delta.changedPixels, 0);
  assert.equal(stage.hashes[2], stage.hashes[3]);
  assert.deepEqual(sample, repeated);
  assert.equal(stage.choiceGuide.distinctTimes, 2);
  assert.equal(stage.choiceGuide.warmer, null);
  assert.equal(stage.choiceGuide.cooler, null);
  assert.equal(stage.choiceGuide.keepOriginal, 'neither');
  assert.deepEqual(stage.pictureGuide.map(p => [p.left,p.right]), [[1,2],[3,4],[5,6]]);
  assert.ok(['similar','uncertain'].includes(stage.pictureGuide[1].warmth));
  assert.ok(['similar','uncertain'].includes(stage.pictureGuide[1].colorfulness));
  for (const [i,p] of stage.pictureGuide.entries()) {
    const direction = stage.samples[i].delta.color.direction;
    if (['warmer','cooler'].includes(direction)) {
      assert.ok(p.warmth.includes('Picture '+p.right+' has '+direction+' lighting.'));
      assert.ok(!p.warmth.includes('Picture '+p.left+' has '+direction+' lighting.'));
    } else assert.equal(p.warmth, direction);
  }
  assert.deepEqual(stage.hashes.slice(0, 2), stage.hashes.slice(4));

  const patch = await call(render, { against: id, times: [drop], wall: 'patch', intent:'keepOriginal' });
  assert.equal(patch.choice.version, null);
  assert.equal(patch.left, id);
  assert.equal(patch.right, 'source');
  assert.equal(patch.samples[0].source, 'matrix program');
  assert.notEqual(stage.hashes[0], patch.hashes[1]);
  const pixels = await call(render, { times: [drop], camera: 'pixels' });
  assert.equal(pixels.samples[0].source, 'RGB rows');
  assert.equal(pixels.samples[0].delta.changedPixels, 0);
  assert.equal(pixels.choiceGuide.warmer, null);
  assert.equal(pixels.choiceGuide.richer, null);
  assert.equal(pixels.hashes[0], pixels.hashes[1]);
  assert.notEqual(pixels.hashes[0], stage.hashes[0]);
  assert.equal((await call('inspect_show')).revision, revision);
  await call('discard_draft', { id });
  await call(render, { id, times: [drop] }, /discarded/i);
});

test('a recorded action produces the same evidence in the take, channel trace and rendered pixels', async t => {
  const jiti = createJiti(import.meta.url);
  const { createShow, fixture, makeLayer } = jiti('../../src/studio/presets.ts');
  const { serializeTourShow } = jiti('../../src/studio/tourShow.ts');
  const { makeExecutor } = jiti('../../src/studio/executorDesign.ts');
  const show = createShow('blank');
  show.duration = 4;
  show.master = show.levels.center = 1;
  show.fixtures = [fixture('strip', 'center', .5, .5, .5, { id: 'rail', ledCount: 120 })];
  show.cues = [{ time: 0, id: 'red', name: 'Red', fade: 0, notes: '', focus: {},
    layers: [makeLayer({ effect: 'solid', target: 'all', signal: 'off', level: 1, colors: Array(3).fill('#ff0000') })] }];
  const x = { ...makeExecutor(4, show.cues), trackingPriority: 50, attack: 0, release: 0 };
  x.steps[0].tracking = { rail: { 'cell:5:color': { kind: 'move', value: '#00ff00', owner: 'operator' } } };
  show.executors = [x];
  show.take = [{ executor: x.id, at: 1.12, action: 'go' }];
  const dir = mkdtempSync(join(tmpdir(), 'ambilight-take-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'rail.show.json');
  writeFileSync(file, serializeTourShow(show));
  const { call } = await connect(t, '--render', '--show', file);
  const { revision, rehearsal } = await call('inspect_show');
  assert.equal(rehearsal.takeEvents, 1);
  const { id } = await call('propose_edit', { revision, name: 'Dim', lines: ['executor 4 level 0%'] });
  const { rows } = await call('rehearse_output', { id, scope: 'show' });
  const peak = rows[0].peak;
  assert.equal(peak.time, 1.125);
  const target = await call('explain_output', { ...peak.after, time: peak.time, replayFrom: peak.replayFrom,
    id, peer: 'source', expected: { universe: peak.universe, channel: peak.channel, value: peak.to } });
  assert.equal(target.verified, true);
  const args = { id, camera: 'pixels', times: [peak.time, 1.1, peak.time] };
  const take = await call(render, { ...args, replayFrom: peak.replayFrom });
  assert.deepEqual(take.samples.map(s => s.history.frames), [46, 45, 46]);
  assert.deepEqual(take.samples.map(s => s.delta.changedPixels), [480, 0, 480]);
  assert.deepEqual(take.hashes.slice(0, 2), take.hashes.slice(4));
  const seeks = await call(render, args);
  assert.deepEqual(seeks.hashes, take.hashes);
  assert.equal(seeks.samples[0].history.frames, 1);
  const stack = await call(render, { ...args, playback: 'score' });
  assert.ok(stack.samples.every(s => !s.history && !s.delta.changedPixels));
  await call(render, { ...args, playback: 'score', replayFrom: 0 }, /take/i);
  await call(render, { ...args, replayFrom: .01 }, /frame|40 Hz|grid/i);
});

test('fixture mode comparison keeps simulation isolated from the actual muted proposal', async t => {
  const { call } = await connect(t,'--render');
  const { revision } = await call('inspect_show');
  const original = await call('propose_edit',{revision,name:'Spin',lines:['cue 7 fixture 1-8 indexedgobo 2@reverse25 only']});
  const {draft,sample} = await call('propose_substitution',{revision,name:'Compact',selection:'1-8',
    key:'rivale-42',time:31,maxSlots:336,parent:original.id});
  const args = {id:draft.id,against:original.id,times:[sample.time],replayFrom:sample.history.start,camera:'pixels'};
  await call(render,{...args,modePreview:true,against:undefined},/exact parent/);
  const on=await call(render,{...args,modePreview:true});
  assert.match(on.modePreview,/muted/);
  assert.equal(on.samples[0].history.frames,sample.history.frames);
  assert.equal(on.hashes[0],on.hashes[1]);
  const off=await call(render,args);
  assert.equal(off.modePreview,undefined);
  assert.equal(off.hashes[0],on.hashes[0]);
  assert.notEqual(off.hashes[0],off.hashes[1]);
  assert.equal((await call('inspect_fixtures',{id:draft.id,count:1})).fixtures[0].enabled,false);
});
