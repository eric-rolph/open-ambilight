import { describe, expect, it } from 'vitest';
import { neutralArc } from '../arcLook';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { makeExecutor } from '../executorDesign';
import { type Fixture, validateShow } from '../model';
import { productionNightfall, configureNightfall, modePreset } from '../nightfallRig';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { opticalInventory, orchestrateOptics, type OpticalIntent } from '../productionOptics';
import { applyTour, serializeTourShow } from '../tourShow';
import { touringModes } from '../touring';
import { trackingAt } from '../tracking';

function head(id: string, mode = 'rivale-42', x = 0.5, group: Fixture['group'] = 'truss') {
  const profile = touringModes().find((m) => m.catalog === mode)!;
  return applyPersonality(fixture('moving_head', group, x, 0.1, 0.5, { id }), profile, true);
}
function score(...fixtures: Fixture[]) {
  const s = createShow('blank');
  s.fixtures = autoPatch(fixtures);
  s.cues = ['Intro', 'Build', 'Drop', 'Outro'].map((name, i) => ({
    ...s.cues[0],
    id: 'cue-' + i,
    name,
    time: 5 * i,
    fade: 0,
    layers: [
      makeLayer({ target: 'all', effect: 'solid', level: 1, colors: ['#ffffff', '#ffffff', '#ffffff'] }),
    ],
  }));
  return validateShow(s);
}
const move = (value: string | null) => ({ kind: 'move' as const, owner: 'operator' as const, value });

describe('Optical orchestration', () => {
  it('keeps a manually programmed layer gobo clear of generated wheel moves only on its target', () => {
    const s = score(head('kept'), head('free'));
    Object.assign(s.cues[0].layers[0], {mask:['kept'], gobo:'open', program:{fields:{gobo:'operator'}}});
    const next = orchestrateOptics(s, ['texture','inherit','inherit','inherit']);
    expect(next.rows[0]).toMatchObject({kept:1,applied:1});
    expect(next.show.cues[0].tracking?.kept).toBeUndefined();
    expect(next.show.cues[0].tracking?.free).toBeDefined();
  });

  it('reports supported heads per intent, excluding muted, generic and unverified drives', () => {
    const s = score(
      head('a'),
      head('b', 'lucius-68', 0.5, 'floor'),
      head('c', 'vl3600-54', 0.5, 'wings'),
      fixture('strip', 'rim'),
      fixture('moving_head', 'floor'),
      { ...head('muted'), enabled: false },
    );
    expect(opticalInventory(s)).toEqual({ enabled: 5, texture: 3, fan: 3, halo: 3, clear: 3 });
    const before = structuredClone(s);
    const draft = orchestrateOptics(s, ['texture', 'fan', 'halo', 'inherit']);
    expect(s).toEqual(before);
    expect(draft.rows.map((r) => [r.applied, r.kept, r.unavailable])).toEqual([
      [3, 0, 2],
      [3, 0, 2],
      [3, 0, 2],
      [0, 0, 0],
    ]);
    const { cues } = validateShow(JSON.parse(JSON.stringify(draft.show)));
    expect(Object.keys(cues[0].tracking!)).toEqual(['a', 'b', 'c']);
    expect(cues[0].tracking!.a.indexedGobo?.value).toMatch(/^rivale-42:1@index/);
    expect(cues[0].tracking!.b.secondGobo?.value).toMatch(/^lucius-68:2@index/);
    expect(cues[0].tracking!.c.fixedGobo?.value).toBe('vl3600-54:3');
    expect(trackingAt(cues, cues[1])?.get('a')).toEqual({ prism2: 'rivale-42:1@index50' });
    expect(trackingAt(cues, cues[2])?.get('a')).toEqual({ prism1: 'rivale-42:1@reverse20' });
    expect(trackingAt(cues, cues[3])).toBeUndefined();
    s.fixtures[0].personality!.channels[27].name = 'wrong channel';
    expect(opticalInventory(s).fan).toBe(2);
  });

  it('spreads split angles by position and mirrors spins according to arc motion', () => {
    const s = score(head('right', 'lucius-43', 1), head('left', 'lucius-43', 0));
    s.cues[0].arc = { ...neutralArc(), width: 100 };
    s.cues[1].arc = { ...neutralArc(), motion: 70 };
    s.cues[2].arc = { ...neutralArc(), motion: 0 };
    const { show } = orchestrateOptics(s, ['fan', 'halo', 'halo', 'inherit']);
    const endpoints = show.cues.map((c) => trackingAt(show.cues, c));
    expect(endpoints[0]?.get('left')?.prism2).toBe('lucius-43:1@index10');
    expect(endpoints[0]?.get('right')?.prism2).toBe('lucius-43:1@index90');
    expect(endpoints[1]?.get('left')).toEqual({ prism1: 'lucius-43:1@forward28' });
    expect(endpoints[1]?.get('right')).toEqual({ prism1: 'lucius-43:1@reverse28' });
    expect(endpoints[2]?.get('left')).toEqual({ prism1: 'lucius-43:1@index50' });
    expect(endpoints[3]).toBeUndefined();
    expect(show.cues[3].tracking!.left.prism1).toEqual({ kind: 'restore', value: null, owner: 'assistant' });
  });

  it('falls back to a stationary wheel on an older profile, repeating a phrase without adding unsupported travel', () => {
    const old = head('legacy');
    const ch = old.personality!.channels;
    ch[20] = { name: 'Rotating gobo', role: 'off' };
    ch[21].role = ch[22].role = 'off';
    ch[26] = { name: 'Prism 1', role: 'off' };
    ch[28] = { name: 'Prism 2', role: 'off' };
    for (let i = 32; i < 40; i++) ch[i].role = 'off';
    ch[40] = { name: 'Frame parallel', role: 'optic', value: 128 };
    const s = score(old, head('current'));
    s.cues[0].phraseFamily = s.cues[2].phraseFamily = 3;
    s.cues[2].arc = { ...neutralArc(), shape: 'strike' };
    const { show, rows } = orchestrateOptics(s, ['texture', 'halo', 'texture', 'inherit']);
    expect(rows[1].unavailable).toBe(1);
    expect(show.cues[0].tracking!.legacy).toEqual({
      fixedGobo: { value: 'rivale-42:4', owner: 'assistant', kind: 'move' },
    });
    expect(trackingAt(show.cues, show.cues[0])).toEqual(trackingAt(show.cues, show.cues[2]));
    expect(trackingAt(show.cues, show.cues[1])?.has('legacy')).toBe(false);
    expect(orchestrateOptics(show, ['texture', 'halo', 'texture', 'inherit']).show).toBe(show);
  });

  it('preserves authored moves, active spans, protected releases, playback and marked fixtures', () => {
    const s = score(...['manual', 'protected', 'bus', 'mark', 'plain'].map((id) => head(id)));
    const bus = { ...makeExecutor(1, s.cues), trackingPriority: 15 };
    bus.steps[1].tracking = { bus: { prism2: move('rivale-42:1') } };
    s.executors = [bus];
    s.cues[3].marks = { mark: { mode: 'early', duration: 0.6, delay: 0, settle: 0, lanes: ['gobo'] } };
    s.cues[0].tracking = {
      manual: { fixedGobo: move('rivale-42:2') },
      protected: { prism1: { ...move(null), protected: true } },
      plain: { pan: { value: -10, kind: 'move', owner: 'operator', protected: true } },
    };
    s.cues[2].tracking = { manual: { fixedGobo: move(null) } };
    const snap = structuredClone(s);
    const d = orchestrateOptics(validateShow(s), ['halo', 'halo', 'halo', 'halo']);
    expect(s).toEqual(snap);
    expect(validateShow(d.show)).toBe(d.show);
    expect(d.rows.map((r) => r.kept)).toEqual([4, 4, 4, 3]);
    expect(d.show.cues[0].tracking!.plain.pan).toEqual(snap.cues[0].tracking!.plain.pan);
    expect(d.show.cues[0].tracking!.protected).toEqual(snap.cues[0].tracking!.protected);
    expect(d.show.cues[1].tracking!.manual).toBeUndefined();
    expect(d.show.cues[2].tracking!.manual).toEqual(snap.cues[2].tracking!.manual);
    expect(d.show.cues[3].tracking!.manual.prism1?.owner).toBe('assistant');
    expect(d.show.executors).toBe(s.executors);
    expect(d.show.cues[3].marks).toBe(s.cues[3].marks);
    for (const q of d.show.cues) {
      expect(q.tracking!.mark).toBeUndefined();
      expect(q.tracking!.bus).toBeUndefined();
    }
  });

  it('never writes into locked/excluded cues and respects an existing explicit boundary', () => {
    const s = score(head('key'));
    s.cues[1].arc = { ...neutralArc(), locked: true };
    const intents: OpticalIntent[] = ['fan', 'halo', 'fan', 'halo'];
    const d = orchestrateOptics(s, intents, new Set([3]));
    expect(d.show).toBe(s);
    expect(d.rows[0]).toMatchObject({ applied: 0, kept: 1 });
    expect(d.rows[2].detail).toContain('writable restore');
    s.cues[1].tracking = { key: { prism2: { ...move('rivale-42:0'), protected: true } } };
    const next = orchestrateOptics(s, intents, new Set([3]));
    expect(next.rows[0].applied).toBe(1);
    expect(next.show.cues[1]).toBe(s.cues[1]);
    expect(next.show.cues[3]).toBe(s.cues[3]);
  });

  it('opens only inserted factory defaults and restores them without adding a macro or an output connection', () => {
    const f = head('fixture', 'lucius-68');
    f.personality!.channels[22].value = 96;
    f.personality!.channels[25].value = 160;
    const s = score(f);
    const { show, rows } = orchestrateOptics(s, ['halo', 'clear', 'inherit', 'inherit']);
    expect(rows[0].kept).toBe(1);
    expect(rows[1].applied).toBe(1);
    const engine = new ShowEngine(),
      patch = buildPatch(show.fixtures);
    engine.prepare(show.fixtures);
    const states = show.cues.map((cue) => {
      const frame = engine.render({ show, cue, time: cue.time, audio, blackout: false, mix: 1 });
      const wire = encodeDmx(patch, frame.rgb, false, engine.outputAim);
      const start = patch.rows[0].spans[0].offset;
      return [wire[start + 22], wire[start + 25]];
    });
    expect(states).toEqual([
      [96, 160],
      [0, 0],
      [96, 160],
      [96, 160],
    ]);
    expect(show.fixtures).toBe(s.fixtures);
    expect(JSON.stringify(show.cues)).not.toContain(':macro');
  });

  it('emits exact selector and rotation bytes through the engine, survives same-product tour transfer and rejects substitutions', () => {
    const s = score(head('a', 'rivale-42', 0.1));
    const { show } = orchestrateOptics(s, ['halo', 'inherit', 'inherit', 'inherit']);
    const transferred = applyTour(show, score(head('a', 'rivale-65')), {
      mode: 'identity',
      roles: {},
      pins: {},
    }).show;
    expect(transferred.cues[0].tracking!.a.prism1?.value).toBe('rivale-65:1@forward20');
    expect(transferred.cues[1].tracking!.a.prism1?.value).toBeNull();
    const engine = new ShowEngine(),
      patch = buildPatch(transferred.fixtures);
    engine.prepare(transferred.fixtures);
    const cue = transferred.cues[0];
    const frame = engine.render({ show: transferred, cue, time: 0, audio, blackout: false, mix: 1 });
    const packet = encodeDmx(patch, frame.rgb, false, engine.outputAim);
    const slot = patch.rows[0].spans[0].offset + 38;
    const word = 190 * 256 - 1 - Math.round(((62 * 256 - 1) * 19) / 99);
    expect([...packet.slice(slot, slot + 3)]).toEqual([192, word >> 8, word & 255]);
    const incompatible = applyTour(show, score(head('a', 'lucius-68')), {
      mode: 'identity',
      roles: {},
      pins: {},
    });
    expect(incompatible.show.cues[0].tracking).toBeUndefined();
    expect(incompatible.warnings.join(' ')).toMatch(/wheel/i);
  });

  it('skips unavailable controls with no synthetic channels, rejecting malformed intent lists', () => {
    const s = score(fixture('strip', 'ambient'));
    const d = orchestrateOptics(s, ['texture', 'halo', 'fan', 'clear']);
    expect(d.show).toBe(s);
    expect(d.rows.every((r) => r.unavailable === 1 && !r.applied)).toBe(true);
    expect(() => orchestrateOptics(s, ['inherit'])).toThrow();
    expect(() => orchestrateOptics(s, ['macro' as OpticalIntent, 'inherit', 'inherit', 'inherit'])).toThrow();
    expect(() =>
      orchestrateOptics(s, [['halo'] as unknown as OpticalIntent, 'inherit', 'inherit', 'inherit']),
    ).toThrow();
  });

  it('compiles all 32 Nightfall cues for both factory footprints with room for export', () => {
    const tour = productionNightfall(false, 'redrocks');
    const intents = tour.cues.map((_, i) => (['halo', 'fan', 'texture', 'inherit'] as const)[i % 4]);
    expect(opticalInventory(tour)).toEqual({ enabled: 400, texture: 168, halo: 168, fan: 168, clear: 168 });
    const d = orchestrateOptics(tour, intents);
    expect(d.rows[0].applied).toBe(144);
    expect(d.rows[0].kept).toBe(24);
    expect(d.rows[0].unavailable).toBe(232);
    expect(d.rows.reduce((sum, r) => sum + r.applied, 0)).toBeGreaterThan(2000);
    const compact = configureNightfall(d.show, modePreset(true));
    expect(buildPatch(compact.fixtures).valid).toBe(true);
    for (const s of [d.show, compact]) {
      expect(() => serializeTourShow(validateShow(s))).not.toThrow();
      expect(JSON.stringify(s.cues)).not.toContain(':macro');
    }
  });

  it('skips the whole cue when its move and restore would exceed the native UTF-8 budget', () => {
    const s = score(head('a'));
    const bytes = new TextEncoder().encode(serializeTourShow(s)).length;
    // Represent a project close to the native storage ceiling without building a giant patch.
    Object.assign(s, { padding: '灯'.repeat(Math.floor((16 * 1024 * 1024 - bytes - 100) / 3)) });
    expect(() => serializeTourShow(s)).not.toThrow();
    const { show, rows } = orchestrateOptics(s, ['halo', 'inherit', 'inherit', 'inherit']);
    expect(show).toBe(s);
    expect(rows[0]).toMatchObject({ applied: 0, kept: 1 });
    expect(rows[0].detail).toContain('16 MiB');
    expect(show.cues[1].tracking).toBeUndefined();
  });
});
