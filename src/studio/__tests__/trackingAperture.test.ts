import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { paintConsole } from '../consoleInput';
import { ShowEngine } from '../engine';
import { makeExecutor } from '../executorDesign';
import { PlaybackRack } from '../executorRuntime';
import { validateShow, type Show } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { playbackClaims, playbackOrigin } from '../playbackTracking';
import { createShow, fixture, makeLayer } from '../presets';
import { setKept } from '../programFields';
import { buildPlan } from '../showPlan';
import { touringModes } from '../touring';
import { editTracking, trackedSource } from '../tracking';
import { trackingContext } from '../trackingCommands';
import { receiveRig } from '../virtualRig';

const here = { cue: 0, layer: 0, fixture: 0 };

function rig() {
  const show = createShow('blank');
  show.master = show.levels.truss = 1;
  const modes = touringModes();
  show.fixtures = ['rivale-65', 'rivale-42', 'rogue-r2x-wash-15'].map((name, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.2 + 0.3 * i, 0.25, 0.5, { id: 'h' + i, dmxChannel: 1 + 80 * i }),
      modes.find(p => p.catalog === name)!,
      true,
    ),
  );
  for (const cue of show.cues) {
    cue.fade = 0;
    cue.layers = [makeLayer({ target: 'truss', signal: 'off', effect: 'solid', iris: 1, frost: 0 })];
  }
  return validateShow(show);
}

function playback(show: Show) {
  const engine = new ShowEngine();
  const rack = new PlaybackRack();
  const patch = buildPatch(show.fixtures);
  engine.prepare(show.fixtures);
  function at(time: number, index = 0) {
    const executors = rack.advance(time, show.bpm);
    const frame = engine.render({ show, cue: show.cues[index], time, mix: 1, blackout: false, audio, executors });
    const wire = encodeDmx(patch, frame.rgb, false, engine.outputAim);
    const receiver = { protocol: 'Art-Net' as const, start: 0, records: new Map() };
    const out = { rgb: new Map(), aim: new Map() };
    receiveRig(wire, patch, receiver);
    paintConsole(out, receiver, 0, patch, show);
    const start = patch.rows[0].spans[0].offset;
    const standard = patch.rows[1].spans[0].offset;
    return {
      iris: wire[start + 36] * 256 + wire[start + 37],
      frost: wire[start + 44],
      standardIris: wire[standard + 25],
      standardFrost: wire[standard + 30],
      decoded: out.aim.get('h0'),
      preview: { ...frame.aim.get('h0')! },
      claims: playbackClaims(executors).get('h0'),
    };
  }
  const go = (slot: number, time: number) => rack.change(show.executors![slot - 1], 'go', time, show.bpm);
  return { at, go };
}

it('programs percentages, fixture fans, carry and release through the assistant and decodes both aperture drives', () => {
  const show = rig();
  const original = structuredClone(show);
  const draft = buildPlan(show, here, [
    'cue 1 fixtures 1-2 iris 78% to 53% track',
    'cue 1 fixtures 1-2 frost 46% to 73% only',
    'cue 2 fixture 1 iris 0% only',
    'cue 4 fixture 1 iris release',
  ].join('\n'));
  expect(show).toEqual(original);
  const saved = validateShow(JSON.parse(JSON.stringify(draft.show)));
  expect(saved.cues[0].tracking!.h0.iris).toEqual({ owner: 'assistant', value: 0.78, kind: 'move' });
  expect(saved.cues[0].tracking!.h1.iris?.value).toBeCloseTo(0.53);
  expect(trackedSource(saved.cues, 2, 'h0', 'iris')).toMatchObject({ index: 2, value: 0.78, kind: 'restore' });
  expect(trackedSource(saved.cues, 2, 'h0', 'frost')).toMatchObject({ index: 1, value: null, kind: 'restore' });
  const { at } = playback(saved);
  const opening = at(0);
  // Rivale extended uses a reversed 0..0xbfff stationary range. Do not
  // generate the pulsing macros above that word. Standard uses five stops.
  expect(opening).toMatchObject({ iris: 10813, frost: 128, standardIris: 96, standardFrost: 191 });
  expect(opening.decoded.iris).toBeCloseTo(1 - 10813 / 0xbfff, 10);
  expect(opening.decoded.frost).toBe(0.5);
  expect(opening.preview.iris).toBe(opening.decoded.iris);
  expect(opening.preview.frost).toBe(opening.decoded.frost);
  expect(at(1, 1)).toMatchObject({ iris: 0xbfff, frost: 0 });
  expect(at(2, 2)).toMatchObject({ iris: 10813, frost: 0 });
  expect(at(3, 3)).toMatchObject({ iris: 0, frost: 0 });
});

it('names only available optics in the AI context and rejects invalid plans atomically', () => {
  const show = rig();
  const original = structuredClone(show);
  const supported = trackingContext(show, 0, 0).join(' ');
  expect(supported).toContain('iris 0% to 100%');
  expect(supported).toContain('frost 0% to 100%');
  expect(trackingContext(show, 0, 2).join(' ')).not.toMatch(/iris 0%|frost 0%/);
  for (const line of [
    'fixture 1 iris 10 track',
    'fixture 1 iris 101% track',
    'fixture 1 frost -1% only',
    'fixture 1 cell 1 iris 50% track',
    'fixture 3 frost 50% track',
    'fixtures 1-3 iris 30% to 90% only',
  ]) {
    expect(() => buildPlan(show, here, 'cue 1 fixture 1 iris 25% only\ncue 2 ' + line)).toThrow();
  }
  expect(show).toEqual(original);
});

for (const attr of ['iris', 'frost'] as const) {
  it('guards protected ' + attr + ' layers, later keyframes and explicit tracking when the assistant writes', () => {
    const show = rig();
    const layer = show.cues[1].layers[0];
    layer.mask = ['h0'];
    setKept(layer, attr, true);
    const ask = (line: string) => buildPlan(show, here, 'cue 1 ' + line);
    expect(() => ask('fixture 1 ' + attr + ' 40% track')).toThrow(/protected/i);
    expect(() => ask('fixture 1 ' + attr + ' 40% only')).not.toThrow();
    expect(() => ask('fixture 2 ' + attr + ' 40% track')).not.toThrow();
    setKept(layer, attr, false);
    layer.choreography = {
      beats: 8, loop: true,
      keys: [{ at: 0, ease: 'linear', [attr]: 0.1 }, { at: 8, ease: 'linear', [attr]: 0.9 }],
    };
    setKept(layer, 'choreography', true);
    expect(() => ask('fixture 1 ' + attr + ' 40% track')).toThrow(/protected choreography/i);
    expect(() => ask('fixtures 1-2 ' + attr + ' 10% to 80% track')).toThrow(/protected choreography/i);
    show.cues = editTracking(show.cues, {
      index: 0, id: 'h0', attr, operation: 'only', owner: 'operator', value: 0.75,
    });
    const before = structuredClone(show);
    expect(() => ask('fixture 1 ' + attr + ' 20% only')).toThrow(/protected/i);
    expect(() => buildPlan(show, here, 'cue 2 fixture 1 ' + attr + ' clear')).toThrow(/protected/i);
    expect(show).toEqual(before);
  });
}

it('reclaims each carried aperture independently on equal-priority playbacks and falls back after release', () => {
  const original = rig();
  original.executors = [1, 2].map(slot => ({
    ...makeExecutor(slot, original.cues), trackingPriority: 50, motion: true, attack: 0, release: 0,
  }));
  const { show } = buildPlan(original, here, [
    'executor 1 step 1 fixture 1 iris 75% track',
    'executor 1 step 1 fixture 1 frost 25% track',
    'executor 2 step 1 fixture 1 iris 25% track',
    'executor 2 step 1 fixture 1 frost 75% track',
    'executor 1 step 2 assert fixture 1 iris',
    'executor 1 step 3 assert fixture 1 frost',
    'executor 1 step 4 fixture 1 iris release',
  ].join('\n'));
  const steps = show.executors![0].steps;
  expect(playbackOrigin(steps, 1, 'h0', 'iris')).toMatchObject({ index: 0, reclaimed: 1 });
  expect(playbackOrigin(steps, 1, 'h0', 'frost')?.reclaimed).toBeUndefined();
  const { at, go } = playback(show);
  go(1, 0);
  expect(at(0)).toMatchObject({ iris: 12288, frost: 64 });
  go(2, 1);
  expect(at(1)).toMatchObject({ iris: 36863, frost: 191 });
  go(1, 2);
  const reclaimed = at(2);
  expect(reclaimed).toMatchObject({ iris: 12288, frost: 191 });
  expect(reclaimed.claims?.some(c => c.attr === 'iris' && c.source === 0 && c.reclaimed === 1)).toBe(true);
  go(1, 3);
  expect(at(3)).toMatchObject({ iris: 12288, frost: 64 });
  go(1, 4);
  expect(at(4)).toMatchObject({ iris: 36863, frost: 64 });
});
