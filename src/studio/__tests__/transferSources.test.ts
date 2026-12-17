import { expect, it } from 'vitest';
import { attributeSource } from '../attributeSource';
import { cadChannelSource } from '../cadChannelSource';
import { cadModeImpact } from '../cadModeImpact';
import { applyCadRoutes } from '../cadRoute';
import { makeExecutor } from '../executorDesign';
import { validateShow, type Show } from '../model';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { sourceStack } from '../sourceStack';

const mode = (name: string) => factory.find(p => p.catalog === name)!;
const wash = 'rogue-r2x-wash-15';

function route(show: Show, from: number, to: number) {
  const original = show.fixtures[from];
  const replacement = applyPersonality(original, mode(wash));
  const span = { first: 1, attribute: 'fixedGobo', to: show.fixtures[to].id };
  applyCadRoutes(show, original.id, replacement, new Set([original.id]), [span, { ...span, playback: 7 }]);
  show.fixtures[from] = replacement;
}

function rig(name = 'Left') {
  const show = createShow('blank');
  show.fixtures = [name, 'Center', 'Right'].map((name, i) =>
    applyPersonality(fixture('moving_head', 'truss', 0.2 + i * 0.2, 0.3, 0.5,
      { id: 'f' + i, name, dmxChannel: 1 + i * 65 }), mode('rivale-65'), true));
  const x = { ...makeExecutor(7, show.cues.slice(0, 4)), trackingPriority: 50 };
  show.executors = [x];
  show.cues[0].callNumber = 1.5;
  for (const cues of [show.cues, x.steps]) {
    cues[0].tracking = { f0: { fixedGobo: { kind: 'block', owner: 'operator', value: 'rivale-65:2' } } };
    cues[2].tracking = { f0: { fixedGobo: { kind: 'move', owner: 'operator', value: null } } };
  }
  route(show, 0, 1);
  return show;
}

it('explains inherited transfers and protected releases after a second transfer and reload', () => {
  const s = rig();
  s.cues[0].tracking!.f1.fixedGobo!.value = 'rivale-65:1';
  route(s, 1, 2);
  const show = validateShow(JSON.parse(JSON.stringify(s)));
  const saved = structuredClone(show);
  const unit = show.fixtures[2];
  const trace = attributeSource(show, 1, unit, 'fixedGobo');
  expect(trace.source).toMatchObject({ index: 0, protected: true, value: 'rivale-65:1' });
  const steps = trace.transfers[0].steps;
  expect(steps.map(s => s.route)).toEqual([
    'Left · U1.035 → Center · U1.100', 'Center · U1.100 → Right · U1.165',
  ]);
  expect(steps[0].detail).toMatch(/Cue 1\.5.*Smoke rings/i);
  expect(steps[1].detail).toMatch(/Cue 1\.5.*Tunnel/i);
  const channels = cadChannelSource(show, { index: 1 }, 2, 34)[0].lines;
  expect(channels).toEqual(expect.arrayContaining(steps.flatMap(s => [s.route, s.detail])));
  const report = cadModeImpact(show, unit.id, 'rivale-42', new Map())!;
  expect(report.rows.find(r => r.kind === 'Tracking' && r.first === 1 && !r.playback)?.transfers).toEqual(steps);
  const explanation = sourceStack(show, 1, unit, 'fixedGobo', 0);
  expect(explanation.rows.filter(r => r.title.startsWith('Transfer')).map(r => r.detail))
    .toEqual(steps.map(s => s.route + ' · ' + s.detail));

  const release = attributeSource(show, 3, unit, 'fixedGobo');
  expect(release).toMatchObject({ protected: true, source: { index: 2, value: null }, effective: undefined });
  expect(release.transfers[0].steps).toHaveLength(2);
  expect(release.transfers[0].steps.every(s => s.detail.includes('Release'))).toBe(true);
  expect(attributeSource(show, 3, unit, 'indexedGobo').transfers).toEqual([]);
  expect(show).toEqual(saved);
});

it('keeps playback step history separate from the cue list and hides private names in explanations', () => {
  const show = rig('C:\\private\\mix.wav');
  const steps = show.executors![0].steps;
  const unit = show.fixtures[1];
  const trace = attributeSource({ cues: steps }, 3, unit, 'fixedGobo', true);
  expect(trace).toMatchObject({ title: 'Unclaimed', protected: true, source: { index: 2, value: null } });
  expect(trace.transfers[0].steps[0].detail).toMatch(/Playback 7.*Step 3.*Release/);
  const playback = cadChannelSource(show, { index: 1, slot: 7 }, 1, 34)[0].lines.join(' ');
  expect(playback).toMatch(/Transfer history.*Playback 7.*Step 1.*Smoke rings/);
  expect(playback).not.toContain('Cue 1.5');
  const rows = sourceStack(show, 1, unit, 'fixedGobo', 0);
  expect(JSON.stringify(rows)).not.toMatch(/private|\.wav/);
  expect(rows.rows.find(r => r.title.startsWith('Transfer'))?.detail)
    .toContain('[hidden] · U1.035 → Center · U1.100');
});
