import { expect, it } from 'vitest';
import { moveHung } from '../hanging';
import { validateShow } from '../model';
import { buildPatch } from '../patch';
import { createShow, rig } from '../presets';
import { freshTransfer, rigTemplates } from '../tourData';
import { applyTour } from '../tourShow';
import { isVenueStudy } from '../venueStudies';

const examples = [
  ['redrocks', 64, 400],
  ['sydney', 40, 64],
  ['orlando', 12, 72],
] as const;

it.each(examples)('%s keeps house positions, addresses and IDs when adding the tour', (room, n, total) => {
  const house = createShow(room + '-house');
  const full = createShow(room);
  expect(house.fixtures).toHaveLength(n);
  expect(full.fixtures).toHaveLength(total);
  expect(full.fixtures.slice(0, n)).toEqual(house.fixtures);
  expect(full.set!.slice(0, house.set!.length)).toEqual(house.set);
  expect(full.fixtures.slice(n).every(f => f.name.startsWith('Tour · '))).toBe(true);
  expect(house.fixtures.every(f => f.name.startsWith('House · '))).toBe(true);
  for (const key of [room, room + '-house']) {
    expect(isVenueStudy(key)).toBe(true);
    expect(rigTemplates).toHaveProperty(key);
    const s = createShow(key);
    expect(s.fixtures).toEqual(rig(key));
    expect(buildPatch(s.fixtures).errors).toEqual([]);
    const mounted = s.set!.flatMap(p => p.hung ?? []);
    expect(mounted.sort()).toEqual(s.fixtures.map(f => f.id).sort());
    expect(validateShow(JSON.parse(JSON.stringify(s)))).toEqual(s);
  }
});

it.each(examples)('%s moves the tour bar with its attached lights and leaves house fixtures alone', room => {
  const s = createShow(room);
  const bar = s.set!.find(p => p.kind === 'truss' && p.name.startsWith('Tour · '))!;
  const moved = moveHung(s, s.set!.map(p => p === bar ? { ...p, y: p.y - 0.25 } : p));
  validateShow(moved);
  moved.fixtures.forEach((f, i) => {
    const before = s.fixtures[i];
    if (bar.hung!.includes(f.id)) {
      expect(f.y).toBeCloseTo(before.y + 0.25 / s.venue.height, 8);
      expect(f.dmxChannel).toBe(before.dmxChannel);
      expect(f.dmxUniverse).toBe(before.dmxUniverse);
    } else expect(f).toEqual(before);
  });
});

it.each(examples)('%s keeps all set links when transferring music from the arena', room => {
  const before = createShow('arena'), destination = createShow(room);
  const options = freshTransfer(before, destination);
  const { show } = applyTour(before, destination, options.rules);
  expect(show.set).toEqual(destination.set);
  expect(show.cues.map(c => c.time)).toEqual(before.cues.map(c => c.time));
  expect(validateShow(show)).toBe(show);
});

it('accepts only known study names and distinguishes the two venue packages', () => {
  for (const key of [null, undefined, 'redrocks-house-house', 'constructor', 'toString', 'sydney-tour'])
    expect(isVenueStudy(key)).toBe(false);
});
