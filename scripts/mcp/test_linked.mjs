// Exercise the actual stdio server and browser protocol together. No renderer,
// remote services, physical lights or shared temporary folders are required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openSession } from './session.mjs';
import { compareArtistBrief } from './artistBrief.mjs';

test('English brief checks distinguish selected fields from locks and verify the proposed direction', () => {
  const check = (brief,fields,changes=[],surface,replacePixels=false) =>
    compareArtistBrief({cues:[7],fields,surface,replacePixels},brief,changes).status;
  const width = [{cue:7,field:'width',before:80,after:65}];
  const wall = [{cue:7,field:'pixelLevel',before:90,after:76}];
  assert.equal(check('Wider beam on Q7', ['width'], width), 'conflict');
  assert.equal(check('Narrower beam on Q7', ['width'], width), 'review');
  assert.equal(check('Brighter wall in cue 7', ['pixelLevel'], wall,'matrix',true), 'conflict');
  assert.equal(check('Dim the wall on cue 7 and keep its pattern intact', ['pixelLevel'],wall,'matrix',true), 'review');
  assert.equal(check('Prism on cue 7 without changing the lighting', ['optic']), 'review');
  assert.equal(check('Change cue 7 palette. Keep lights at the same brightness.', ['palette']), 'review');
  assert.equal(check('Warmer colors at cue 7', ['palette']), 'clarify');
  assert.equal(check('Reuse the profile', ['level']), 'clarify');
  assert.equal(check('Use the profile for cue 7 through 9', ['level']), 'conflict');
  assert.equal(check('Use the profile for cues 7-100000000', ['level']), 'clarify');
});

const jiti = createJiti(import.meta.url);
const { createShow } = jiti('../../src/studio/presets.ts');
const { buildPlan } = jiti('../../src/studio/showPlan.ts');
const { agentCue } = jiti('../../src/studio/agentInspect.ts');
const { readLinkAnalysis } = jiti('../../src/studio/linkAnalysis.ts');
const { sharedScore, readOffers, replayOffer } = jiti('../../src/studio/linkReview.ts');
const { serializeTourShow } = jiti('../../src/studio/tourShow.ts');
const { rehearsal, transferSource, exportVersions, importVersions } = jiti('../../src/studio/assistantVersions.ts');
const { recordingMap } = jiti('../../src/studio/nightfallRecording.ts');
const { nightfallShowcase } = jiti('../../src/studio/nightfallShowcase.ts');
const entry = fileURLToPath(new URL('./server.mjs', import.meta.url));

async function connect(t, ...flags) {
  const client = new Client({ name: 'paired-studio', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry, '--studio', ...flags], cwd: tmpdir() });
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
  const invitation = await call('studio_link');
  assert.equal(invitation.state, 'waiting');
  assert.match(invitation.code, /^[1-9][0-9]{3,4}-[0-9a-f]{32}$/);
  const [port, token] = invitation.code.split('-');
  const post = async (path, data, status = 200) => {
    const response = await fetch('http://127.0.0.1:' + port + '/studio/' + path, {
      method: 'POST', redirect: 'error',
      headers: { Origin: 'http://127.0.0.1:5191', 'Content-Type': 'application/json', 'X-Studio-Link': '1' },
      body: JSON.stringify(data), signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, status, path);
    return response.json();
  };
  const pair = async () => {
    const { key } = await post('pair', { token });
    assert.equal((await call('studio_link')).state, 'paired');
    return (path, data = {}, status) => post(path, { ...data, key }, status);
  };
  return { client, call, pair, post };
}

async function capture(base, lines = [], fixture = 1, analysis) {
  const identity = await transferSource(base, readLinkAnalysis(analysis, base));
  const snapshot = {
    show: JSON.parse(serializeTourShow(base)), portable: identity.portable,
    selection: { cue: 1, layer: 1, fixture, time: 1.25 },
  };
  if (analysis) snapshot.analysis = analysis;
  if (lines.length) {
    const draft = rehearsal(lines.join('\n'), { cue: 0, layer: 0, fixture: 0 });
    snapshot.versions = exportVersions(identity, [{ name: 'Studio draft', created: 500, draft,
      project: 'local', base: identity.source, colors: [], cue: 0, time: 0 }]);
  }
  return snapshot;
}

test('tab mode cannot read or write files, inspect a fallback show or apply commands', async t => {
  for (const flag of ['--show', '--out', '--versions']) {
    const p = spawnSync(process.execPath, [entry, '--studio', flag, tmpdir()], {
      input: '', encoding: 'utf8', cwd: tmpdir(), timeout: 15000, windowsHide: true,
    });
    assert.notEqual(p.status, 0);
    assert.match(p.stderr, /File and tab sessions are separate/);
  }
  const { client, call, pair, post } = await connect(t, '--render');
  const names = (await client.listTools()).tools.map(x => x.name);
  assert.equal(names.length, 24);
  const resource = await client.readResource({uri:'ambilight://studio/capabilities'});
  const caps = JSON.parse(resource.contents[0].text);
  assert.deepEqual([...caps.tools].sort(), [...names].sort());
  assert.equal(caps.source,'paired snapshot');
  assert.equal(caps.render,true);
  assert.equal(caps.review,'send_to_studio');
  for (const name of ['studio_link', 'send_to_studio', 'disconnect_studio', 'inspect_modes', 'propose_substitution', 'propose_look', 'propose_color', 'render_comparison', 'explain_output', 'rehearse_output', 'capture_artist', 'propose_artist'])
    assert.ok(names.includes(name));
  assert.ok(!names.includes('export_review'));
  const point = { fixture: 1, time: 1, attr: 'color', cell: 120 };
  await call('explain_output', point, /pair studio/i);
  await call('inspect_show', {}, /pair studio/i);
  assert.ok((await call('command_guide')).topics.includes('optics'));
  await call('studio_link', { path: 'any' }, /invalid/i);
  await call('disconnect_studio', { key: 'x' }, /invalid/i);
  const tab = await pair();
  await call('inspect_fixtures', {}, /pair studio/i);
  await call('explain_output', point, /pair studio/i);
  const s = createShow('strip120');
  s.name = 'Home test';
  s.cues[0].program = { pinned: ['name'] };
  const snapshot = await capture(s, [], null);
  for (const bad of [
    { ...snapshot, show: {} }, { ...snapshot, portable: '0'.repeat(64) },
    { ...snapshot, versions: 'not a valid draft' },
    { ...snapshot, selection: { ...snapshot.selection, fixture: 2 } },
    { ...snapshot, selection: { ...snapshot.selection, time: s.duration } },
  ]) await tab('share', { snapshot: bad }, 400);
  assert.equal((await call('studio_link')).state, 'paired');
  await call('inspect_show', {}, /pair studio/i);
  const { revision } = await tab('share', { snapshot });
  const info = await call('inspect_show');
  assert.deepEqual(info.selection, snapshot.selection);
  assert.equal(info.selectionView, 'source');
  assert.equal(info.sharedDraft, undefined);
  assert.equal(info.rig.pixels, 120);
  assert.equal(info.name, 'Home test');
  assert.equal(info.canExport, false);
  assert.equal(info.canSend, true);
  assert.equal(info.revision, revision);
  assert.deepEqual(info.drafts, []);
  const lastPixel = await call('explain_output', point);
  assert.equal(lastPixel.revision, revision);
  assert.equal(lastPixel.view, 'source');
  assert.equal(lastPixel.cell, 120);
  assert.deepEqual(lastPixel.channels.map(ch => ch.slot), [358, 359, 360]);
  await call('propose_edit', { revision, name: 'Overwrite', lines: ['cue 1 rename Changed'] }, /protected/i);
  await call('propose_edit', { revision, name: 'Replace', lines: ['start strip120'] }, /in Studio/i);
  await call('propose_edit', { revision, name: 'Output', lines: ['send output'] }, /unknown/i);
  assert.deepEqual(await tab('poll'), {});
  assert.deepEqual(await call('disconnect_studio'), { state: 'disconnected' });
  await call('explain_output', point, /pair studio/i);
  await call('inspect_show', {}, /pair studio/i);
  await tab('poll', {}, 403);
  assert.equal((await call('studio_link')).state, 'waiting');
  await client.close();
  await assert.rejects(post('pair', { token: '' }), /fetch failed/);
});

test('new drafts start on the shared source selection, with explicit overrides and stable follow-up anchors', async t => {
  const { call, pair } = await connect(t);
  const tab = await pair();
  const base = createShow('strip120');
  const position = { cue: 1, layer: 0, fixture: 0 };
  const { source, payload } = await sharedScore(base, undefined, {
    position, view: base, time: base.cues[position.cue].time + .5,
  });
  const { revision } = await tab('share', { snapshot: payload });
  const { selection } = await call('inspect_show');
  assert.equal(selection.cue, 2);
  const one = await call('propose_edit', { revision, name: 'At playhead', lines: ['cue current rename Playhead'] });
  const two = await call('propose_edit', { revision, parent: one.id, name: 'Continue', lines: ['cue current layer current rename Green'] });
  await call('propose_edit', { revision, parent: two.id, name: 'Moved', anchor: { cue: 1 },
    lines: ['cue current rename New'] }, /keeps the original selection/i);
  const three = await call('propose_edit', { revision, name: 'From start', anchor: { cue: 1 }, lines: ['cue current rename Start'] });
  const current = await call('inspect_cue', { id: two.id, cue: 2 });
  assert.equal(current.name, 'Playhead');
  assert.equal(current.layers[0].name, 'Green');
  assert.equal((await call('inspect_cue', { id: three.id, cue: 1 })).name, 'Start');
  await call('send_to_studio', { revision, ids: [two.id, three.id] });
  const { delivery } = await tab('poll');
  const offers = await readOffers(base, undefined, source, delivery.packet, undefined, new AbortController().signal);
  assert.deepEqual(offers.map(item => item.kind), ['source', 'source']);
  assert.deepEqual(offers[0].draft.pos, position);
  assert.deepEqual(offers[1].draft.pos, { cue: 0, layer: 0, fixture: -1 });
  const local = replayOffer(base, undefined, source, offers[0].draft);
  assert.equal(local.show.cues[1].layers[0].name, current.layers[0].name);
});

test('linked proposals preserve a human prefix, shared selections and fixture identity without leaking private steps', async t => {
  const { call, pair } = await connect(t);
  const tab = await pair();
  const s = createShow('strip120');
  const human = ['cue 1 note confidential words', 'fixtures 1 circuit confidential panel', 'add 1 spot wings'];
  const snapshot = await capture(s, human, 2);
  const { revision } = await tab('share', { snapshot });
  const info = await call('inspect_show');
  assert.equal(info.rig.fixtures, 1);
  const parent = info.sharedDraft;
  assert.ok(parent);
  assert.equal(info.selectionView, parent);
  assert.deepEqual(info.selection, snapshot.selection);
  assert.equal((await call('studio_link')).sharedDraft, parent);
  assert.doesNotMatch(JSON.stringify(info), /confidential/);
  assert.equal((await call('inspect_show', { id: parent })).rig.fixtures, 2);
  const target = { fixture: 2, time: 1.25, attr: 'level' };
  await call('explain_output', target, /fixture/i);
  const trace = await call('explain_output', { ...target, id: parent });
  assert.equal(trace.view, parent);
  assert.equal(trace.fixture, 2);
  assert.doesNotMatch(JSON.stringify(trace), /confidential/);
  await call('discard_draft', { id: parent }, /operator/i);
  await call('send_to_studio', { revision, ids: [parent] }, /new draft/i);
  const line = 'fixtures 2 name Key';
  const child = await call('propose_edit', { revision, name: 'Two lights', parent, lines: [line] });
  assert.equal(child.sharedSteps, human.length);
  assert.deepEqual(child.lines, [line]);
  const grandchild = await call('propose_edit', { revision, name: 'Dimmer', parent: child.id, lines: ['master 50%'] });
  assert.deepEqual(grandchild.lines, [line, 'master 50%']);
  for (const id of [parent, child.id, grandchild.id]) {
    const changes = await call('review_changes', { id, count: 25 });
    assert.doesNotMatch(JSON.stringify(changes), /confidential/);
    assert.equal(changes.draft.sharedSteps, human.length);
  }
  const sourceOnly = await call('propose_edit', { revision, name: 'Single light', lines: ['master 73%'] });
  assert.equal((await call('inspect_show', { id: sourceOnly.id })).rig.fixtures, 1);
  assert.equal(sourceOnly.sharedSteps, undefined);
  const send = { revision, ids: [child.id, grandchild.id, sourceOnly.id] };
  for (const extra of [{ apply: true }, { file: 'x' }, { key: 'x' }])
    await call('send_to_studio', { ...send, ...extra }, /invalid/i);
  await call('send_to_studio', { revision, ids: [child.id, child.id] }, /once/i);
  assert.deepEqual(await tab('poll'), {});
  const receipt = await call('send_to_studio', send);
  assert.deepEqual(receipt.names, ['Two lights', 'Dimmer', 'Single light']);
  assert.equal(receipt.state, 'queued');
  assert.equal(receipt.revision, revision);
  assert.doesNotMatch(JSON.stringify(receipt), /confidential|packet/);
  await call('send_to_studio', send, /wait for studio/i);
  const { delivery } = await tab('poll');
  assert.equal(delivery.id, receipt.id);
  const source = await transferSource(s);
  const entries = importVersions(delivery.packet, source);
  const [{ draft: prior }] = importVersions(snapshot.versions, source);
  const offers = await readOffers(s, undefined, source, delivery.packet, prior, new AbortController().signal);
  assert.deepEqual(offers.map(item => item.kind), ['extended', 'extended', 'alternative']);
  assert.deepEqual(entries.map(v => v.name), receipt.names);
  assert.equal(entries[0].draft.text, [...human, line].join('\n'));
  assert.equal(entries[1].draft.text, [...human, line, 'master 50%'].join('\n'));
  assert.equal(entries[2].draft.text, 'master 73%');
  const replay = buildPlan(s, entries[0].draft.pos, entries[0].draft.text, undefined, snapshot.portable);
  const rig = await call('inspect_fixtures', { id: child.id });
  assert.equal(rig.fixtures[1].id, replay.show.fixtures[1].id);
  assert.equal(rig.fixtures[1].name, 'Key');
  await tab('ack', { id: receipt.id, state: 'received' });
  const state = await call('studio_link');
  assert.deepEqual(state.lastDelivery, { id: receipt.id, state: 'received' });
  assert.equal(state.pending, true);
  await call('send_to_studio', send, /wait for studio/i);
  await tab('ack', { id: receipt.id, state: 'previewed' });
  assert.equal((await call('studio_link')).pending, false);
  assert.equal((await call('inspect_show')).rig.fixtures, 1);
});

test('linked Director map governs source identity, musical evidence, shared and proposed scores', async t => {
  const { call, pair } = await connect(t);
  const tab = await pair();
  const base = createShow('strip120');
  const analysis = {
    moments: base.cues.map(({ time }, i) => ({ time, scene: i ? 'drop' : 'intro',
      energy: .76, bass: .54, brightness: .2, confidence: .89, motif: i, phrase: 0, reason: 'private reason' })),
    profile: { low: .6, air: .45, tone: .3, attacks: .4, pitch: 4 },
  };
  const map = readLinkAnalysis(analysis, base);
  // Modern tabs explicitly bind their map even when no hits or stems exist.
  analysis.score = (await transferSource(base, map)).score;
  const prefix = 'rescore nocturne';
  const snapshot = await capture(base, [prefix], 1, analysis);
  const altered = structuredClone(analysis);
  altered.moments[0].energy = .11;
  for (const bad of [undefined, altered, { ...analysis, profile: { ...analysis.profile, pitch: 13 } },
    { ...analysis, hits: [] }, { ...analysis, study: {} }])
    await tab('share', { snapshot: { ...snapshot, analysis: bad } }, 400);

  const { revision } = await tab('share', { snapshot });
  const info = await call('inspect_show');
  assert.equal(info.analysisSections, base.cues.length);
  const { rows } = await call('inspect_production', { section: 'music' });
  assert.equal(rows[0].source, 'Studio analysis + estimates');
  assert.equal(rows[0].sceneAtStart, 'intro');
  assert.deepEqual([rows[0].energy, rows[0].bass, rows[0].air, rows[1].repeatOf], [76, 54, 20, 1]);
  assert.deepEqual(info.timeline[0].music, rows[0]);
  assert.doesNotMatch(JSON.stringify({ info, rows }), /private reason|motif|profile":/);

  const pos = { cue: 0, layer: 0, fixture: 0 };
  const shared = await call('inspect_cue', { id: info.sharedDraft, cue: 1 });
  const rescoredMusic = await call('inspect_production', { id: info.sharedDraft, section: 'music' });
  assert.deepEqual(shared.music, rescoredMusic.rows[0]);
  assert.equal(shared.music.energy, rows[0].energy);
  // Rescore creates new layers with fresh UUIDs. Compare their actual programming.
  const programmed = layers => layers.map(({ id, ...layer }) => layer);
  const layers = source => programmed(JSON.parse(JSON.stringify(agentCue(
    buildPlan(base, pos, prefix, source, snapshot.portable).show, 1).layers)));
  assert.deepEqual(programmed(shared.layers), layers(map));
  assert.notDeepEqual(programmed(shared.layers), layers(undefined));
  const moved = await call('propose_edit', { revision, parent: info.sharedDraft,
    name: 'Move', lines: ['cue 2 shift -0.25'] });
  assert.equal((await call('inspect_cue', { id: moved.id, cue: 2 })).music.source, 'Cue estimate');

  const next = await call('propose_edit', { revision, parent: info.sharedDraft,
    name: 'New direction', lines: ['rescore prism', 'fx score club'] });
  assert.match(next.steps[0].detail, /Analyzed song/);
  const restyled = await call('propose_edit', { revision, parent: next.id, name: 'Festival', style: 'festival' });
  assert.doesNotMatch(JSON.stringify({ shared, next, restyled }), /private reason/);
  await call('send_to_studio', { revision, ids: [restyled.id] });
  const { delivery } = await tab('poll');
  const wrong = await transferSource(base);
  assert.throws(() => importVersions(delivery.packet, wrong), /matching analysis/i);
  const [{ draft }] = importVersions(delivery.packet, await transferSource(base, map));
  const reviewed = buildPlan(base, draft.pos, draft.text, map, snapshot.portable);
  const actual = await call('inspect_cue', { id: restyled.id, cue: 2 });
  const expected = JSON.parse(JSON.stringify(agentCue(reviewed.show, 2)));
  assert.deepEqual(programmed(actual.layers), programmed(expected.layers));
  assert.deepEqual(actual.simulatedEffects, expected.simulatedEffects);
  assert.deepEqual(actual.arc, expected.arc);
});

test('a linked artist is opt-in per share, reviewed as ordinary commands and cleared on refresh', async t => {
  const { call, pair } = await connect(t);
  const tab = await pair();
  const base = createShow('strip120');
  base.name = 'Private artist name';
  const snapshot = await capture(base);
  const first = await tab('share', { snapshot });
  const none = { shared: false, examples: 0 };
  assert.deepEqual((await call('inspect_show')).artist, none);
  const request = { revision: first.revision, name: 'Opening', useShared: true, cues: [1] };
  await call('propose_artist', request, /artist|profile|shared/i);
  const edit = await call('propose_edit', { revision: first.revision, name: 'Correction',
    lines: ['cue 1 arc jade level 88'] });
  const { profile } = await call('capture_artist', {
    revision: first.revision, id: edit.id, approved: true, cues: [1],
  });
  assert.deepEqual(profile.samples[0].edits, { palette: 'jade', level: -12 });
  assert.doesNotMatch(JSON.stringify(profile), /Private artist name/);
  await call('propose_artist', request, /artist|profile|shared/i);
  for (const bad of [
    { ...profile, name: base.name }, { ...profile, samples: [] },
    { ...profile, samples: [{ ...profile.samples[0], edits: { effect: 'fog' } }] },
  ]) await tab('share', { snapshot: { ...snapshot, artist: bad } }, 400);
  assert.equal((await call('inspect_show')).revision, first.revision);
  const { revision } = await tab('share', { snapshot: { ...snapshot, artist: profile } });
  const info = await call('inspect_show');
  assert.deepEqual(info.artist, { shared: true, examples: 1 });
  assert.deepEqual(info.drafts, []);
  await call('propose_artist', request, /revision/i);
  await call('propose_artist', { ...request, revision, profile }, /profile|artist|shared|one/i);
  const chosen = await call('propose_artist', { ...request, revision });
  assert.deepEqual(chosen.changes.map(c => [c.cue, c.field, c.strength]), [[1, 'level', 100], [1, 'palette', 100]]);
  const { id } = chosen.proposal;
  assert.deepEqual(await tab('poll'), {});
  await call('send_to_studio', { revision, ids: [id] });
  const { delivery } = await tab('poll');
  assert.doesNotMatch(JSON.stringify(delivery.packet), /open-ambilight\/artist|Private artist name/);
  const [{ draft }] = importVersions(delivery.packet, await transferSource(base));
  const played = buildPlan(base, draft.pos, draft.text, undefined, snapshot.portable).show;
  assert.equal(played.cues[0].arc.palette, 'jade');
  assert.equal(played.cues[0].arc.level, 88);
  assert.match(played.cues[0].arc.reason, /^Artist direction/);
  assert.equal(base.cues[0].arc, undefined);
  const fresh = await tab('share', { snapshot });
  assert.notEqual(fresh.revision, revision);
  assert.deepEqual((await call('inspect_show')).artist, none);
  await call('propose_artist', { ...request, revision: fresh.revision }, /artist|profile|shared/i);
  await call('inspect_show', { id }, /unknown/i);
  assert.deepEqual(await tab('poll'), {});
});

test('linked Nightfall transfers pixel and optical preferences while keeping the operator wheel and cue-only boundary', async t => {
  const { call, pair } = await connect(t);
  const tab = await pair();
  const base = nightfallShowcase();
  const initial = await tab('share', { snapshot: await capture(base) });
  const scope = { lighting: false, surface: 'matrix', optics: true };
  const { id: edit } = await call('propose_edit', {
    revision: initial.revision, name: 'Shared example', lines: ['cue 7 design matrix pattern orbit backing jade pixels 61 optic fan'],
  });
  const { profile } = await call('capture_artist', {
    revision: initial.revision, ...scope, id: edit, approved: true, cues: [7],
  });
  assert.deepEqual(profile.samples[0].edits, { pattern: 'orbit', backing: 'jade', pixelLevel: -14, optic: 'fan' });

  const prefix = ['cue 1 note Private rehearsal', 'cue 23 fixture 1 fixedgobo 1 only',
    'cue 23 pixels matrix ripple rose speed -50 level 70 detail 5 response 35'];
  const snapshot = await capture(base, prefix);
  const { revision } = await tab('share', { snapshot: { ...snapshot, artist: profile } });
  const { sharedDraft: parent } = await call('inspect_show');
  assert.ok(parent);
  const ask = { revision, parent, useShared: true, cues: [23], ...scope };
  const optics = await call('propose_artist', { ...ask, name: 'Preserve video' });
  assert.deepEqual(optics.changes.map(c => c.field), ['optic']);
  const current = await call('inspect_cue', { id: parent, cue: 23 });
  const kept = await call('inspect_cue', { id: optics.proposal.id, cue: 23 });
  assert.deepEqual(kept.pixelTracks, current.pixelTracks);
  const blocked = await call('propose_edit', { revision, parent, name: 'Lock successor', lines: ['cue 24 arc lock'] });
  const noRestore = await call('propose_artist', { ...ask, parent: blocked.id, name: 'Require restore' });
  assert.equal(noRestore.proposal, null);
  assert.equal(noRestore.skipped[0].cue, 23);
  assert.match(noRestore.skipped[0].reason, /restore|writable|boundary/i);
  const both = await call('propose_artist', { ...ask, replacePixels: true, name: 'Orbit and prism' });
  assert.deepEqual(both.changes.map(c => c.field).sort(), ['backing','optic','pattern','pixelLevel']);
  assert.equal(both.optics[0].applied, 167);
  assert.equal(both.optics[0].kept, 1);
  assert.equal(both.optics[0].restore, 24);
  assert.doesNotMatch(JSON.stringify(both), /Private rehearsal/);
  const offerId = both.proposal.id;
  assert.equal(both.proposal.sharedSteps, prefix.length);
  const proposal = await call('inspect_cue', { id: offerId, cue: 23 });
  const next = await call('inspect_cue', { id: offerId, cue: 24 });
  assert.deepEqual(proposal.arc, current.arc);
  assert.deepEqual(proposal.pixelTracks[0], { ...current.pixelTracks[0], pattern: 'orbit', palette: 'jade', level: 56 });
  assert.deepEqual(proposal.pixelTracks.slice(1), current.pixelTracks.slice(1));
  assert.deepEqual(proposal.simulatedEffects, current.simulatedEffects);
  assert.deepEqual(await tab('poll'), {});
  await call('send_to_studio', { revision, ids: [offerId] });
  const { delivery } = await tab('poll');
  assert.doesNotMatch(delivery.packet, /open-ambilight\/artist/);
  const source = await transferSource(base);
  const [{ draft: prior }] = importVersions(snapshot.versions, source);
  const [offer] = await readOffers(base, undefined, source, delivery.packet, prior, new AbortController().signal);
  assert.equal(offer.kind, 'extended');
  const original = replayOffer(base, undefined, source, prior).show;
  const approved = replayOffer(base, undefined, source, offer.draft).show;
  assert.deepEqual(approved.fixtures, original.fixtures);
  assert.deepEqual(approved.effects, original.effects);
  assert.deepEqual(approved.executors, original.executors);
  assert.deepEqual(approved.cues.slice(0,22), original.cues.slice(0,22));
  assert.deepEqual(approved.cues.slice(24), original.cues.slice(24));
  assert.match(approved.cues[22].arc.reason, /^Artist direction/);
  assert.deepEqual(approved.cues[23].arc, original.cues[23].arc);
  assert.deepEqual(proposal, { ...JSON.parse(JSON.stringify(agentCue(approved, 23))), personalized: true });
  assert.deepEqual(next, { ...JSON.parse(JSON.stringify(agentCue(approved, 24))), personalized: false });
  const [first, second] = approved.fixtures;
  assert.deepEqual(approved.cues[22].tracking[first.id], original.cues[22].tracking[first.id]);
  assert.deepEqual(approved.cues[23].tracking[first.id], original.cues[23].tracking[first.id]);
  assert.equal(approved.cues[22].tracking[second.id].prism2.kind, 'move');
  assert.equal(approved.cues[23].tracking[second.id].prism2.kind, 'restore');
  const fresh = await tab('share', { snapshot });
  await call('propose_artist', { ...ask, revision: fresh.revision, name: 'Revoked' }, /artist|profile|shared/i);
  assert.deepEqual(await tab('poll'), {});
});

test('linked design proposals preserve an edited strip, require replacement opt-in and respect pins and banks', async t => {
  const { call, pair } = await connect(t);
  const tab = await pair();
  const base = createShow('strip120');
  const existing = { target: 'strip', pattern: 'ripple', palette: 'rose', level: 70, speed: -50, detail: 5, response: 35 };
  base.cues[0].pixels = { ...existing };
  const initial = await tab('share', { snapshot: await capture(base) });
  const lines = ['cue 1 design strip replace pattern orbit backing jade pixels 61'];
  const human = await call('propose_edit', { revision: initial.revision, name: 'Strip correction', lines });
  const approved = { revision: initial.revision, id: human.id, approved: true, cues: [1] };
  assert.equal((await call('capture_artist', approved)).profile, null);
  const { profile } = await call('capture_artist', { ...approved, surface: 'strip', lighting: false });
  assert.equal(profile.samples[0].surface, 'strip');
  assert.deepEqual(profile.samples[0].edits, { pattern: 'orbit', backing: 'jade', pixelLevel: -9 });

  const prefix = ['cue 1 pixels strip speed 84', 'cue 1 note Confidential operator note'];
  const snapshot = await capture(base, prefix);
  const { revision } = await tab('share', { snapshot: { ...snapshot, artist: profile } });
  const { sharedDraft: parent } = await call('inspect_show');
  assert.ok(parent);
  const ask = { revision, name: 'Keep tempo', useShared: true, cues: [1], parent, surface: 'strip', lighting: false };
  const withheld = await call('propose_artist', ask);
  assert.equal(withheld.proposal, null);
  assert.equal((await call('inspect_show')).drafts.length, 1);
  const proposed = await call('propose_artist', { ...ask, replacePixels: true });
  const { id } = proposed.proposal;
  assert.deepEqual(proposed.changes.map(c => c.field).sort(), ['backing','pattern','pixelLevel']);
  assert.equal(proposed.proposal.sharedSteps, prefix.length);
  assert.doesNotMatch(JSON.stringify(proposed), /Confidential operator note/);
  const expected = { ...existing, pattern: 'orbit', palette: 'jade', level: 61, speed: 84 };
  const preview = await call('inspect_cue', { id, cue: 1 });
  assert.deepEqual(preview.pixelTracks, [expected]);
  assert.deepEqual((await call('inspect_cue', { id: parent, cue: 1 })).pixelTracks, [{ ...existing, speed: 84 }]);
  assert.deepEqual((await call('inspect_cue', { cue: 1 })).pixelTracks, [existing]);
  assert.deepEqual(await tab('poll'), {});
  await call('send_to_studio', { revision, ids: [id] });
  const { delivery } = await tab('poll');
  assert.doesNotMatch(delivery.packet, /open-ambilight\/artist/);
  const source = await transferSource(base);
  const [{ draft: prior }] = importVersions(snapshot.versions, source);
  const [offer] = await readOffers(base, undefined, source, delivery.packet, prior, new AbortController().signal);
  assert.equal(offer.kind, 'extended');
  const local = replayOffer(base, undefined, source, offer.draft).show;
  assert.deepEqual(local.cues[0].pixels, expected);
  assert.equal(local.cues[0].notes, 'Confidential operator note');
  assert.deepEqual(local.fixtures, base.fixtures);
  assert.deepEqual(local.cues.slice(1), base.cues.slice(1));
  assert.deepEqual(base.cues[0].pixels, existing);

  // Neither changing snapshots nor an explicit replacement grants ownership
  // of a protected surface or a bank that covers every enabled pixel.
  for (const protectedCue of [
    { program: { pinned: ['pixels'] } },
    { program: { fields: { pixels: 'operator' } } },
    { pixels: { ...existing, target: 'strip-center' } },
    { pixels: { ...existing, level: 0 } },
  ]) {
    const changed = structuredClone(base);
    Object.assign(changed.cues[0], protectedCue);
    const fresh = await tab('share', { snapshot: { ...await capture(changed), artist: profile } });
    const result = await call('propose_artist', {
      ...ask, parent: undefined, revision: fresh.revision, replacePixels: true,
    });
    assert.equal(result.proposal, null);
    assert.equal(result.skipped[0].cue, 1);
    assert.deepEqual((await call('inspect_show')).drafts, []);
    assert.deepEqual((await call('inspect_cue', { cue: 1 })).pixelTracks, [changed.cues[0].pixels]);
    assert.deepEqual(await tab('poll'), {});
  }
});

test('a Studio artist order binds the working draft and blocks every broader proposal path', async t => {
  const { call, pair, client } = await connect(t, '--render');
  const tab = await pair();
  const base = nightfallShowcase();
  const initial = await tab('share', { snapshot: await capture(base) });
  const { id: correction } = await call('propose_edit', {
    revision: initial.revision, name: 'Correction', lines: [
      'cue 7 arc echo orchid level 85 motion 80 width 70',
      'cue 7 design matrix pattern orbit backing jade pixels 61 optic fan',
    ],
  });
  const { profile } = await call('capture_artist', { revision: initial.revision, id: correction,
    approved: true, optics: true, surface: 'matrix', cues: [7] });
  assert.equal(Object.keys(profile.samples[0].edits).length, 9);
  const prefix = ['cue 1 note Private rehearsal', 'cue 12 arc lock', 'cue 23 fixture 1 fixedgobo 1 only'];
  const snapshot = await capture(base, prefix);
  const artistOrder = { cues: [12,23], fields: ['pattern','optic'], surface: 'matrix', replacePixels: false };
  const restricted = { ...snapshot, artist: profile, artistOrder };
  const { revision } = await tab('share', { snapshot: restricted });
  const info = await call('inspect_show');
  const parent = info.sharedDraft;
  assert.ok(parent);
  assert.deepEqual(info.artistOrder, artistOrder);
  assert.deepEqual((await call('studio_link')).artistOrder, artistOrder);
  assert.match(info.guide, /propose_artist.*useShared=true/);
  assert.match(info.guide, /Cues 12, 23.*Pattern.*Optics.*Matrix.*Keep programmed pixels/);
  assert.match(info.guide, /1 to 48 characters/);
  const caps = await client.readResource({ uri:'ambilight://studio/capabilities' });
  assert.match(JSON.parse(caps.contents[0].text).artistOrder, /inspect_show.*artistOrder/);
  const prompt = await client.getPrompt({ name:'reuse_artist', arguments:{ brief:'The selected controls' } });
  assert.match(prompt.messages[0].content.text, /artistOrder.*propose_artist.*useShared=true/);
  const checkBrief = brief => call('check_artist_brief',{revision,brief});
  const approved = await checkBrief('Use the wall pattern and prism for cues 12 and 23 only. Keep lighting.');
  assert.equal(approved.status,'review');
  assert.deepEqual(approved.cues,[12,23]);
  for (const brief of ['Every cue should turn white', 'Change the master for cues 12, 23',
    'Use the prism for cue 12 alone', 'Overwrite the wall on cues 12, 23',
    'Change the strip at cues 12 and 23', 'No optics on cues 12 and 23'])
    assert.notEqual((await checkBrief(brief)).status,'review',brief);
  await call('check_artist_brief',{revision:'0'.repeat(64),brief:'Cue 7'},/revision/i);
  const preflight = await client.getPrompt({ name:'review_artist_brief', arguments:{revision, brief:'Only touch cue 25'} });
  const check = preflight.messages[0].content.text;
  assert.match(check,/Authorized cue numbers: 12, 23/);
  assert.match(check,/Authorized controls: pattern, optic/);
  assert.match(check,/matrix.*forbidden/);
  assert.match(check,/Only touch cue 25/);
  assert.doesNotMatch(check,/Private rehearsal|cue 12 arc lock|open-ambilight/);
  await assert.rejects(client.getPrompt({name:'review_artist_brief',arguments:{revision:'0'.repeat(64),brief:'Cue 23'}}));
  const args = { revision, name: 'Director choice' };
  const blocked = /Studio fixed.*useShared/i;
  // Even matching overrides must be omitted. Only the actual shared snapshot
  // can select the cues, profile, surface, parent and replacement permission.
  for (const attempt of [
    {}, { profile }, { profile, useShared:true }, { parent, useShared:true }, { parent:correction, useShared:true },
    ...[{ lighting:false },{ surface:'matrix' },{ optics:true },{ replacePixels:true },{ cues:[23] },
      { cues:[1] }].map(extra => ({ useShared:true, ...extra })),
  ]) await call('propose_artist', { ...args, ...attempt }, blocked);
  await call('capture_artist', { revision, approved:true, id:parent, cues:[1] }, blocked);
  await call('propose_edit', { ...args, parent, lines:['cue 23 design artist matrix pattern orbit optic fan'] }, blocked);
  await call('propose_edit', { ...args, style:'festival' }, blocked);
  await call('propose_substitution', { ...args, selection:'1', key:'rivale-42', time:3 }, blocked);
  await call('propose_optics', { ...args, cue:23, fixture:2, wheels:[{key:'prism2',slot:'1'}] }, blocked);
  await call('propose_look', { ...args, goals:[{cue:23,delta:4}] }, blocked);
  await call('propose_color', { ...args, cue:23, intent:'warmer' }, blocked);
  await call('send_to_studio', { revision, ids:[parent] }, /new draft/i);
  await call('discard_draft', { id:parent }, /operator/i);
  assert.equal((await call('inspect_show')).drafts.length,1);
  assert.deepEqual(await tab('poll'),{});
  const request = { ...args, useShared:true };
  const result = await call('propose_artist', request);
  assert.deepEqual(result.artistOrder,artistOrder);
  assert.deepEqual(result.changes.map(c=>[c.cue,c.field]), [[23,'pattern'],[23,'optic']]);
  assert.deepEqual(result.skipped.map(c=>c.cue), [12]);
  assert.deepEqual(result.optics.map(r=>[r.applied,r.kept,r.restore]), [[167,1,24]]);
  const { id, lines, sharedSteps } = result.proposal;
  assert.equal(sharedSteps,prefix.length);
  assert.deepEqual(lines,['cue 23 design artist matrix pattern orbit optic fan']);
  await call('propose_artist', { ...request, name:'Further', parent:id }, blocked);
  const checked = await call('review_changes', { id });
  assert.deepEqual(checked.draft.lines,lines);
  assert.doesNotMatch(JSON.stringify({info,result,checked}), /Private rehearsal|open-ambilight\/artist|cue 12 arc lock/);
  const current = await call('inspect_cue',{ id:parent, cue:23 });
  const next = await call('inspect_cue',{ id, cue:23 });
  assert.deepEqual(next.arc,current.arc);
  assert.equal(next.pixelTracks[0].pattern,'orbit');
  assert.equal(next.pixelTracks[0].level,75);
  assert.equal(next.pixelTracks[0].palette,'source');
  const sample = await call('compare_output',{ id, against:parent, times:[119,121,129] });
  assert.deepEqual(sample.samples.map(r=>r.changed>0), [false,true,false]);
  const copy = await call('propose_artist',{ ...request, name:'Same controls' });
  await call('send_to_studio',{ revision, ids:[id,copy.proposal.id] },/exactly one artist/);
  assert.deepEqual(await tab('poll'),{});
  await call('send_to_studio',{ revision, ids:[id] });
  const { delivery } = await tab('poll');
  const source = await transferSource(base);
  const [{ draft }] = importVersions(delivery.packet,source);
  assert.equal(draft.text,[...prefix,...lines].join('\n'));
  assert.equal(draft.focus,undefined);
  const edited = replayOffer(base,undefined,source,draft).show;
  assert.equal(edited.cues[0].notes,'Private rehearsal');
  assert.equal(edited.cues[11].arc.locked,true);
  const renewed = await tab('share',{ snapshot });
  assert.equal((await call('inspect_show')).artistOrder,undefined);
  assert.deepEqual(await tab('poll'),{});
  await call('propose_artist',request,/revision/i);
  await call('inspect_show',{id},/unknown/i);
  await call('send_to_studio',{revision:renewed.revision,ids:[id]},/unknown/i);
  await call('propose_edit',{ ...args, revision:renewed.revision, lines:['master 50%'] });
});

test('a Studio artist order validates its visible timeline, anchors source-only drafts and honors replacement consent', async t => {
  const { call, pair } = await connect(t);
  const tab = await pair();
  const base = createShow('strip120');
  base.cues[0].pixels = { target:'strip', pattern:'ripple', palette:'rose', level:70, speed:-50, detail:5, response:35 };
  const snapshot = await capture(base);
  snapshot.selection = { cue:2, layer:1, fixture:null, time:base.cues[1].time+.25 };
  const initial = await tab('share',{ snapshot });
  const { id } = await call('propose_edit',{ revision:initial.revision, name:'Example',
    lines:['cue 1 design strip replace pattern orbit backing jade pixels 61'] });
  const { profile } = await call('capture_artist',{ revision:initial.revision, id, approved:true,
    cues:[1], surface:'strip', lighting:false });
  const artistOrder = { cues:[1], fields:['backing'], surface:'strip', replacePixels:false };
  const restricted = { ...snapshot, artist:profile, artistOrder };
  const noReplace = await tab('share',{ snapshot:restricted });
  const args = { useShared:true, name:'Only backing' };
  const blocked = await call('propose_artist',{ ...args, revision:noReplace.revision });
  assert.equal(blocked.proposal,null);
  assert.deepEqual((await call('inspect_show')).drafts,[]);
  await tab('share',{ snapshot:{ ...snapshot, artistOrder } },400);
  // A raw source cue number is no longer valid if the operator removed a cue.
  const last = base.cues.length;
  const trimmed = await capture(base,['cue 2 remove']);
  await tab('share',{ snapshot:{...trimmed,artist:profile,artistOrder:{...artistOrder,cues:[last]}} },400);
  for (const overrides of [
    { fields:[] }, { fields:['optic'] }, { fields:['backing','backing'] }, { fields:['dimmer'] },
    { cues:[0] }, { cues:[1,1] }, { surface:'wall' }, { replacePixels:1 }, { fields:['palette'],surface:undefined,replacePixels:true },
  ]) await tab('share',{ snapshot:{ ...restricted, artistOrder:{ ...artistOrder,...overrides } } },400);
  assert.equal((await call('inspect_show')).revision,noReplace.revision);
  const { revision } = await tab('share',{ snapshot:{ ...restricted, artistOrder:{ ...artistOrder,replacePixels:true } } });
  await call('propose_artist',{ ...args, revision:noReplace.revision },/revision/i);
  const choice = await call('propose_artist',{ ...args,revision });
  assert.deepEqual(choice.changes.map(c=>[c.cue,c.field,c.after]),[[1,'backing','jade']]);
  const active = choice.proposal.id;
  const frame = await call('rehearse_output',{ id:active, at:1, scope:'frame' });
  assert.equal(frame.history.frames,1);
  assert.equal(frame.outcome,'changed');
  await call('send_to_studio',{ revision, ids:[active] });
  const { delivery } = await tab('poll');
  const [{draft}] = importVersions(delivery.packet,await transferSource(base));
  assert.deepEqual(draft.pos,{ cue:1,layer:0,fixture:-1 });
  assert.equal(draft.focus,undefined);
  const reviewed = replayOffer(base,undefined,await transferSource(base),draft).show;
  assert.deepEqual(reviewed.cues[0].pixels,{ ...base.cues[0].pixels,palette:'jade' });
  assert.deepEqual(reviewed.cues.slice(1),base.cues.slice(1));
});

test('every successful share rotates revision and discards old offers, including identical snapshots', async t => {
  const { call, pair, client } = await connect(t);
  const tab = await pair();
  const base = nightfallShowcase();
  const snapshot = await capture(base);
  const { revision } = await tab('share', { snapshot });
  const info = await call('inspect_show');
  assert.equal(info.rig.fixtures, 400);
  assert.equal(info.patch.universes, 101);
  const args = { revision, name: 'Orbit', cue: 7, fixture: 1, through: 4,
    wheels: [{ key: 'indexedGobo', slot: '3', direction: 'forward', amount: 35 }] };
  const { draft, samples } = await call('propose_optics', args);
  assert.deepEqual(samples.map(x => x.changedBytes), [12, 0]);
  const { id } = draft;
  const check = await call('compare_output', { id, times: [30,31,39] });
  assert.deepEqual(check.samples.map(x => x.changed), [0,12,0]);
  const offer = await call('send_to_studio', { revision, ids: [id] });
  const bad = { ...snapshot, versions: (await capture(createShow('strip120'), ['master 50%'])).versions };
  await tab('share', { snapshot: bad }, 400);
  assert.equal((await call('inspect_show')).revision, revision);
  assert.equal((await call('studio_link')).lastDelivery.id, offer.id);
  // A new share while the 400-fixture rehearsal is running must retire
  // the job, even when the new show has identical content.
  let notify;
  const started = new Promise(resolve => { notify = resolve; });
  const pending = client.callTool({ name: 'rehearse_output', arguments: { id, scope: 'show' } },
    undefined, { onprogress: notify, timeout: 30000 });
  const tick = await Promise.race([started, pending]);
  assert.ok(tick.total > 7000 && tick.progress < tick.total, 'A full trace should report progress');
  const fresh = await tab('share', { snapshot });
  const expired = await pending;
  assert.equal(expired.isError, true);
  assert.match(expired.content[0].text, /new revision|pair studio/i);
  assert.notEqual(fresh.revision, revision);
  assert.deepEqual((await call('inspect_show')).drafts, []);
  assert.deepEqual(await tab('poll'), {});
  await tab('ack', { id: offer.id, state: 'received' }, 409);
  await call('propose_optics', args, /revision/i);
  await call('send_to_studio', { revision, ids: [id] }, /revision/i);
  await call('send_to_studio', { ...fresh, ids: [id] }, /unknown/i);
  await call('inspect_show', { id }, /unknown/i);
  await call('explain_output', { id, fixture: 1, time: 31, attr: 'indexedGobo' }, /unknown/i);
  const strip = await capture(createShow('strip120'));
  await tab('share', { snapshot: strip });
  assert.equal((await call('inspect_show')).rig.fixtures, 1);
  await tab('disconnect');
  await call('inspect_show', {}, /pair studio/i);
});

test('late asynchronous fit cannot attach a draft to a different snapshot', async () => {
  const snapshot = await capture(createShow('strip120'));
  let current;
  const session = await openSession({ snapshot, assertLinked() {
    if (current !== session) throw Error('Lease expired.');
  } });
  current = session;
  const { finish } = session.startLook({ revision: session.revision, name: 'Tomorrow',
    goals: [{ cue: 2, delta: 1 }], cameras: ['front'], wall: 'show' });
  current = undefined;
  assert.throws(() => finish({ audio: 'neutral', solutions: [] }), /expired/);
  assert.throws(() => session.renderInput({ times: [2], camera: 'front' }), /expired/);
  assert.throws(() => session.studioReview({ revision: session.revision, ids: [] }), /expired/);
  assert.throws(() => session.propose({ revision: session.revision, name: 'Late', lines: ['master 27%'] }), /expired/);
});

test('in-process session refuses a private single-style rescore and replays it with the exact shared analysis', async () => {
  const base = nightfallShowcase();
  const map = structuredClone(recordingMap());
  map.hits = map.hits.filter(h => h.time < 25 || h.time > 45);
  const position = { cue: 0, layer: 0, fixture: 0 };
  const state = { view: base, position, time: 1 };
  const session = snapshot => openSession({ snapshot, assertLinked() {} });
  const limited = await sharedScore(base, map, state);
  const restricted = await session(limited.payload);
  const propose = s => s.propose({ revision: s.revision, name: 'Whole song', lines: ['rescore velvet'] });
  assert.equal(restricted.context.sectionScoring, 'needs analysis');
  assert.throws(() => propose(restricted), /scoring analysis/i);
  const edit = restricted.propose({ revision: restricted.revision, name: 'Manual', lines: ['master 60%'] });
  assert.ok(edit.id);
  const { source, payload } = await sharedScore(base, map, state, undefined, true);
  const approved = await session(payload);
  const draft = propose(approved);
  const { packet } = approved.studioReview({ revision: approved.revision, ids: [draft.id] });
  assert.equal(JSON.parse(packet).score, source.score);
  assert.equal(importVersions(packet, source)[0].draft.text, 'rescore velvet');
  const different = await transferSource(base, recordingMap());
  assert.throws(() => importVersions(packet, different), /matching music/i);
});

test('linked section edits require the same attacks, instrument levels and musical clock', async t => {
  const { call, pair } = await connect(t);
  const tab = await pair();
  const base = nightfallShowcase();
  const map = structuredClone(recordingMap());
  const pos = { cue: 0, layer: 0, fixture: 0 };
  const state = { view: base, position: pos, time: 1 };
  const lines = ['rescore sections 6 keep 7 chrome ' + base.cues.length + ' keep'];
  const bundled = await sharedScore(base, map, state);
  assert.equal(bundled.payload.analysis.scoring, 'nightfall');
  await tab('share', { snapshot: bundled.payload });
  map.hits[0].strength *= .5;
  const limited = await sharedScore(base, map, state);
  assert.equal(limited.payload.analysis.scoring, 'private');
  const earlier = await tab('share', { snapshot: limited.payload });
  await call('propose_edit', { revision: earlier.revision, name: 'Only the drop', lines }, /scoring analysis/i);
  const { source, payload } = await sharedScore(base, map, state, undefined, true);
  const bad = structuredClone(payload);
  bad.analysis.scoring.hits[0][2] *= .5;
  await tab('share', { snapshot: bad }, 400);
  const { revision } = await tab('share', { snapshot: payload });
  const proposed = await call('propose_edit', { revision, name: 'Only the drop', lines });
  const result = await call('inspect_cue', { id: proposed.id, cue: 7 });
  await call('send_to_studio', { revision, ids: [proposed.id] });
  const { delivery } = await tab('poll');
  const [offer] = await readOffers(base, map, source, delivery.packet, undefined, new AbortController().signal);
  const replayed = replayOffer(base, map, source, offer.draft).show;
  assert.deepEqual(result.layers, JSON.parse(JSON.stringify(agentCue(replayed, 7).layers)));
  map.hits[0].time += .01;
  await assert.rejects(readOffers(base, map, source, delivery.packet, undefined, new AbortController().signal),
    /analysis changed/i);
});
