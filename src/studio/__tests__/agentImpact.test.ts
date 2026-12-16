import { describe, expect, it } from 'vitest';
import { agentImpact } from '../agentImpact';
import { validateShow } from '../model';
import { productionNightfall } from '../nightfallRig';
import { recordingAnalysis, recordingHash, recordingLength } from '../nightfallRecording';
import { autoPatch } from '../patch';
import { createShow, fixture, makeLayer } from '../presets';
import { compareScoreSample } from '../scoreSample';

function score(...ids: string[]) {
  const show = createShow('blank');
  show.fixtures = autoPatch(ids.map(id => fixture('spot', 'truss', 0.5, 0.5, 0.5, { id })));
  show.master = show.levels.truss = 1;
  show.duration = 12;
  show.cues = ['#ff0000', '#0000ff'].map((color, i) => ({
    id: 'q' + i, callNumber: i ? 2.1 : 1, name: i ? 'Blue' : 'Red', notes: '',
    time: i * 4, fade: i * 2, focus: {},
    layers: [makeLayer({
      effect: 'solid', signal: 'off', level: 1, movement: 'hold', colors: [color, color, color],
    })],
  }));
  return validateShow(show);
}

describe('Agent impact on the encoded score', () => {
  it('seeks both clocks through a fade, preserves input and keeps global changes when focused by ID', () => {
    const a = score('first', 'second');
    const b = structuredClone(a);
    a.cues[1].time = 8;
    b.fixtures.reverse();
    b.cues[1].layers[0].zoom = 14;
    const original = structuredClone([a, b]);
    const report = agentImpact(a, b, [5, 4, 5], 2);
    expect(report.audio).toBe('neutral');
    expect(report.fixture).toEqual({ before: 2, after: 1 });
    const [middle, start, again] = report.samples;
    expect(middle).toMatchObject({
      time: 5, addresses: 6, changed: 4, differences: 4, detailDifferences: 2, omittedChannels: 0,
      before: { cue: 1, callNumber: 1, age: 5, affectedCount: 2, affectedFixtures: '1-2' },
      after: { cue: 2, callNumber: 2.1, age: 1, limits: [{ layer: 1, fixtures: '1-2' }] },
    });
    expect(middle.before.preview).toEqual({ fixtures: 2, lit: 2, meanPeakRGB: 255, meanRGB: [255, 0, 0] });
    expect(middle.after.preview.meanPeakRGB).toBe(128);
    expect(middle.channels[0]).toMatchObject({
      universe: 1, channel: 4, before: { fixture: 2, role: 'red', value: 255 },
      after: { fixture: 1, role: 'red', value: 128 },
    });
    expect(middle.channels.map(c => c.channel)).toEqual([4, 6, 5]);
    expect(start.differences).toBe(0);
    expect(start.channels).toHaveLength(3);
    expect(again).toEqual(middle);
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
    expect([a, b]).toEqual(original);
  });

  it('handles empty patches, released addresses and equal-byte replacements without phantom levels', () => {
    const a = score('lamp');
    const empty = score();
    const removed = agentImpact(a, empty, [0], 1);
    expect(removed.fixture?.after).toBeNull();
    expect(removed.samples[0]).toMatchObject({
      addresses: 3, differences: 3, changed: 0, released: 3,
      before: { affectedFixtures: '1' }, after: { affectedCount: 0 },
    });
    expect(removed.samples[0].channels.every(c => c.after === null)).toBe(true);
    expect(agentImpact(empty, a, [0]).samples[0]).toMatchObject({ added: 3, changed: 0 });
    const replacement = agentImpact(a, score('other'), [0]).samples[0];
    expect(replacement).toMatchObject({ differences: 3, changed: 0, reassigned: 3, remapped: 0 });
    expect(replacement.channels[0].status).toBe('Reassigned');
    const moved = score('lamp');
    moved.fixtures[0].dmxUniverse = 100;
    const repatched = agentImpact(a, moved, [0], 1).samples[0];
    expect(repatched).toMatchObject({ differences: 6, released: 3, added: 3, changed: 0, reassigned: 0 });
    expect(repatched.channels[3]).toMatchObject({ universe: 100, channel: 1, before: null });
    moved.fixtures[0].dmxUniverse = 1;
    moved.fixtures[0].profile = 'rgbw';
    expect(agentImpact(a, moved, [0]).samples[0]).toMatchObject({ remapped: 3, added: 1, differences: 4 });
  });

  it('keeps the selected LED cell visible across a universe boundary and omits project labels', () => {
    const a = score('lamp');
    const secret = 'C:/private/song.wav';
    a.fixtures = [fixture('strip', 'truss', 0.5, 0.5, 0.5, {
      id: secret, name: secret, ledCount: 2, dmxChannel: 509,
    })];
    a.cues[0].name = secret;
    const b = structuredClone(a);
    b.master = 0;
    const report = agentImpact(a, b, [0], 1);
    expect(report.samples[0].channels[1]).toMatchObject({
      universe: 2, channel: 1, before: { cell: 2, role: 'red', value: 255 }, after: { value: 0 },
    });
    expect(JSON.stringify(report)).not.toContain(secret);
  });

  it('rejects incorrect scopes and invalid nonempty patches before reporting', () => {
    const a = score('lamp');
    const b = score('lamp');
    b.duration = 9;
    for (const times of [[], Array(9).fill(0), [-1], [NaN], [Infinity], [8, 9]])
      expect(() => agentImpact(a, b, times)).toThrow(RangeError);
    for (const f of [0, 1.25, 2, NaN])
      expect(() => agentImpact(a, b, [1], f)).toThrow(/fixture/);
    b.fixtures.push({ ...b.fixtures[0], id: 'overlap' });
    expect(() => agentImpact(a, b, [1])).toThrow(/Overlap/);
  });

  it('never applies the stored music analysis to a different source or an unrelated duration', () => {
    const a = score('lamp');
    a.beatSha256 = recordingHash;
    a.duration = recordingLength;
    const b = structuredClone(a);
    b.beatSha256 = '0'.repeat(64);
    expect(agentImpact(a, b, [5]).audio).toBe('neutral');
    b.beatSha256 = recordingHash;
    b.duration -= 1;
    expect(agentImpact(a, b, [5]).audio).toBe('neutral');
  });

  it('distinguishes simulated audience motion from physical targets and preserves mapped pan bytes', () => {
    const a = score('lamp');
    a.fixtures = [fixture('moving_head', 'truss', 0.4, 0.2, 0.6, { id: 'lamp' })];
    const b = structuredClone(a);
    b.cues[0].layers[0].movement = 'canopy';
    const preview = agentImpact(a, b, [1]).samples[0];
    expect(preview.changed).toBe(0);
    expect(preview.after.limits.some(x => x.label.includes('preview only'))).toBe(true);
    b.cues[0].tracking = { lamp: { pan: { kind: 'move', owner: 'operator', value: 90 } } };
    const sample = agentImpact(a, b, [8]).samples[0];
    expect(sample.channels.map(c => [c.after?.role, c.after?.value])).toEqual([['pan', 191], ['panFine', 255]]);
  });

  it('matches Studio’s measured 400-fixture Nightfall sample and bounds the returned evidence', () => {
    const a = productionNightfall(false, 'redrocks');
    const b = structuredClone(a);
    b.master = 0;
    const time = 31.75;
    const reference = compareScoreSample(a, b, time, recordingAnalysis(time, 1), 'Measured');
    const report = agentImpact(a, b, [time]);
    const sample = report.samples[0];
    expect(report.audio).toBe('measured');
    expect(sample.addresses).toBe(40440);
    expect(sample.changed).toBe(reference.slots);
    expect(sample.after.affectedCount).toBe(reference.changed.size);
    expect(sample.channels).toHaveLength(32);
    expect(sample.omittedChannels).toBe(sample.changed - sample.channels.length);
    expect(JSON.stringify(report).length).toBeLessThan(16000);

    const c = structuredClone(a);
    c.cues[0].tracking ??= {};
    c.cues[0].tracking[c.fixtures[0].id] = {
      ...c.cues[0].tracking[c.fixtures[0].id], zoom: { kind: 'move', owner: 'operator', value: 28 },
    };
    const focused = agentImpact(a, c, [1], 1).samples[0];
    expect(focused.channels).toHaveLength(65);
    expect(focused.omittedChannels).toBe(0);
    expect(focused.channels.slice(0, 2).map(r => [r.channel, r.after?.role, r.after?.value]))
      .toEqual([[11, 'zoom', 128], [12, 'zoomFine', 0]]);
  });
});
