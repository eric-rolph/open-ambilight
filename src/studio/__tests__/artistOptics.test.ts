import { describe, expect, it } from 'vitest';
import { neutralArc } from '../arcLook';
import { applyArtistOptics, captureArtistOptics } from '../artistOptics';
import { makeExecutor } from '../executorDesign';
import { type Fixture, validateShow } from '../model';
import { productionNightfall } from '../nightfallRig';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { orchestrateOptics, type OpticalIntent } from '../productionOptics';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';
import { touringModes } from '../touring';
import { trackingAt } from '../tracking';

function head(id: string, x = 0, mode = 'rivale-42') {
  const profile = touringModes().find((m) => m.catalog === mode)!;
  return applyPersonality(fixture('moving_head', 'truss', x, 0.1, 0.5, { id }), profile, true);
}
function rig(...fixtures: Fixture[]) {
  const s = createShow('blank');
  s.fixtures = autoPatch(fixtures);
  s.cues = Array.from({ length: 5 }, (_, i) => ({
    ...s.cues[0],
    id: 'cue-' + i,
    time: 5 * i,
    fade: 0,
    arc: neutralArc(),
  }));
  return validateShow(s);
}

describe('Artist optics', () => {
  it('captures the exact Nightfall fan against the new arc and reprograms the target hardware', () => {
    const before = productionNightfall(false, 'redrocks');
    const changed = structuredClone(before);
    changed.cues[6].arc = { ...neutralArc(), shape: 'echo', motion: 80, width: 70, level: 85 };
    const intents = changed.cues.map((_, i) => (i === 6 ? 'fan' : 'inherit'));
    const { show: after } = orchestrateOptics(changed, intents);
    const captured = captureArtistOptics(before, after, [5, 6, 7]);
    expect([...captured]).toEqual([[6, 'fan']]);
    const compact = productionNightfall(true, 'redrocks');
    const { reviews, show } = applyArtistOptics(compact, captured);
    expect(reviews).toMatchObject([
      { cue: 7, intent: 'fan', applied: 168, kept: 0, unavailable: 232, restore: 8 },
    ]);
    expect(show.fixtures).toBe(compact.fixtures);
    expect(show.cues[6].tracking).not.toEqual(after.cues[6].tracking);
    expect(validateShow(show)).toBe(show);
  });

  it('compiles adjacent intents together and reports only actual restores', () => {
    const before = rig(head('left'), head('right', 1, 'lucius-68'), fixture('strip', 'rim'));
    const requests = new Map<number, OpticalIntent>([
      [3, 'texture'],
      [0, 'fan'],
      [2, 'halo'],
      [1, 'fan'],
    ]);
    const { show, reviews } = applyArtistOptics(before, requests);
    expect(reviews.map((r) => [r.cue, r.applied, r.unavailable, r.restore])).toEqual([
      [1, 2, 1, undefined],
      [2, 2, 1, 3],
      [3, 2, 1, 4],
      [4, 2, 1, 5],
    ]);
    expect(trackingAt(show.cues, show.cues[2])?.get('left')).toEqual({ prism1: 'rivale-42:1@forward40' });
    expect(trackingAt(show.cues, show.cues[4])?.get('left')).toBeUndefined();
    expect(captureArtistOptics(before, show, [0, 1, 2, 3, 4])).toEqual(requests);
    expect([...captureArtistOptics(before, show, [1])]).toEqual([[1, 'fan']]);
    expect(captureArtistOptics(show, structuredClone(show), [0, 1])).toEqual(new Map());
    show.cues[4].tracking!.left.indexedGobo!.kind = 'move';
    expect(captureArtistOptics(before, show, [1, 3])).toEqual(new Map());
  });

  it('requires every inserted wheel for clear and supports a final cue without a successor', () => {
    const f = head('unit', 0.2, 'lucius-68');
    f.personality!.channels[22].value = 96;
    f.personality!.channels[25].value = 160;
    const before = rig(f);
    const { show, reviews } = applyArtistOptics(before, new Map([[4, 'clear']]));
    expect(reviews[0].restore).toBeUndefined();
    expect([...captureArtistOptics(before, show, [4])]).toEqual([[4, 'clear']]);
    const row = show.cues[4].tracking!.unit;
    expect(Object.keys(row)).toHaveLength(2);
    Reflect.deleteProperty(row, Object.keys(row)[0]);
    expect(captureArtistOptics(before, show, [4]).size).toBe(0);
  });

  it('rejects wrong scope, ownership, timing, position, wheel angle and stale restore', () => {
    const before = rig(head('a'), head('b', 1));
    const { show } = applyArtistOptics(
      before,
      new Map([
        [1, 'fan'],
        [4, 'halo'],
      ]),
    );
    const check = (edit: (s: typeof show) => void) => {
      const revised = structuredClone(show);
      edit(revised);
      expect(captureArtistOptics(before, revised, [1]).size).toBe(0);
    };
    check((s) => {
      delete s.cues[1].tracking!.a;
    });
    check((s) => {
      s.cues[1].tracking!.a.prism2!.owner = 'operator';
    });
    check((s) => {
      s.cues[1].tracking!.a.prism2!.protected = true;
    });
    check((s) => {
      s.cues[1].tracking!.a.prism2!.value = 'rivale-42:1@index35';
    });
    check((s) => {
      s.cues[1].tracking!.a.gobo = { kind: 'move', value: 'open', owner: 'assistant' };
    });
    check((s) => {
      delete s.cues[2].tracking!.a.prism2;
    });
    check((s) => {
      s.cues[2].time++;
    });
    check((s) => {
      s.cues[1].fade++;
    });
    check((s) => {
      s.cues[1].arc!.width = 10;
    });
    check((s) => {
      s.cues[1].arc!.locked = true;
    });
    check((s) => {
      s.cues[1].id = 'other';
    });
    check((s) => {
      s.fixtures[0].x = 0.01;
    });
    check((s) => {
      s.fixtures[0].personality!.channels[0].value = 64;
    });
    // A bad angle ends at the common restore. A missing restore leaks the fan
    // into the halo, even though the halo's sparse instructions match.
    show.cues[1].tracking!.a.prism2!.value = 'rivale-42:1@index35';
    expect([...captureArtistOptics(before, show, [1, 4])]).toEqual([[4, 'halo']]);
    delete show.cues[2].tracking;
    expect(captureArtistOptics(before, show, [1, 4]).size).toBe(0);
  });

  it('keeps active, protected, marked, recipe and independent playback owners', () => {
    const s = rig(...['held', 'reserved', 'mark', 'recipe', 'bus', 'free'].map((id) => head(id)));
    const move = { value: 'rivale-42:1', kind: 'move', owner: 'operator' } as const;
    s.cues[0].tracking = {
      held: { prism1: move },
      reserved: { prism2: { ...move, protected: true, value: null } },
    };
    s.cues[3].marks = { mark: { mode: 'early', duration: 0.6, delay: 0, settle: 0, lanes: ['gobo'] } };
    const bus = { ...makeExecutor(1, s.cues), trackingPriority: 15 };
    bus.steps[1].tracking = { bus: { prism2: move } };
    s.executors = [bus];
    const desk = (s.desk = emptyDesk());
    desk.groups.push({ n: 1, name: 'Group', points: selectGrid([s.fixtures[3]], 'all') });
    desk.presets.push({
      n: 1,
      name: 'Texture',
      scope: 'universal',
      attr: 'indexedGobo',
      bpm: 60,
      master: 0,
      steps: [stepValue('rivale-42:4')],
    });
    s.cues[1].recipes = [{ group: 1, preset: 1, part: 0, spread: defaultSpread, timed: false }];
    const snap = structuredClone(validateShow(s));
    const { show, reviews } = applyArtistOptics(s, new Map([[1, 'texture']]));
    expect(s).toEqual(snap);
    expect(reviews[0]).toMatchObject({ applied: 1, kept: 5, unavailable: 0, restore: 3 });
    expect(Object.keys(show.cues[1].tracking!)).toEqual(['free']);
    expect(show.executors).toBe(s.executors);
    expect(show.cues[3].marks).toBe(s.cues[3].marks);
    expect(show.desk).toBe(s.desk);
    expect([...captureArtistOptics(s, show, [1])]).toEqual([[1, 'texture']]);
    expect(validateShow(show)).toBe(show);
  });

  it('rejects unplayable batches atomically and respects existing locked boundaries', () => {
    const s = rig(head('a'));
    s.cues[3].arc!.locked = true;
    s.cues[4].arc!.level = 0;
    const snap = structuredClone(s);
    expect(applyArtistOptics(s, new Map())).toEqual({ show: s, reviews: [] });
    expect(() =>
      applyArtistOptics(
        s,
        new Map([
          [2, 'fan'],
          [0, 'texture'],
        ]),
      ),
    ).toThrow(/writable restore/);
    expect(() =>
      applyArtistOptics(
        s,
        new Map([
          [0, 'texture'],
          [3, 'halo'],
        ]),
      ),
    ).toThrow(/locked/);
    expect(() => applyArtistOptics(s, new Map([[4, 'halo']]))).toThrow(/blackout/);
    expect(() => applyArtistOptics(s, new Map([[0, 'clear']]))).toThrow(/already open/);
    expect(() => applyArtistOptics(s, new Map([[5, 'texture']]))).toThrow();
    expect(() => applyArtistOptics(s, new Map([[0, 'inherit']]))).toThrow();
    expect(() => applyArtistOptics(rig(fixture('strip', 'rim')), new Map([[1, 'halo']]))).toThrow(
      /unsupported/,
    );
    expect(s).toEqual(snap);
    s.cues[3].tracking = { a: { prism2: { owner: 'operator', kind: 'move', value: null, protected: true } } };
    const { show, reviews } = applyArtistOptics(s, new Map([[2, 'fan']]));
    expect(show.cues[3]).toBe(s.cues[3]);
    expect(reviews[0].restore).toBeUndefined();
    expect([...captureArtistOptics(s, show, [2])]).toEqual([[2, 'fan']]);
  });
});
