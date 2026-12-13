import { describe, it, expect, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { exportBundle, importBundle, parseBundle, productionZip, readBundle, balanceCsv } from '../bundle';
import { balanceZones, neutralGrade } from '../balance';
import { makeExecutor } from '../executorDesign';
import { validateExecutors } from '../executors';
import { History } from '../history';
import { makeEntry, linkLayer, syncLibrary } from '../library';
import { mergeRig, validateShow, type Show } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { autoPatch } from '../patch';
import { alignSetRig } from '../setRig';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { applyTour, serializeTourShow } from '../tourShow';
import { freshTransfer, serializeTransfer } from '../tourData';
import { reviewSetTour } from '../tourSet';

const warm = { gain: 0.62, saturation: 1.35, hue: -45 };
const cool = { gain: 0, saturation: 2, hue: 180 };
const identity = { mode: 'identity' as const, roles: {}, pins: {} };

function rig(prefix = '') {
  const s = createShow('blank');
  s.fixtures = autoPatch([
    fixture('moving_head', 'truss', 0.3, 0.2, 0.4, { name: 'High', id: prefix + 'a' }),
    fixture('strip', 'floor', 0.6, 0.9, 0.6, { name: 'Low', id: prefix + 'b' }),
  ]);
  s.cues = s.cues.slice(0, 2).map((c) => ({ ...c, focus: {}, layers: [makeLayer({ target: 'truss' })] }));
  return validateShow(s);
}
function score(prefix = '') {
  const s = rig(prefix);
  const c = s.cues[1];
  c.balance = { truss: { ...warm }, all: { ...neutralGrade } };
  c.layers[0].mask = [s.fixtures[0].id];
  s.library = [makeEntry(s, 'color', 'Dusk', c.layers[0])];
  linkLayer(c.layers[0], s.library[0]);
  s.executors = [makeExecutor(19, s.cues)];
  s.executors[0].steps[1].balance = { moving: { ...cool } };
  return validateShow(s);
}
function intact(s: Show) {
  validateShow(s);
  expect(s.cues[0]).not.toHaveProperty('balance');
  expect(s.cues[1].balance).toEqual({ truss: warm, all: neutralGrade });
  expect(s.executors![0].steps[1].balance).toEqual({ moving: cool });
}

describe('cue and playback balance exchange', () => {
  it('keeps independent snapshots, palette updates, undo and persisted shows', () => {
    const s = score();
    const snapshot = makeExecutor(2, s.cues).steps[1];
    snapshot.balance!.truss!.gain = 2;
    intact(s);
    const update = parseBundle(exportBundle(s, 'library'));
    if (update.kind !== 'library') throw Error();
    update.library[0].values.colors = ['#000000', '#00ffff', '#ff0000'];
    const next = importBundle(s, update);
    syncLibrary(next);
    expect(next.executors![0].steps[1].layers[0].colors).toEqual(update.library[0].values.colors);
    intact(next);
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', { setItem: saved.set.bind(saved) });
    try {
      const h = new History(next, 'test');
      delete h.show.cues[1].balance;
      h.commit();
      h.move(false);
      intact(validateShow(JSON.parse(saved.get('test')!)));
      h.move(true);
      expect(h.show.cues[1].balance).toBeUndefined();
      expect(h.show.executors![0].steps[1].balance).toEqual({ moving: cool });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('round-trips the ZIP, native show, cue range and playback modules and lists distinct grades', async () => {
    const s = score();
    s.cues[1].name = '=Backlight';
    const bytes = productionZip(s);
    const files = unzipSync(bytes);
    const json = (file: string) => strFromU8(files[file]);
    intact(importBundle(rig(), await readBundle(new Blob([bytes]))));
    intact(JSON.parse(json('show.json')));
    const cues = parseBundle(json('modules/cues.json'));
    const steps = parseBundle(json('modules/playbacks.json'));
    const restored = importBundle(importBundle(rig('new'), cues), steps);
    intact(restored);
    expect(restored.cues[1].layers[0].mask).toEqual(['newa']);
    expect(restored.executors![0].steps[1].layers[0].mask).toEqual(['newa']);
    const range = parseBundle(exportBundle(s, 'cues', { first: 2, last: 2 }));
    const added = importBundle(restored, range, { mode: 'append' }).cues.at(-1)!;
    expect(added.balance).toEqual(s.cues[1].balance);
    expect(added.id).not.toBe(s.cues[1].id);
    const sheet = json('lighting/balance.csv');
    expect(sheet).toBe(balanceCsv(s).replace(/^\uFEFF/, ''));
    expect(sheet).toContain("'=Backlight");
    expect(sheet).toContain('"' + balanceZones.truss + '",0.62,1.35,-45');
    expect(sheet).toContain('"' + balanceZones.moving + '",0,2,180');
    expect(unzipSync(productionZip(rig()))).not.toHaveProperty('lighting/balance.csv');
  });

  it('rejects malformed grading in the native desk, JSON packages and imported steps', () => {
    const s = score();
    s.executors![0].steps[0].balance = { all: { ...warm, saturation: Infinity } };
    expect(() => validateExecutors(s)).toThrow(/balance/i);
    expect(() => exportBundle(s, 'show')).toThrow(/balance/i);
    for (const kind of ['show', 'cues', 'playbacks'] as const) {
      const wire = JSON.parse(exportBundle(score(), kind));
      const cue = kind === 'cues' ? wire.cues[0] : wire.executors[0].steps[1];
      for (const bad of [
        null,
        { unknown: warm },
        { all: { ...warm, hue: -181 } },
        { floor: { ...warm, extra: 0 } },
      ]) {
        cue.balance = bad;
        expect(() => parseBundle(JSON.stringify(wire))).toThrow(/balance/i);
        expect(() => importBundle(rig(), wire)).toThrow(/balance/i);
      }
    }
  });
});

describe('cue balance on a visiting rig', () => {
  it.each(['roles', 'fixtures'] as const)(
    'leaves grades on their destination zones across a same-size pin swap (%s)',
    (policy) => {
      const source = score(),
        destination = rig();
      const clean = applyTour(source, destination, identity, 'same', policy);
      expect(clean.warnings.join(' ')).not.toMatch(/balance/i);
      const result = applyTour(
        source,
        destination,
        { ...identity, pins: { a: ['b'], b: ['a'] } },
        'same',
        policy,
      );
      expect(result.show.cues[1].layers[0].mask).toEqual(['b']);
      intact(JSON.parse(serializeTourShow(result.show)));
      expect(result.warnings.join(' ')).toContain(balanceZones.truss);
      expect(result.warnings.join(' ')).toContain(balanceZones.moving);
      expect(result.warnings.join(' ')).not.toContain(balanceZones.all);
      expect(source.cues[1].layers[0].mask).toEqual(['a']);
      result.show.cues[1].balance!.truss!.gain = 0.1;
      intact(source);
    },
  );

  it('warns when unmasked roles move despite identical pins, without flagging frozen layers', () => {
    const source = score();
    const rules = { ...identity, roles: { truss: 'floor' as const }, pins: { a: ['a'], b: ['b'] } };
    delete source.cues[1].layers[0].mask;
    const moved = applyTour(source, rig(), rules, 'same', 'roles');
    expect(moved.show.cues[1].layers[0].target).toBe('floor');
    expect(moved.warnings.join(' ')).toMatch(/balance.*Overhead/i);
    expect(applyTour(source, rig(), rules, 'same', 'fixtures').warnings.join(' ')).not.toMatch(/balance/i);
  });

  it('keeps corrections authored on a guest-only wall without claiming the zone was reassigned', () => {
    const source = score(),
      target = rig();
    source.cues[0].balance = { matrix: { ...warm } };
    target.fixtures = autoPatch([
      ...target.fixtures,
      fixture('matrix', 'center', 0.5, 0.5, 0.9, { id: 'wall' }),
    ]);
    const result = applyTour(source, target, identity);
    expect(result.show.cues[0].balance).toEqual({ matrix: warm });
    expect(result.warnings.join(' ')).not.toMatch(/balance/i);
    expect(applyTour(source, rig(), identity).warnings.join(' ')).toContain(balanceZones.matrix);
  });

  it('warns on absent roles and playback-only fixture families after rig or module import', () => {
    const source = score(),
      destination = rig();
    destination.fixtures[0] = fixture('spot', 'wings', 0.3, 0.2, 0.4, { id: 'a', name: 'High' });
    destination.fixtures = autoPatch(destination.fixtures);
    const warnings: string[] = [];
    intact(importBundle(source, parseBundle(exportBundle(destination, 'rig')), { warnings }));
    intact(mergeRig(source, destination.fixtures));
    const tour = applyTour(source, destination, { ...identity, roles: { truss: 'wings' } });
    intact(tour.show);
    for (const messages of [tour.warnings, warnings]) {
      expect(messages.join(' ')).toMatch(/balance.*no enabled/i);
      expect(messages.join(' ')).toContain(balanceZones.truss);
      expect(messages.join(' ')).toContain(balanceZones.moving);
    }
    for (const kind of ['cues', 'playbacks'] as const) {
      const notices: string[] = [];
      importBundle(destination, parseBundle(exportBundle(source, kind)), { warnings: notices });
      expect(notices.join(' ')).toContain(kind === 'cues' ? balanceZones.truss : balanceZones.moving);
    }
  });

  it('preserves the set through ID alignment and a saved one-to-many transfer, including skipped songs', async () => {
    const first = score();
    const list = {
      ...emptySet(),
      items: [createSetItem(first), createSetItem(score('new')), { ...createSetItem(score()), skip: true }],
    };
    const aligned = alignSetRig(parseSet(serializeSet(list)));
    const target = rig();
    target.fixtures = autoPatch([
      ...target.fixtures,
      fixture('moving_head', 'truss', 0.9, 0.2, 0.4, { id: 'c' }),
    ]);
    const map = freshTransfer(first, target);
    map.rules.pins = { a: ['a', 'c'] };
    const result = await reviewSetTour(
      aligned,
      new Blob([serializeTransfer(first, map)]),
      new AbortController().signal,
    );
    expect(result.warnings.join(' ')).toMatch(/All enabled songs.*balance/i);
    const songs = parseSet(serializeSet(result.list)).items;
    for (const item of songs) intact(item.show);
    expect(songs[1].show.cues[1].layers[0].mask).toEqual(['a', 'c']);
    expect(songs[2]).toEqual(list.items[2]);
  });
});
