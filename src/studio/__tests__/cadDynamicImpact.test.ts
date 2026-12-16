import { describe, it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { cadDynamicImpact } from '../cadDynamicImpact';
import { ShowEngine } from '../engine';
import { bindSequence, makeExecutor } from '../executorDesign';
import { validateShow, type Show, type Fixture } from '../model';
import { pixelDefaults } from '../pixelLook';
import { createShow, fixture, makeLayer } from '../presets';
import { autoPatch } from '../patch';
import { bankFixtures, banks, productionNightfall } from '../nightfallRig';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';

const unit = (id: string, x: number, overrides: Partial<Fixture> = {}) =>
  fixture('strip', 'truss', x, 0.4, 0.5, { id, width: 0.14, ledCount: 12, ...overrides });
const head = (id: string, x: number) => fixture('moving_head', 'truss', x, 0.25, 0.75, { id });
function show(fixtures: Fixture[], count = 1) {
  const s = createShow('blank');
  s.fixtures = autoPatch(fixtures);
  s.cues = s.cues.slice(0, count);
  for (const cue of s.cues) cue.layers = [makeLayer({ name: 'Amber', effect: 'solid', signal: 'off' })];
  return validateShow(s);
}
function frame(s: Show, i = 0, mix = 1) {
  const engine = new ShowEngine();
  engine.prepare(s.fixtures);
  return engine.render({
    show: s,
    cue: s.cues[i],
    previous: mix < 1 ? s.cues[i - 1] : undefined,
    mix,
    time: s.cues[i].time + 1.27,
    blackout: false,
    audio: EMPTY_AUDIO_ANALYSIS,
  });
}
const move = (value: number) => ({ value, kind: 'move', owner: 'operator' }) as const;

describe('CAD projection dependencies', () => {
  it('returns no changes for a readdress, a name, a mute, a patch reorder without timing, or a separate rescore', () => {
    const a = show([unit('a', 0.1), unit('b', 0.5), unit('c', 0.8)]);
    const b = structuredClone(a);
    b.fixtures.reverse();
    Object.assign(b.fixtures[0], { name: 'Renamed', enabled: false, dmxUniverse: 10 });
    b.cues[0].layers[0].effect = 'rainbow';
    expect(cadDynamicImpact(a, b)).toEqual({ added: 0, removed: 0, reordered: 0, remapped: 0, rows: [] });
  });
  it('uses group membership and stable masks on added and retired units, with muted additions marked', () => {
    const a = show([unit('kept', 0.1), unit('lost', 0.5, { group: 'rim' })]);
    a.cues[0].layers.push(
      makeLayer({ name: 'Rail', target: 'rim', effect: 'solid' }),
      makeLayer({ name: 'Fixed', target: 'truss', mask: ['kept'], effect: 'solid' }),
      makeLayer({ name: 'Off', enabled: false }),
    );
    const b = show([unit('kept', 0.1), unit('new', 0.6, { enabled: false })]);
    const saved = structuredClone(a);
    const impact = cadDynamicImpact(a, b);
    expect(impact).toMatchObject({
      added: 1,
      removed: 1,
      rows: [
        {
          index: 0,
          label: 'Amber · All fixtures',
          ids: ['lost', 'new'],
          detail: '1 joined · 1 left · 1 muted',
        },
        { index: 0, label: 'Rail · Backline', ids: ['lost'], detail: '1 left' },
      ],
    });
    expect(a).toEqual(saved);
  });
  it('reprojects a masked spatial layer, and leaves a local chase and solid untouched', () => {
    const a = show([unit('a', 0.2), unit('b', 0.7)], 3);
    a.cues[0].layers[0] = makeLayer({ name: 'Gradient', signal: 'off', mask: ['a'], effect: 'wash' });
    a.cues[1].layers[0].effect = 'pixels';
    const b = structuredClone(a);
    b.fixtures[0].x = 0.5;
    expect(cadDynamicImpact(a, b).rows).toMatchObject([
      { kind: 'Layer', label: 'Gradient · Selection', ids: ['a'], detail: '1 remapped' },
    ]);
    expect(frame(a).rgb.get('a')).not.toEqual(frame(b).rgb.get('a'));
    expect(frame(a, 1).rgb.get('a')).toEqual(frame(b, 1).rgb.get('a'));
    expect(frame(a, 2).rgb.get('a')).toEqual(frame(b, 2).rgb.get('a'));
  });
  it('recognizes that a muted arrival can change normalized geometry and brush width on an existing LED surface', () => {
    const a = show([unit('a', 0.25), unit('b', 0.5)]);
    a.cues[0].pixels = { ...pixelDefaults, target: 'strip', pattern: 'orbit', palette: 'rainbow' };
    const b = structuredClone(a);
    b.fixtures.push(unit('new', 0.9, { enabled: false, dmxUniverse: 4 }));
    const report = cadDynamicImpact(a, b);
    expect(report.remapped).toBe(2);
    expect(report.rows).toMatchObject([
      { kind: 'Pixels', ids: ['a', 'b', 'new'], detail: '1 joined · 2 remapped · 1 muted' },
    ]);
    expect(frame(a).rgb.get('a')).not.toEqual(frame(b).rgb.get('a'));
    expect(
      frame(b)
        .rgb.get('new')!
        .every((v) => v === 0),
    ).toBe(true);
  });
  it('honors group overrides while a routed strip changes the continuous parent image, keeping overlay and layers-only fixtures separate', () => {
    const a = show([
      unit('a', 0.25),
      unit('b', 0.55, { pixelFeed: 'matrix-center' }),
      unit('c', 0.7, { pixelFeed: 'layers' }),
    ]);
    a.cues[0].pixels = { ...pixelDefaults, target: 'strip' };
    a.cues[0].pixelTracks = [
      { ...pixelDefaults, target: 'matrix-center' },
      { ...pixelDefaults, target: 'strip-rim' },
    ];
    a.cues[0].layers.push(makeLayer({ name: 'Flash', effect: 'solid', liveOverlay: true }));
    const b = structuredClone(a);
    b.fixtures.push(unit('new', 0.9, { group: 'rim' }));
    expect(cadDynamicImpact(a, b)).toMatchObject({
      remapped: 1,
      rows: [
        { kind: 'Pixels', ids: ['a'], label: 'All strips' },
        { kind: 'Pixels', ids: ['new'], label: 'Backline strips' },
        { kind: 'Layer', ids: ['new'], label: 'Flash · All fixtures' },
      ],
    });
    b.fixtures.pop();
    b.fixtures[1].pixelFeed = 'layers';
    expect(cadDynamicImpact(a, b)).toMatchObject({
      remapped: 1,
      rows: [
        { kind: 'Pixels', ids: ['b'], label: 'Center stage panels', detail: '1 left' },
        { kind: 'Layer', ids: ['b'], label: 'Amber · All fixtures', detail: '1 joined' },
      ],
    });
  });
  it('distinguishes a parent canvas from a bank substitution with identical coordinates', () => {
    const a = show([unit('a', 0.25), unit('b', 0.5)]);
    a.cues[0].pixels = { ...pixelDefaults, target: 'strip' };
    a.cues[0].pixelTracks = [{ ...pixelDefaults, target: 'strip-rim' }];
    const b = structuredClone(a);
    b.fixtures[1].pixelFeed = 'strip-rim';
    expect(cadDynamicImpact(a, b)).toMatchObject({
      remapped: 1,
      rows: [
        { kind: 'Pixels', label: 'All strips', detail: '1 left', ids: ['b'] },
        { kind: 'Pixels', label: 'Backline strips', detail: '1 joined', ids: ['b'] },
      ],
    });
    delete a.cues[0].pixelTracks;
    expect(cadDynamicImpact(a, b).rows).toEqual([]);
  });
  it('reports the winning motion layer on unmodified heads when a masked-out unit changes their fan spacing', () => {
    const a = show([head('a', 0.55), head('b', 0.8), head('c', 0.15)], 3);
    const layers = [
      makeLayer({ name: 'Fans', movement: 'fan', effect: 'solid', mask: ['a', 'b'], signal: 'off' }),
      makeLayer({ name: 'Spirals', effect: 'solid', movement: 'circle' }),
    ];
    for (const q of a.cues) q.layers = structuredClone(layers);
    a.cues[1].tracking = { b: { pan: move(4), tilt: move(15) } };
    a.cues[2].tracking = { b: { pan: { ...move(0), value: null }, tilt: { ...move(0), value: null } } };
    a.cues[2].layers[0].movement = 'hold';
    const b = structuredClone(a);
    b.fixtures.push({ ...head('new', 0.97), enabled: false });
    const report = cadDynamicImpact(a, b);
    expect(report.reordered).toBe(1);
    expect(report.rows.filter((r) => r.kind === 'Movement')).toMatchObject([
      { index: 0, label: 'Fans · Fan', ids: ['b'] },
      { index: 1, label: 'Fans · Auto zoom', ids: ['b'] },
    ]);
    expect(frame(a).aim.get('b')).not.toEqual(frame(b).aim.get('b'));
    for (const s of [a, b]) expect(frame(s, 1).aim.get('b')).toMatchObject({ pan: 4, tilt: 15 });
    expect(frame(a, 1).aim.get('b')!.zoom).not.toEqual(frame(b, 1).aim.get('b')!.zoom);
    expect(frame(a, 2).aim.get('b')).toEqual(frame(b, 2).aim.get('b'));
    for (const s of [a, b]) s.cues[1].tracking = { b: { pan: move(4), tilt: move(15), zoom: move(16) } };
    expect(cadDynamicImpact(a, b).rows.filter((r) => r.kind === 'Movement')).toMatchObject([{ index: 0 }]);
    expect(frame(a, 1).aim.get('b')).toEqual(frame(b, 1).aim.get('b'));
  });
  it('keeps stagger order separate from movement and protects an independent fade', () => {
    const a = show([unit('a', 0.2), unit('b', 0.5), unit('c', 0.8)], 2);
    const window = { start: 0, end: 1, ease: 'linear' } as const;
    a.cues[1].layers[0].colors = ['#ff0000', '#ff0000', '#ff0000'];
    a.cues[1].transition = {
      order: 'forward',
      stagger: 0.5,
      individual: { c: { up: window, down: window, color: window } },
    };
    const b = structuredClone(a);
    b.fixtures.push(unit('extra', 0.9));
    expect(cadDynamicImpact(a, b).rows.filter((r) => r.kind === 'Stagger')).toMatchObject([
      { index: 1, ids: ['b'] },
    ]);
    const before = frame(a, 1, 0.55),
      after = frame(b, 1, 0.55);
    expect(before.rgb.get('a')).toEqual(after.rgb.get('a'));
    expect(before.rgb.get('b')).not.toEqual(after.rgb.get('b'));
    expect(before.rgb.get('c')).toEqual(after.rgb.get('c'));
    a.cues[1].transition.order = 'left';
    expect(cadDynamicImpact(a, b).rows.some((r) => r.kind === 'Stagger')).toBe(false);
    b.fixtures[1].x = 0.6;
    expect(cadDynamicImpact(a, b).rows.filter((r) => r.kind === 'Stagger')).toMatchObject([
      { index: 1, ids: ['b'] },
    ]);
  });
  it('evaluates shared layer sequences at their source and excludes unused snapshots from tracking playbacks', () => {
    const a = show([head('a', 0.55), head('b', 0.8)]);
    const source = makeExecutor(4, a.cues);
    source.steps[0].layers[0].movement = 'fan';
    const follower = { ...makeExecutor(5, a.cues), motion: true };
    const tracked = { ...makeExecutor(6, a.cues), trackingPriority: 40 };
    tracked.steps[0].tracking = { b: { pan: move(22) } };
    a.executors = [source, bindSequence(follower, [source, follower], 4), tracked];
    const b = structuredClone(a);
    b.fixtures.push(head('new', 0.95));
    const reports = cadDynamicImpact(validateShow(a), b).rows.filter((r) => r.slot);
    expect(reports).toMatchObject([
      { kind: 'Layer', slot: 4, index: 0, ids: ['new'] },
      { kind: 'Movement', slot: 4, index: 0, ids: ['b'] },
    ]);
    expect(reports[1].detail).toContain('Linked playback 5');
  });
  it('respects captured parts and independent recipe clocks even on dynamically staggered groups', () => {
    const a = show([unit('a', 0.1), unit('b', 0.4), unit('c', 0.7)], 2);
    const desk = emptyDesk();
    desk.groups = [{ name: 'Grid', n: 1, points: selectGrid(a.fixtures, '2') }];
    desk.presets = [
      { name: 'Bright', n: 1, attr: 'level', scope: 'universal', master: 0, bpm: 0, steps: [stepValue(0.7)] },
      {
        name: 'Green',
        n: 2,
        attr: 'color',
        scope: 'universal',
        master: 0,
        bpm: 0,
        steps: [stepValue('#00ff00')],
      },
    ];
    a.desk = desk;
    a.cues[1].recipes = desk.presets.map((p) => ({
      group: 1,
      preset: p.n,
      timed: true,
      part: 0,
      spread: defaultSpread,
    }));
    a.cues[1].transition = {
      order: 'forward',
      stagger: 0.4,
      parts: [
        {
          number: 1,
          name: 'Own fade',
          lanes: ['up', 'down', 'color'],
          fixtures: ['c'],
          delay: 0.1,
          duration: 0.6,
          ease: 'linear',
        },
      ],
    };
    const b = structuredClone(a);
    b.fixtures.push(unit('new', 0.95));
    expect(cadDynamicImpact(validateShow(a), b).rows.some((r) => r.kind === 'Stagger')).toBe(false);
    a.cues[1].recipes[1].timed = false;
    expect(cadDynamicImpact(validateShow(a), b).rows.filter((r) => r.kind === 'Stagger')).toMatchObject([
      { ids: ['b'] },
    ]);
  });
  it('identifies all three kinds of surviving neighbors on a 400-mount Nightfall rehearsal with an LED track', () => {
    const a = productionNightfall(false, 'redrocks');
    const profile = bankFixtures(a, banks[0])[0],
      rail = bankFixtures(a, banks[4])[0];
    a.cues[0].pixels = { ...pixelDefaults, target: 'strip-rim' };
    const b = structuredClone(a);
    b.fixtures.push(
      { ...profile, id: 'guest', x: 0.965, enabled: false, dmxUniverse: 201 },
      { ...rail, id: 'edge', x: 0.88, enabled: false, dmxUniverse: 202 },
    );
    const result = cadDynamicImpact(validateShow(a), validateShow(b));
    expect(result.added).toBe(2);
    expect(result.reordered).toBeGreaterThan(0);
    expect(result.remapped).toBeGreaterThan(0);
    expect(result.rows.find((r) => r.kind === 'Pixels')!.ids).toContain(rail.id);
    expect(result.rows.find((r) => r.kind === 'Movement')!.ids).not.toContain('guest');
    expect(result.rows.find((r) => r.kind === 'Stagger')!.ids).not.toContain('edge');
  });
  it('reports the loss of per-pixel staggering on a single 120-pixel strip', () => {
    const a = createShow('strip120');
    a.cues[1].transition = { order: 'forward', stagger: 0.65 };
    const b = structuredClone(a);
    b.fixtures.push({ ...head('new', 0.95), enabled: false, dmxUniverse: 5 });
    expect(cadDynamicImpact(a, b).rows.filter((r) => r.kind === 'Stagger')).toMatchObject([
      { index: 1, ids: [a.fixtures[0].id] },
    ]);
    expect(frame(a, 1, 0.47).rgb.get(a.fixtures[0].id)).not.toEqual(
      frame(b, 1, 0.47).rgb.get(a.fixtures[0].id),
    );
  });
});
