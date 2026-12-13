import { describe, expect, it } from 'vitest';
import { applyTour, serializeTourShow, TourSizeError } from '../tourShow';
import { type TourRules } from '../tourMap';
import { type Fixture, validateShow } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { makeEntry, linkLayer } from '../library';
import { makeExecutor } from '../executorDesign';
import { makeFx } from '../fx';
import { createPiece } from '../scenic';
import { buildPatch } from '../patch';
import { createStackDemo } from '../stackRecipes';
import { laneBounds } from '../timingDesk';

const rig = (id: string, group: Fixture['group'] = 'truss', extra: Partial<Fixture> = {}) =>
  fixture('moving_head', group, 0.4, 0.2, 0.3, { id, name: id, ...extra });
const identity: TourRules = { mode: 'identity', roles: {}, pins: {} };
const mapping: TourRules = {
  mode: 'identity',
  roles: {},
  pins: { a: ['right', 'left'], b: ['floor'], c: [] },
};
const pose = { pan: 33, tilt: -23 };

describe('Transfer size limits', () => {
  const spread: TourRules = { mode: 'spread', roles: {}, pins: {} };
  function oneToMany() {
    const src = createShow('blank'),
      dst = createShow('blank');
    src.fixtures = [rig('one')];
    // Under the character-count limit, but over it in UTF-8 after enough copies.
    dst.fixtures = Array.from({ length: 512 }, (_, i) =>
      rig('灯'.repeat(116) + i, 'truss', {
        name: 'Lamp ' + i,
        dmxUniverse: 1 + Math.floor(i / 64),
        dmxChannel: 1 + (i % 64) * 8,
      }),
    );
    return { src, dst };
  }

  it('rejects oversized frozen layers without changing either rig and still allows live group queries', () => {
    const { src, dst } = oneToMany();
    src.cues = Array.from({ length: 40 }, (_, i) => ({
      ...src.cues[0],
      time: i * 3,
      id: 'c' + i,
      layers: [makeLayer(), makeLayer(), makeLayer()],
    }));
    const before = JSON.stringify([src, dst, spread]);
    expect(() => applyTour(src, dst, spread, 'same', 'fixtures')).toThrow(
      /mask.*16 MiB.*Follow destination groups/,
    );
    expect(JSON.stringify([src, dst, spread])).toBe(before);
    const result = applyTour(src, dst, spread, 'same', 'roles');
    expect(result.show.cues.every((c) => c.layers.every((l) => l.mask === undefined))).toBe(true);
    expect(JSON.parse(serializeTourShow(result.show))).toEqual(result.show);
    expect(JSON.stringify([src, dst, spread])).toBe(before);
  });

  it('counts explicit masks on playback steps and unlinked groups even when dynamic layers are requested', () => {
    const { src, dst } = oneToMany();
    const cue = src.cues[0];
    cue.layers = [makeLayer({ mask: ['one'] }), makeLayer({ mask: ['one'] }), makeLayer({ mask: ['one'] })];
    src.executors = [makeExecutor(2, Array(28).fill(cue))];
    src.library = Array.from({ length: 12 }, (_, i) => makeEntry(src, 'group', 'Stored ' + i, cue.layers[0]));
    const before = JSON.stringify(src);
    expect(() => applyTour(src, dst, spread, 'same', 'roles')).toThrow(/mask.*16 MiB.*shared groups/);
    expect(JSON.stringify(src)).toBe(before);
  });

  it('charges only retained focus copies and lets the operator clear stored angles', () => {
    const { src, dst } = oneToMany();
    src.cues = Array.from({ length: 100 }, (_, i) => ({
      ...src.cues[0],
      time: i,
      id: 'cue' + i,
      focus: { one: { ...pose } },
    }));
    const before = JSON.stringify(src);
    expect(() => applyTour(src, dst, spread, 'copy', 'roles')).toThrow(
      /positions.*16 MiB.*Clear stored angles/,
    );
    expect(applyTour(src, dst, spread, 'clear', 'roles').lostFocus).toBe(100);
    expect(JSON.stringify(src)).toBe(before);
  });

  it('checks the complete compact, UTF-8 encoded show even without any expanded masks', () => {
    const src = createShow('strip120');
    src.duration = 512;
    const layers = Array.from({ length: 24 }, () => makeLayer({ name: '光'.repeat(256) }));
    src.cues = Array.from({ length: 512 }, (_, i) => ({
      ...src.cues[0],
      id: 'c' + i,
      time: i,
      notes: '灯'.repeat(4000),
      layers,
    }));
    expect(JSON.stringify(src).length).toBeLessThan(16 * 1024 * 1024);
    expect(() => applyTour(src, createShow('strip120'), spread, 'same', 'roles')).toThrow(TourSizeError);
    expect(src.cues[0].layers).toBe(layers);
    expect(layers[0].mask).toBeUndefined();
  });
});

function programmed() {
  const show = createShow('blank');
  show.name = 'Source songs';
  show.bpm = 131;
  show.master = 0.71;
  show.levels.truss = 0.6;
  show.fixtures = [rig('a'), rig('b', 'wings'), rig('c', 'floor')];
  show.set = [{ ...createPiece('truss', show.venue), fixtureId: 'a' }];
  const linked = makeLayer({
    target: 'all',
    mask: ['a', 'b'],
    name: 'Linked chorus',
    point: { x: 0.25, y: 0.91, depth: 0.14 },
  });
  const group = makeEntry(show, 'group', 'Front', linked),
    point = makeEntry(show, 'point', 'Singer', linked);
  const lost = makeLayer({ name: 'Lost', target: 'all', mask: ['c'] });
  const gone = makeEntry(show, 'group', 'Gone', lost);
  linkLayer(linked, group);
  linkLayer(linked, point);
  linkLayer(lost, gone);
  show.library = [group, point, gone];
  show.cues = show.cues.slice(0, 2);
  show.cues[0].layers = [
    linked,
    lost,
    makeLayer({ name: 'Narrow', mask: ['a', 'c'] }),
    makeLayer({ name: 'Stay empty', mask: [] }),
  ];
  show.cues[0].focus = { a: { ...pose }, b: { ...pose }, c: { ...pose } };
  show.cues[1].layers = [
    makeLayer({ target: 'all' }),
    makeLayer({ target: 'truss' }),
    makeLayer({ target: 'floor' }),
  ];
  show.cues[1].trigger = { kind: 'hit', signal: 'kick', value: 61 };
  show.executors = [makeExecutor(19, show.cues)];
  show.take = [{ at: 4, executor: show.executors[0].id, action: 'go' }];
  show.effects = [makeFx('haze', 0.1, 99, 131, 3)];
  return validateShow(show);
}
function receiving() {
  const show = createShow('blank');
  show.name = 'Different show';
  show.master = 0.2;
  show.venue = { width: 42, height: 22, depth: 17, backdrop: 'rock' };
  show.scenic = true;
  show.fixtures = [rig('left', 'wings'), rig('right', 'wings'), rig('floor', 'floor'), rig('spare', 'truss')];
  show.set = [{ ...createPiece('cylinder', show.venue), fixtureId: 'right' }];
  return validateShow(show);
}

describe('touring group and level review', () => {
  const redirect: TourRules = { mode: 'spread', roles: { truss: 'wings' }, pins: {} };
  function twoGroups() {
    const src = createShow('blank');
    src.fixtures = [rig('Left'), rig('Right', 'wings', { dmxChannel: 9 })];
    src.cues = src.cues.slice(0, 1);
    src.cues[0].layers = [makeLayer({ target: 'truss' }), makeLayer({ target: 'wings' })];
    const dest = structuredClone(src);
    dest.fixtures[0].group = 'wings';
    return { src, dest };
  }
  it('identifies new layer collisions in both a cue and playback even with every fixture assigned', () => {
    const { src, dest } = twoGroups();
    src.executors = [makeExecutor(7, src.cues)];
    const saved = structuredClone({ src, dest });
    const result = applyTour(src, dest, redirect);
    expect(result.unassigned).toEqual([]);
    expect(result.links.map((l) => l.targets)).toEqual([['Left'], ['Right']]);
    const merged = result.warnings.find((w) => w.includes('Merged group'));
    expect(merged).toContain('Follow fixture matches');
    expect(merged).toContain('(2)');
    expect(merged).toContain('Cue 1 · Overhead + Side towers → Side towers');
    expect(merged).toContain('Playback 7 / step 1');
    expect(result.show.cues[0].layers.map((l) => l.target)).toEqual(['wings', 'wings']);
    const frozen = applyTour(src, dest, redirect, 'same', 'fixtures');
    expect(frozen.show.cues[0].layers.map((l) => l.mask)).toEqual([['Left'], ['Right']]);
    expect(frozen.warnings).toEqual([]);
    expect({ src, dest }).toEqual(saved);
  });
  it('ignores existing overlaps, disabled and masked layers, skipped groups and selectors in separate cues', () => {
    const { src, dest } = twoGroups();
    src.cues[0].layers = [
      makeLayer({ target: 'all' }),
      makeLayer({ target: 'wings' }),
      makeLayer({ target: 'wings' }),
      makeLayer({ target: 'truss', mask: ['Left'] }),
      makeLayer({ target: 'truss', enabled: false }),
    ];
    src.cues.push({ ...src.cues[0], id: 'solo', time: 5, layers: [makeLayer({ target: 'truss' })] });
    expect(applyTour(src, dest, redirect).warnings.join(' ')).not.toContain('Merged group');
    src.cues[0].layers.push(makeLayer({ target: 'truss' }));
    expect(
      applyTour(src, dest, { ...redirect, roles: { truss: 'wings', wings: null } }).warnings.join(' '),
    ).not.toContain('Merged group');
    dest.fixtures[0].group = dest.fixtures[1].group = 'floor';
    expect(applyTour(src, dest, redirect).warnings.join(' ')).not.toContain('Merged group');
  });
  it('spots a change of membership even when every ID matches and group sizes are unchanged', () => {
    const { src, dest } = twoGroups();
    dest.fixtures[1].group = 'truss';
    const result = applyTour(src, dest, identity);
    expect(result.links.every((l) => l.reason === 'id')).toBe(true);
    expect(result.warnings.join(' ')).toContain(
      'different lights from the fixture matches for Overhead, Side towers',
    );
    expect(result.warnings.join(' ')).not.toContain('Merged group');
    expect(applyTour(src, src, identity).warnings).toEqual([]);
    expect(applyTour(src, dest, identity, 'same', 'fixtures').warnings).toEqual([]);
  });
  it('flags fader and enable changes even on frozen masks using the source song levels', () => {
    const { src, dest } = twoGroups();
    src.levels.truss = 0.75;
    src.levels.wings = 0.25;
    src.fixtures[1].enabled = false;
    const result = applyTour(src, dest, redirect, 'same', 'fixtures');
    const levels = result.warnings.find((w) => w.includes('group faders'));
    expect(levels).toContain('Left → Left (75% → 25%)');
    expect(levels).toContain('Right → Right (0% → 25%)');
    expect(result.show.levels).toEqual(src.levels);
  });
  it('reviews normalized focus after a manual reassignment on the same rig', () => {
    const { src } = twoGroups();
    src.cues[0].layers[0].point = { x: 0.8, y: 0.9, depth: 0.3 };
    const result = applyTour(
      src,
      src,
      { ...identity, pins: { Left: ['Right'], Right: ['Left'] } },
      'same',
      'fixtures',
    );
    expect(result.warnings.join(' ')).toContain('Normalized focus points');
    expect(applyTour(src, src, identity).warnings).toEqual([]);
  });
});

describe('touring group timing', () => {
  const early = { start: 0.1, end: 0.5 },
    late = { start: 0.6, end: 1 };
  function score() {
    const s = createShow('blank');
    s.fixtures = [rig('a'), rig('b', 'wings')];
    s.cues = s.cues.slice(0, 1);
    const c = s.cues[0];
    c.layers = [makeLayer({ target: 'truss' }), makeLayer({ target: 'wings' })];
    c.fade = 4;
    c.transition = {
      groups: { truss: { ...early }, wings: { ...late } },
      up: { start: 0.25, end: 1, ease: 'smooth' },
      order: 'left',
      stagger: 0.5,
    };
    return s;
  }

  it('swaps roles simultaneously on cues and independent playback steps without moving the fade', () => {
    const src = score(),
      dst = score();
    dst.fixtures[0].group = 'wings';
    dst.fixtures[1].group = 'truss';
    src.executors = [makeExecutor(3, src.cues)];
    src.executors[0].steps[0].transition!.groups!.truss!.start = 0.2;
    const rules: TourRules = { ...identity, roles: { truss: 'wings', wings: 'truss' } };
    const before = structuredClone({ src, dst, rules });
    const { show, warnings } = applyTour(src, dst, rules);
    expect(warnings).toEqual([]);
    expect(show.cues[0].transition).toEqual({
      ...src.cues[0].transition,
      groups: { truss: late, wings: early },
    });
    expect(show.cues[0].layers.map((l) => l.target)).toEqual(['wings', 'truss']);
    expect(show.executors![0].steps[0].transition!.groups).toEqual({
      truss: late,
      wings: { ...early, start: 0.2 },
    });
    expect(show.cues[0].fade).toBe(4);
    expect(laneBounds(show, show.cues[0], 'up', 0)).toEqual(laneBounds(src, src.cues[0], 'up', 0));
    expect(JSON.parse(serializeTourShow(show))).toEqual(show);
    expect({ src, dst, rules }).toEqual(before);
  });

  it('fans out timing to fixture matches, including pins that override a skipped group', () => {
    const src = score(),
      dst = receiving();
    src.fixtures.pop();
    src.cues[0].layers = [makeLayer({ mask: ['a'] })];
    const rules: TourRules = { ...identity, roles: { truss: null }, pins: { a: ['left', 'floor'] } };
    const { show, warnings } = applyTour(src, dst, rules, 'same', 'fixtures');
    const windows = show.cues[0].transition!.groups!;
    // The occupied bank wins over a different, unused preset on the incoming group.
    expect(windows).toEqual({ wings: early, floor: early });
    expect(warnings.join(' ')).toContain('Side towers (kept Overhead timing)');
    windows.wings!.start = 0;
    expect(windows.floor).toEqual(early);
    expect(src.cues[0].transition!.groups!.truss).toEqual(early);
    const dynamic = applyTour(src, dst, { ...rules, roles: { truss: 'wings' } });
    expect(dynamic.show.cues[0].transition!.groups).toEqual({ wings: early });
    expect(dynamic.warnings.join(' ')).toContain('Overhead follows the group route');
  });

  it.each(['roles', 'fixtures'] as const)(
    'reviews conflicting %s windows and merges identical ones',
    (policy) => {
      const src = score(),
        dst = score();
      dst.fixtures[0].group = 'wings';
      src.executors = [makeExecutor(7, src.cues)];
      const rules: TourRules = { ...identity, roles: { truss: 'wings' } };
      const result = applyTour(src, dst, rules, 'same', policy);
      expect(result.show.cues[0].transition!.groups).toEqual({ wings: late });
      const review = result.warnings.find((w) => w.includes('Conflicting group timing'));
      expect(review).toContain('Cue 1 · Side towers + Overhead → Side towers (kept Side towers timing)');
      expect(review).toContain('Playback 7 / step 1');
      delete src.executors;
      src.cues[0].transition!.groups!.wings = { ...early };
      const same = applyTour(src, dst, rules, 'same', policy);
      expect(same.show.cues[0].transition!.groups).toEqual({ wings: early });
      expect(same.warnings.join(' ')).not.toContain('Conflicting group timing');
      delete src.cues[0].transition!.groups!.wings;
      const widened = applyTour(src, dst, rules, 'same', policy);
      expect(widened.show.cues[0].transition!.groups).toEqual({ wings: early });
      expect(widened.warnings.join(' ')).toContain('fixtures with no previous group delay');
    },
  );

  it('reports dropped windows, strips empty overrides and preserves unrelated timing', () => {
    const src = score(),
      dst = score();
    const rules: TourRules = { ...identity, roles: { truss: null, wings: null } };
    src.executors = [makeExecutor(2, src.cues)];
    src.executors[0].steps[0].transition = { groups: { truss: early } };
    for (const policy of ['roles', 'fixtures'] as const) {
      const { show, warnings } = applyTour(src, dst, rules, 'same', policy);
      expect(show.cues[0].transition).toEqual({
        up: src.cues[0].transition!.up,
        order: 'left',
        stagger: 0.5,
      });
      expect(show.executors![0].steps[0]).not.toHaveProperty('transition');
      expect(warnings.join(' ')).toContain('Removed group timing with no destination assignment (3)');
      expect(validateShow(show)).toBe(show);
    }
  });
});

describe('touring a programmed show', () => {
  it('expands explicit masks and group links across cues and playback steps while preserving the original program', () => {
    const src = programmed(),
      dst = receiving();
    const saved = structuredClone({ src, dst, mapping });
    // This rig has overlapping addresses. Its draft must remain reviewable.
    expect(buildPatch(dst.fixtures).valid).toBe(false);
    const result = applyTour(src, dst, mapping);
    const { show } = result;
    expect(validateShow(show)).toBe(show);
    for (const k of ['name', 'duration', 'bpm', 'levels', 'master', 'take', 'effects'] as const)
      expect(show[k]).toEqual(src[k]);
    for (const k of ['fixtures', 'venue', 'scenic', 'set'] as const) expect(show[k]).toEqual(dst[k]);
    expect(show.library![0].values.mask).toEqual(['right', 'left', 'floor']);
    expect(show.library![1]).toEqual(src.library![1]);
    expect(show.library![2].values.mask).toEqual([]);
    for (const cues of [show.cues, show.executors![0].steps]) {
      const layers = cues[0].layers;
      expect(layers.map((l) => l.mask)).toEqual([['right', 'left', 'floor'], [], ['right', 'left'], []]);
      expect(layers[0].point).toEqual(src.cues[0].layers[0].point);
      expect(layers[0].links).toEqual(src.cues[0].layers[0].links);
      expect(cues[0].focus).toEqual({});
      expect(cues[1].trigger).toEqual(src.cues[1].trigger);
      expect(cues[1].layers.every((l) => l.mask === undefined)).toBe(true);
    }
    expect(result.unassigned).toEqual(['spare']);
    expect(result.lostFocus).toBe(6);
    expect(result.emptyLayers).toBe(4);
    expect(result.warnings.join(' ')).toMatch(/partial|part of their selection/);
    expect(result.warnings.join(' ')).toContain('Gone');
    expect(result.warnings.join(' ')).toContain('Playback 19 / step 1');
    show.venue.width = 5;
    show.fixtures[0].name = 'Edited';
    show.set![0].name = 'Edited';
    show.effects![0].name = 'Edited';
    show.cues[0].layers[0].point!.x = 0.8;
    show.take![0].at = 2;
    result.links[0].targets.reverse();
    expect({ src, dst, mapping }).toEqual(saved);
  });
  it('locks every ordinary source layer in fixture mode, including all, cross-group clones and skips', () => {
    const result = applyTour(programmed(), receiving(), mapping, 'clear', 'fixtures');
    const { show } = result;
    for (const cue of [show.cues[1], show.executors![0].steps[1]]) {
      expect(cue.layers.map((l) => l.mask)).toEqual([['right', 'left', 'floor'], ['right', 'left'], []]);
    }
    expect(result.emptyLayers).toBe(6);
    expect(result.warnings.join(' ')).not.toContain('Dynamic');
    expect(result.links[0].targets).not.toBe(show.cues[1].layers[1].mask);
    expect(show.cues[1].layers[1].mask).not.toBe(show.executors![0].steps[1].layers[1].mask);
  });
  it('retains live role queries, redirects the specified groups and makes a skipped group explicitly empty', () => {
    const dst = receiving();
    dst.fixtures
      .filter((f) => f.group === 'wings')
      .forEach((f) => {
        f.enabled = false;
      });
    const result = applyTour(programmed(), dst, { ...mapping, roles: { truss: 'wings', floor: null } });
    const [all, wings, excluded] = result.show.cues[1].layers;
    expect(all.mask).toBeUndefined();
    expect(all.target).toBe('all');
    expect(wings.target).toBe('wings');
    expect(wings.mask).toBeUndefined();
    expect(excluded.mask).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/disabled fixtures/);
    expect(result.warnings.join(' ')).toContain('Dynamic');
  });
  it('warns for absent dynamic targets and unresolved destination anchors without guessing new anchors', () => {
    const dst = receiving();
    dst.fixtures = [rig('unrelated', 'wings')];
    const result = applyTour(programmed(), dst, identity);
    expect(result.show.set![0].fixtureId).toBe('right');
    expect(result.warnings.join(' ')).toContain('missing fixture anchors');
    expect(result.warnings.join(' ')).toContain('no destination match');
    expect(result.show.cues[1].layers[1].mask).toBeUndefined();
    expect(result.emptyLayers).toBe(12);
    delete dst.set;
    expect(applyTour(programmed(), dst, identity).show).not.toHaveProperty('set');
  });
  it('keeps positions after address changes only when IDs, model, pose and room still match', () => {
    const source = programmed(),
      destination = structuredClone(source);
    destination.fixtures[0].dmxChannel = 123;
    destination.fixtures[1].x = 0.8;
    destination.fixtures[2].rotation = 12;
    const result = applyTour(source, destination, identity);
    expect(result.lostFocus).toBe(4);
    for (const c of [result.show.cues[0], result.show.executors![0].steps[0]])
      expect(c.focus).toEqual({ a: pose });
    destination.venue.width += 5;
    expect(applyTour(source, destination, identity).lostFocus).toBe(6);
    expect(applyTour(source, source, identity, 'clear').lostFocus).toBe(6);
  });
  it('only copies explicit pan and tilt onto compatible axes within range, including a one-to-many clone', () => {
    const destination = receiving();
    destination.fixtures[0].personality = {
      manufacturer: 'Theatre',
      name: 'Small head',
      mode: 'Three',
      cells: 1,
      panRange: 60,
      tiltRange: 100,
      channels: [
        { name: 'Level', role: 'dimmer' },
        { name: 'Pan', role: 'pan' },
        { name: 'Tilt', role: 'tilt' },
      ],
    };
    destination.fixtures[2] = fixture('strip', 'floor', 0.4, 0.3, 0.4, { id: 'floor' });
    const result = applyTour(programmed(), destination, mapping, 'copy');
    expect(result.show.cues[0].focus).toEqual({ right: pose });
    expect(result.lostFocus).toBe(4);
    expect(result.warnings.join(' ')).toContain('raw pan and tilt');
    expect(result.warnings.join(' ')).toContain('additional destinations');
    destination.fixtures[0].personality.panRange = 180;
    const clone = applyTour(programmed(), destination, mapping, 'copy').show;
    expect(clone.executors![0].steps[0].focus).toEqual({ left: pose, right: pose });
    clone.cues[0].focus.left.pan = 0;
    expect(clone.cues[0].focus.right.pan).toBe(33);
    clone.fixtures[0].personality!.channels[0].name = 'Modified';
    expect(destination.fixtures[0].personality.channels[0].name).toBe('Level');
  });
  it('refuses ambiguous assignments and unknown policies', () => {
    const source = programmed(),
      dest = receiving();
    expect(() => applyTour(source, dest, { ...mapping, pins: { a: ['left'], b: ['left'] } })).toThrow();
    expect(() => applyTour(source, dest, identity, 'invalid' as 'copy')).toThrow();
    expect(() => applyTour(source, dest, identity, 'same', 'invalid' as 'roles')).toThrow();
  });
  it('ignores stale cue focus even if its old ID is present in the new venue', () => {
    const source = programmed();
    source.cues[1].focus.spare = { ...pose };
    const result = applyTour(source, receiving(), mapping, 'copy');
    expect(result.show.cues[1].focus).toEqual({});
    expect(result.lostFocus).toBe(3);
    expect(result.unassigned).toEqual(['spare']);
  });
  it('resolves a formerly unmasked group from source members and keeps authoritative empty masks', () => {
    const source = programmed(),
      dst = receiving();
    source.cues[1].layers[1].target = 'center';
    const out = applyTour(source, dst, { ...mapping, roles: { floor: null } }, 'same', 'fixtures');
    expect(out.show.cues[1].layers[1].mask).toEqual([]);
    expect(out.show.cues[0].layers[3].mask).toEqual([]);
    expect(out.show.cues[0].layers[0].mask).toEqual(['right', 'left', 'floor']);
  });
  it('keeps dynamic role levels but detects the disabled-only destination in a playback step', () => {
    const source = programmed(),
      dst = receiving();
    dst.fixtures[3].enabled = false;
    const result = applyTour(source, dst, mapping);
    const warning = result.warnings.find((w) => w.includes('disabled fixtures'));
    expect(warning).toContain('Playback 19 / step 2');
    expect(result.show.levels).toEqual(source.levels);
    expect(result.show.fixtures[3].enabled).toBe(false);
  });
  it('transfers all 20 stack cues to the festival plot without modifying its source', () => {
    const source = createStackDemo(),
      dest = createStackDemo('amphitheatre');
    const result = applyTour(source, dest, { mode: 'spread', roles: {}, pins: {} }, 'same', 'fixtures');
    expect(result.show.fixtures.length).toBe(400);
    expect(result.show.cues.map((c) => c.trigger)).toEqual(source.cues.map((c) => c.trigger));
    expect(result.show.cues.every((c) => c.layers.every((l) => l.mask !== undefined))).toBe(true);
    expect(result.show.cues[1].layers[0].point).toEqual(source.cues[1].layers[0].point);
    expect(source.cues[0].layers[0].mask).toBeUndefined();
  });
});
