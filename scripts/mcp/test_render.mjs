// Opt-in integration test. Requires installed Chrome and usable WebGL 2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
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
  const stage = await call(render, { id, times: [drop, 29, drop] });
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
  assert.deepEqual(stage.hashes.slice(0, 2), stage.hashes.slice(4));

  const patch = await call(render, { against: id, times: [drop], wall: 'patch' });
  assert.equal(patch.left, id);
  assert.equal(patch.right, 'source');
  assert.equal(patch.samples[0].source, 'matrix program');
  assert.notEqual(stage.hashes[0], patch.hashes[1]);
  const pixels = await call(render, { times: [drop], camera: 'pixels' });
  assert.equal(pixels.samples[0].source, 'RGB rows');
  assert.equal(pixels.samples[0].delta.changedPixels, 0);
  assert.equal(pixels.hashes[0], pixels.hashes[1]);
  assert.notEqual(pixels.hashes[0], stage.hashes[0]);
  assert.equal((await call('inspect_show')).revision, revision);
  await call('discard_draft', { id });
  await call(render, { id, times: [drop] }, /discarded/i);
});
