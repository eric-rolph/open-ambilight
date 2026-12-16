import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as silence } from '../../driver/audioReactive';
import { channelCsv, channelMatches, channelWord } from '../cadChannelReview';
import { cadChannel } from '../cadChannels';
import { ShowEngine } from '../engine';
import { type Fixture, validateShow } from '../model';
import { recordingAnalysis } from '../nightfallRecording';
import { productionNightfall } from '../nightfallRig';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { productionReview } from '../productionScore';
import { compareScoreSample, renderScoreSample, scoreLimits } from '../scoreSample';
import { touringModes } from '../touring';

function score(fixtures: Fixture[]) {
  const show = createShow('blank');
  show.fixtures = fixtures;
  show.master = show.levels.truss = 1;
  show.bpm = 120;
  show.duration = 12;
  show.cues = ['#ff0000', '#0000ff'].map((color, i) => ({
    id: 'cue' + i,
    name: i ? 'Blue' : 'Red',
    notes: '',
    callNumber: i ? 5.125 : 3.25,
    time: i * 4,
    fade: i ? 2 : 0,
    focus: {},
    layers: [makeLayer({
      effect: 'solid', level: 1, signal: 'off', movement: 'hold', colors: [color, color, color],
    })],
  }));
  return validateShow(show);
}

describe('Score comparison at the same audio instant', () => {
  it('resolves separate cue indices and the actual fade across a partially filled universe', () => {
    const before = score([fixture('strip', 'truss', 0.4, 0.2, 0.5, {
      id: 'ribbon', ledCount: 2, dmxUniverse: 1, dmxChannel: 509,
    })]);
    const after = structuredClone(before);
    before.cues[1].time = 8;
    const original = structuredClone([before, after]);
    const at = (t: number) => compareScoreSample(before, after, t, silence, 'Director');
    expect(at(4).slots).toBe(0); // Incoming cue is still at the outgoing color.
    const { frame, changed, slots } = at(5);
    expect(frame.beforeIndex).toBe(0);
    expect(frame.before.cues[frame.beforeIndex!].callNumber).toBe(3.25);
    expect(frame.row).toMatchObject({ index: 1, name: 'Cue 5.125 · Blue' });
    expect(frame.age).toBe(1);
    expect(frame.packet.at).toBe(5);
    expect(frame.packet.count).toBe(6);
    expect(slots).toBe(4);
    expect(changed).toEqual(new Set([0]));
    expect(Array.from({ length: 6 }, (_, i) => {
      const r = cadChannel(frame.packet, i);
      return [r.universe, r.channel, r.afterSlot, r.from, r.to];
    })).toEqual([
      [1, 509, 0, 255, 128], [1, 510, 1, 0, 0], [1, 511, 2, 0, 128],
      [2, 1, 3, 255, 128], [2, 2, 4, 0, 0], [2, 3, 5, 0, 128],
    ]);
    const selected = channelMatches(frame, 'bytes', 'U2.003');
    expect(selected).toEqual(Uint32Array.of(5));
    const [header, row] = channelCsv(frame, selected).split('\r\n');
    expect(header).toMatch(/"Before cue","Before name","Before elapsed seconds"$/);
    expect(row).toContain('5.125,"Cue 5.125 · Blue",5,1');
    expect(row).toMatch(/,3\.25,"Red",5$/);
    expect(channelCsv({ ...frame, beforeIndex: undefined }, selected)).not.toContain('"Before cue"');
    expect(cadChannel(at(6).frame.packet, 5).to).toBe(255);
    expect(at(5).frame.packet.data).toEqual(frame.packet.data);
    expect([before, after]).toEqual(original);
  });

  it('keeps a visible canopy out of the wire and follows tracked operator values through the next cue', () => {
    const before = score([fixture('moving_head', 'truss', 0.3, 0.1, 0.7, { id: 'lamp' })]);
    const after = structuredClone(before);
    after.cues[0].layers[0].movement = 'canopy';
    const engine = new ShowEngine();
    engine.prepare(after.fixtures);
    const visual = renderScoreSample(engine, after, 1, silence).frame;
    expect(visual.aim.get('lamp')).not.toMatchObject({ pan: 0, tilt: 0 });
    expect(engine.outputAim.get('lamp')).toMatchObject({ pan: 0, tilt: 0 });
    const preview = compareScoreSample(before, after, 1, silence, 'House');
    expect(preview.slots).toBe(0);
    expect(preview.changed.size).toBe(0);
    after.cues[0].tracking = { lamp: {
      pan: { kind: 'move', owner: 'operator', value: 90, protected: true },
      tilt: { kind: 'move', owner: 'operator', value: -45 },
    } };
    const { frame, slots } = compareScoreSample(before, validateShow(after), 8, silence, 'Tracked');
    expect(frame.row.index).toBe(1);
    expect(slots).toBe(3); // Tilt fine stays at zero.
    const pan = cadChannel(frame.packet, 1), tilt = cadChannel(frame.packet, 2);
    expect(channelWord(frame, pan, true)?.value).toBe(32768);
    expect(channelWord(frame, pan, false)).toEqual({ coarse: 1, fine: 2, high: 191, low: 255, value: 49151 });
    expect(channelWord(frame, tilt, false)).toEqual({ coarse: 3, fine: 4, high: 64, low: 0, value: 16384 });
    expect(after.cues[0].tracking?.lamp.pan?.protected).toBe(true);
    expect(preview.frame.packet.data).not.toEqual(frame.packet.data);
  });

  it('isolates six Rivale lens bytes in all 40,440 assigned slots of Nightfall', () => {
    const before = productionNightfall(false, 'redrocks');
    const after = structuredClone(before);
    const head = after.fixtures[0], cue = after.cues[0];
    expect(head.personality?.catalog).toBe('rivale-65');
    expect(after.fixtures).toHaveLength(400);
    cue.tracking ??= {};
    cue.tracking[head.id] = {
      ...cue.tracking[head.id], zoom: { kind: 'move', owner: 'operator', value: 28 },
    };
    // A black screen blend leaves the underlying RGB and motion alone.
    cue.layers.unshift(makeLayer({
      name: 'Lens only', mask: [head.id], signal: 'off', level: 1, effect: 'solid',
      colors: ['#000000', '#000000', '#000000'], blend: 'screen', inheritMotion: true,
      focusDistance: 0.25, iris: 0.5,
    }));
    const { frame, slots, changed } = compareScoreSample(
      before, validateShow(after), 1, recordingAnalysis(1, 1), 'Measured Nightfall',
    );
    expect(frame.packet.count).toBe(40440);
    expect(cadChannel(frame.packet, frame.packet.count - 1).universe).toBe(101);
    expect(changed).toEqual(new Set([0]));
    expect(slots).toBe(6);
    // The zoom midpoint, 25% focus travel and midpoint of the reversed
    // stationary iris range 0x0000–0xbfff are independent manufacturer words.
    for (const [coarse, expected] of [[11, 32768], [13, 16384], [37, 24576]]) {
      for (const channel of [coarse, coarse + 1]) {
        const row = cadChannel(frame.packet, channel - 1);
        expect(row).toMatchObject({ universe: 1, channel, changed: true, afterOwner: 0 });
        expect(channelWord(frame, row, false)).toMatchObject({ coarse, fine: coarse + 1, value: expected });
      }
    }
  });

  it('requires a valid patch and a covered time on both sides', () => {
    const before = score([fixture('spot', 'truss')]);
    const after = structuredClone(before);
    after.duration = 10;
    for (const time of [-1, NaN, Infinity, 10, 12])
      expect(() => compareScoreSample(before, after, time, silence, 'Score')).toThrow(/inside the score/);
    expect(compareScoreSample(before, after, 0, silence, 'Score').slots).toBe(0);
    after.fixtures.push({ ...after.fixtures[0], id: 'duplicate' });
    expect(() => compareScoreSample(before, after, 0, silence, 'Score')).toThrow(/Overlap at 1.1/);
    expect(() => compareScoreSample(after, before, 0, silence, 'Score')).toThrow(/Overlap at 1.1/);
  });

  it('retains muted channels and identifies the changed fixture by show order, even in a sparse patch', () => {
    const before = score([
      fixture('strip', 'truss', 0.2, 0.3, 0.5, {
        id: 'standby', dmxUniverse: 10, dmxChannel: 1, ledCount: 1, enabled: false,
      }),
      fixture('strip', 'truss', 0.6, 0.3, 0.5, {
        id: 'house', dmxUniverse: 2, dmxChannel: 9, ledCount: 1,
      }),
    ]);
    const after = structuredClone(before);
    after.cues[0].layers[0].colors = ['#00ff00', '#00ff00', '#00ff00'];
    const { frame, changed, slots } = compareScoreSample(before, after, 1, silence, 'Colors');
    expect(changed).toEqual(new Set([1]));
    expect(slots).toBe(2);
    expect(frame.packet.count).toBe(6);
    expect(cadChannel(frame.packet, 0)).toMatchObject({ universe: 2, channel: 9, afterOwner: 1, from: 255, to: 0 });
    expect(cadChannel(frame.packet, 1)).toMatchObject({ universe: 2, channel: 10, afterOwner: 1, from: 0, to: 255 });
    for (let i = 3; i < 6; i++) {
      expect(cadChannel(frame.packet, i)).toMatchObject({ universe: 10, afterOwner: 0, from: 0, to: 0 });
    }
  });
});

it('exports the original fixture number and ID across muted units, skipped layers and decimal calls', () => {
  const mode = touringModes().find((m) => m.catalog === 'rivale-65')!;
  const show = score(autoPatch([
    fixture('strip', 'truss', 0.3, 0.3, 0.8, { id: 'muted', ledCount: 5, enabled: false }),
    applyPersonality(fixture('spot', 'truss', 0.33, 0.1, 0.65, { id: 'spot' }), mode, true),
    fixture('strip', 'truss', 0.62, 0.2, 0.6, { id: 'active', ledCount: 3 }),
  ]));
  show.cues[0].layers = [
    makeLayer({ enabled: false, zoom: 8 }),
    makeLayer({ name: 'Mixed', mask: ['muted', 'spot', 'active'], movement: 'hold', zoom: 12, focusDistance: 0.7 }),
    makeLayer({ name: 'Off', mask: ['muted'] }),
  ];
  const limits = scoreLimits(show);
  const expected = [
    { layer: 2, name: 'Mixed', label: 'Lens focus unavailable · 1/2', fixtures: [3] },
    { layer: 2, name: 'Mixed', label: 'Zoom unavailable · 1/2', fixtures: [3] },
    { layer: 3, name: 'Off', label: 'No enabled fixture in target', fixtures: [] },
  ];
  expect(limits(0)).toEqual(expected);
  expect(limits(1)).toEqual([]);
  const decisions = show.cues.map(() => ({ light: true, pixels: false, note: 'Review' }));
  const meters = show.cues.map(() => ({ energy: 50, bass: 22, air: 46, attacks: 4, tone: 22, rise: 0, reason: 'Test' }));
  const review = productionReview({ show: validateShow(show), decisions }, meters, 'Recording');
  expect(review.cues.map((c) => [c.number, c.call])).toEqual([[1, 3.25], [2, 5.125]]);
  expect(review.cues[0].limits).toEqual(expected);
  expect(review.cues[0].gaps).toEqual(expected.map((e) => e.name + ' · ' + e.label));
  expect(review.fixtures).toMatchObject([
    { number: 1, id: 'muted', universe: 1, channel: 1, enabled: false },
    { number: 2, id: 'spot', universe: 1, channel: 16, enabled: true },
    { number: 3, id: 'active', universe: 1, channel: 81, enabled: true },
  ]);
  const exported = JSON.parse(JSON.stringify(review));
  expect(exported.fixtures[exported.cues[0].limits[0].fixtures[0] - 1].id).toBe('active');
});
