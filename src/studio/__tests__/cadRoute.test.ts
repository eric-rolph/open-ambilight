import { describe, expect, it } from 'vitest';
import { applyCadRoutes, cadRouteNeeds, type CadRoute } from '../cadRoute';
import { makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { productionNightfall } from '../nightfallRig';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { emptyDesk, modelKey, stepValue } from '../recipeDesk';
import { defaultSpread } from '../selectionGrid';
import { trackedSource } from '../tracking';
import { selectorChannel, transferLines } from '../transferHistory';
const mode = (key: string) => factory.find((p) => p.catalog === key)!;
const wash = 'rogue-r2x-wash-15';
const gobo = { owner: 'operator', kind: 'block', protected: true, value: 'rivale-65:2' } as const;
const release = { owner: 'operator', kind: 'move', value: null } as const;
function rig() {
  const show = createShow('blank');
  show.fixtures = ['left', 'right', 'other'].map((id, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.2 + 0.2 * i, 0.3, 0.2, { name: id, id, dmxChannel: 1 + 128 * i }),
      mode('rivale-65'),
      true,
    ),
  );
  const s = validateShow(show);
  const replacement = applyPersonality(s.fixtures[0], mode(wash));
  const excluded = new Set(['left']);
  const needs = () => cadRouteNeeds(s, 'left', replacement, excluded);
  const apply = (routes: CadRoute[]) => applyCadRoutes(s, 'left', replacement, excluded, routes);
  return { s, replacement, excluded, needs, apply };
}
const route = { first: 1, attribute: 'fixedGobo', to: 'right' };
describe('CAD tracking transfers', () => {
  it('moves each touring span with its authored release, never occupying a competing fixture', () => {
    const s = productionNightfall(false, 'redrocks');
    const [from, to, alternate, , busy] = s.fixtures;
    const id = from.id;
    for (const [cueIndex, cue] of s.cues.entries()) {
      const tracking = (cue.tracking ??= {});
      const row = (tracking[id] ??= {});
      delete row.fixedGobo;
      if (cueIndex === 0) {
        row.blade1a = { ...gobo, value: 0.37 };
        tracking[busy.id] = { ...tracking[busy.id], fixedGobo: gobo };
      }
      if ([0, 9, 16, 27].includes(cueIndex)) row.fixedGobo = gobo;
      if ([3, 11, 19, 29].includes(cueIndex)) row.fixedGobo = release;
      if (!Object.keys(row).length) delete tracking[id];
      if (!Object.keys(tracking).length) delete cue.tracking;
    }
    const replacement = applyPersonality(from, mode(wash));
    const excluded = new Set([id]);
    const needs = cadRouteNeeds(s, id, replacement, excluded);
    expect(needs.filter((n) => n.attribute === 'fixedGobo').map((n) => [n.first, n.last])).toEqual([
      [1, 3],
      [10, 11],
      [17, 19],
      [28, 29],
    ]);
    expect(needs.find((n) => n.attribute === 'blade1a')).toMatchObject({ first: 1, last: s.cues.length });
    for (const n of needs) {
      expect(n.targets.slice(0, 2)).toEqual([to.id, alternate.id]);
      if (n.attribute === 'fixedGobo') expect(n.targets).not.toContain(busy.id);
    }
    const prior = structuredClone(s);
    applyCadRoutes(
      s,
      id,
      replacement,
      excluded,
      needs.map((n) => ({ ...n, to: n.first === 10 ? alternate.id : to.id })),
    );
    for (const [i, cue] of s.cues.entries()) {
      const t = i === 9 || i === 11 ? alternate.id : to.id;
      const original = prior.cues[i].tracking?.[id]?.fixedGobo;
      const target = s.fixtures.find(f => f.id === t)!;
      expect(cue.tracking?.[t]?.fixedGobo).toEqual(original && {
        ...original,
        protected: true,
        transfers: [{
          ...original, cue: cue.id, first: i + 1, attribute: 'fixedGobo',
          ...(cue.callNumber !== undefined ? { callNumber: cue.callNumber } : {}),
          from: { id, name: from.name, mode: 'rivale-65', universe: 1, start: 1, channel: 35 },
          to: { id: t, name: target.name, mode: 'rivale-65', universe: 1,
            start: target.dmxChannel, channel: target.dmxChannel + 34 },
        }],
      });
      expect(cue.tracking?.[id]?.fixedGobo).toBeUndefined();
      expect(cue.tracking?.[busy.id]).toEqual(prior.cues[i].tracking?.[busy.id]);
    }
    const blade = s.cues[0].tracking?.[to.id].blade1a;
    expect(blade).toMatchObject({ ...gobo, value: 0.37, transfers: [{ from: { channel: 47 }, to: { channel: 112 } }] });
    expect(transferLines(blade)[0]).toBe(from.name + ' · U1.047 → ' + to.name + ' · U1.112');
    expect(() => validateShow(s)).not.toThrow();
  });
  it('protects assistant content, translates wheel tokens and closes adjacent moves on different heads', () => {
    const { s, needs, apply } = rig();
    s.fixtures[1] = applyPersonality(s.fixtures[1], mode('rivale-42'), true);
    s.cues[0].callNumber = 0.5;
    s.cues[0].tracking = { left: { fixedGobo: { kind: 'move', owner: 'assistant', value: gobo.value } } };
    s.cues[2].tracking = { left: { fixedGobo: { ...gobo, kind: 'restore', value: 'rivale-65:4' } } };
    s.cues[4].tracking = { left: { fixedGobo: release } };
    expect(needs().map((n) => [n.first, n.last, n.protected])).toEqual([
      [1, 2, false],
      [3, 4, true],
    ]);
    apply([route, { ...route, first: 3, to: 'other' }]);
    expect(s.cues[0].tracking).toMatchObject({
      right: { fixedGobo: { kind: 'move', owner: 'assistant', value: 'rivale-42:2', protected: true,
        transfers: [{ first: 1, callNumber: 0.5, cue: s.cues[0].id, value: 'rivale-65:2', toValue: 'rivale-42:2',
          to: { mode: 'rivale-42', channel: selectorChannel(s.fixtures[1], 'fixedGobo') } }] } },
    });
    expect(transferLines(s.cues[0].tracking?.right.fixedGobo)[1]).toContain('Cue 0.5');
    expect(s.cues[2].tracking?.right.fixedGobo).toMatchObject({
      value: null,
      kind: 'restore',
      owner: 'assistant',
      protected: true,
      transfers: [{ first: 1, value: 'rivale-65:2', generated: 'destination', owner: 'assistant' }],
    });
    expect(s.cues[2].tracking?.other.fixedGobo).toMatchObject({ ...gobo, kind: 'restore', value: 'rivale-65:4',
      transfers: [{ kind: 'restore', first: 3, protected: true }] });
    expect(s.cues[4].tracking).toMatchObject({ other: { fixedGobo: { ...release, protected: true,
      transfers: [{ ...release, first: 5, cue: s.cues[4].id }] } } });
    expect(() => validateShow(s)).not.toThrow();
  });
  it('transfers out-of-range values only, preventing source and destination leaks and retaining later ownership', () => {
    const { s, apply, needs } = rig();
    s.cues[0].tracking = { left: { zoom: { ...gobo, value: 18 } } };
    s.cues[2].tracking = { left: { zoom: { ...gobo, value: 48 } } };
    s.cues[4].tracking = { left: { zoom: { ...gobo, value: 21 } }, other: { zoom: { ...gobo, value: 10 } } };
    expect(needs()).toMatchObject([{ first: 3, last: 4, attribute: 'zoom', targets: ['right', 'other'] }]);
    const clone = structuredClone(s);
    apply([{ first: 3, attribute: 'zoom', to: 'right' }]);
    expect(trackedSource(s.cues, 3, 'left', 'zoom')?.value).toBeNull();
    expect(trackedSource(s.cues, 3, 'left', 'zoom')?.transfers).toMatchObject([
      { generated: 'source', first: 3, value: 48 },
    ]);
    expect(trackedSource(s.cues, 3, 'right', 'zoom')?.value).toBe(48);
    expect(trackedSource(s.cues, 4, 'right', 'zoom')?.value).toBeNull();
    expect(trackedSource(s.cues, 4, 'left', 'zoom')?.value).toBe(21);
    s.cues = clone.cues;
    const before = s.cues[4].tracking!.other.zoom;
    apply([{ first: 3, attribute: 'zoom', to: 'other' }]);
    expect(s.cues[4].tracking?.other.zoom).toEqual(before);
    expect(() => validateShow(s)).not.toThrow();
  });
  it('retains playback arbitration and refuses to split ownership across simultaneous stacks', () => {
    const { s, apply, needs } = rig();
    const x = { ...makeExecutor(7, s.cues.slice(0, 3)), trackingPriority: 50 };
    s.executors = [x];
    s.cues[0].tracking = { left: { fixedGobo: gobo } };
    x.steps[0].tracking = { left: { fixedGobo: { ...gobo, value: 'rivale-65:4' } } };
    x.steps[2].tracking = { left: { fixedGobo: release } };
    expect(needs().map((n) => [n.playback, n.first, n.last])).toEqual([
      [undefined, 1, 7],
      [7, 1, 2],
    ]);
    expect(needs().every(n => n.shared)).toBe(true);
    const backup = structuredClone(s);
    expect(() => apply([route, { ...route, playback: 7, to: 'other' }])).toThrow(/one destination/);
    expect(s).toEqual(backup);
    apply([route, { ...route, playback: 7 }]);
    expect(x.steps[0].tracking?.right.fixedGobo?.value).toBe('rivale-65:4');
    expect(x.steps[2].tracking?.right.fixedGobo).toMatchObject({ ...release, protected: true,
      transfers: [{ ...release, cue: x.steps[2].id, playback: 7, first: 3 }] });
    expect(transferLines(x.steps[2].tracking?.right.fixedGobo)[1]).toContain('Playback 7 · Step 3 · Release');
    expect(s.cues[0].tracking?.right.fixedGobo?.value).toBe(gobo.value);
    expect(() => validateShow(s)).not.toThrow();
  });
  it('suggests only a common receiver across playbacks, including later competing writes', () => {
    const { s, needs } = rig();
    const x = { ...makeExecutor(7, s.cues.slice(0, 3)), trackingPriority: 50 };
    s.executors = [x];
    s.cues[0].tracking = { left: { fixedGobo: gobo } };
    s.cues[1].tracking = { left: { fixedGobo: release } };
    s.cues[4].tracking = { right: { fixedGobo: gobo } };
    x.steps[1].tracking = { left: { fixedGobo: gobo } };
    expect(needs().map((n) => n.targets)).toEqual([['other'], ['other']]);
  });

  it('keeps property-like imported fixture IDs as own tracking rows', () => {
    const { s, apply } = rig();
    s.fixtures[1].id = '__proto__';
    s.cues[0].tracking = { left: { fixedGobo: gobo } };
    apply([{ ...route, to: '__proto__' }]);
    expect(Object.keys(s.cues[0].tracking!)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(s.cues[0].tracking!)).toBe(Object.prototype);
    expect(s.cues[0].tracking!['__proto__'].fixedGobo).toMatchObject({
      ...gobo, transfers: [{ to: { id: '__proto__' } }],
    });
  });

  it('rejects missing, duplicate, stale, malformed, inactive, excluded and colliding choices before any write', () => {
    const { s, needs, apply, excluded } = rig();
    s.cues[0].tracking = { left: { fixedGobo: gobo } };
    s.cues[2].tracking = { left: { fixedGobo: release } };
    s.cues[3].tracking = { left: { fixedGobo: gobo } };
    s.cues[4].tracking = { other: { fixedGobo: gobo } };
    const later = { ...route, first: 4 };
    expect(needs().map((n) => n.targets)).toEqual([['right', 'other'], ['right']]);
    const copy = structuredClone(s);
    for (const routes of [
      [route],
      [route, route],
      [route, later, later],
      [route, { ...later, first: 6 }],
      [route, { ...later, to: 'other' }],
      [route, { ...later, playback: 0 }],
      [route, { ...later, attribute: '__proto__' }],
      [route, { ...later, to: 'left' }],
    ]) {
      expect(() => apply(routes)).toThrow();
      expect(s).toEqual(copy);
    }
    excluded.add('other');
    s.fixtures[1].enabled = false;
    expect(needs()[0].targets).toEqual([]);
    expect(() => apply([route, later])).toThrow();
  });
  it('rejects claims from other playbacks, a carried value, or a write at an explicit release', () => {
    const { s, needs } = rig();
    const x = { ...makeExecutor(8, s.cues.slice(0, 3)), trackingPriority: 40 };
    s.executors = [x];
    x.steps[2].tracking = { right: { fixedGobo: gobo } };
    s.cues[0].tracking = { other: { fixedGobo: gobo } };
    s.cues[1].tracking = { left: { fixedGobo: gobo } };
    s.cues[2].tracking = { left: { fixedGobo: release } };
    expect(needs()[0].targets).toEqual([]);
    delete s.cues[0].tracking;
    s.cues[2].tracking.other = { fixedGobo: release };
    expect(needs()[0].targets).toEqual([]);
  });
  it('guards scoped timing, Assert, take and recipe bindings and ignores unrelated lanes', () => {
    const { s, needs } = rig();
    s.cues[0].tracking = { left: { fixedGobo: gobo } };
    s.cues[1].assert = { fixtures: { right: ['fixedGobo'], other: ['pan'] } };
    s.cues[1].marks = { other: { mode: 'early', lanes: ['pan', 'tilt'], delay: 0, duration: 1, settle: 0 } };
    expect(needs()[0].targets).toEqual(['other']);
    s.cues[3].transition = { individual: { other: { beam: { start: 0, end: 1, ease: 'smooth' } } } };
    expect(needs()[0].targets).toEqual([]);
    s.take = [{ executor: 'source', at: 0, action: 'release', target: { fixture: 'left', attr: 'all' } }];
    expect(needs()[0].reason).toMatch(/recorded/);
    delete s.take;
    s.cues[0].tracking = { left: { zoom: { ...gobo, value: 48 } } };
    const d = (s.desk = emptyDesk());
    d.groups = [{ n: 1, name: 'Focus', points: [{ id: 'left', x: 0, y: 0, z: 0 }] }];
    d.presets = [
      {
        n: 4,
        name: 'Spot',
        scope: 'global',
        models: [modelKey(s.fixtures[0])],
        attr: 'zoom',
        bpm: 0,
        master: 0,
        steps: [stepValue(12)],
      },
    ];
    s.cues[1].recipes = [{ group: 1, preset: 4, part: 0, spread: defaultSpread, timed: true }];
    expect(needs()[0].reason).toMatch(/recipe/);
  });
  it('keeps standalone release instructions, rejects a precision downgrade on a blade and retains untouched rows', () => {
    const { s, needs, apply } = rig();
    s.fixtures[1] = applyPersonality(s.fixtures[1], mode('rivale-42'), true);
    s.cues[0].tracking = {
      left: { blade1a: { ...gobo, value: 0.37 }, fixedGobo: release, level: { ...gobo, value: 0 } },
    };
    expect(needs().find((n) => n.attribute === 'blade1a')?.targets).toEqual(['other']);
    apply([route, { ...route, to: 'other', attribute: 'blade1a' }]);
    expect(s.cues[0].tracking?.left).toEqual({ level: { ...gobo, value: 0 } });
    expect(s.cues[0].tracking?.right.fixedGobo).toMatchObject({
      ...release, protected: true, transfers: [{ ...release, first: 1 }],
    });
    expect(() => validateShow(s)).not.toThrow();
  });
});
