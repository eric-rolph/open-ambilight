import { describe, expect, it } from 'vitest';
import { NIL } from 'uuid';
import { positionUpdate } from '../mvrPositions';
import { createShow, fixture } from '../presets';
import { validateShow } from '../model';

const a = 'a1ed9865-772f-41c2-afc7-d41946f6eeb6';
const b = 'bdd115a4-ddbc-4b80-a032-b8ae6c4a1101';
const venue = { width: 24, depth: 16, height: 12 };
const lamp = (id: string) => fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id });

function project() {
  const show = createShow('blank');
  show.venue = { ...venue };
  show.fixtures = [
    { ...lamp('local'), mvr: {sourceId: a, fixtureId: 'F-1'}, pan: 50, rotation: 23, enabled: false },
    { ...lamp(b), dmxUniverse: 4, dmxChannel: 123 },
  ];
  show.cues[0].focus = { local: {pan: 67, tilt: 13} };
  return validateShow(show);
}

describe('MVR update positions only', () => {
  it('matches source and local UUIDs across case and order, preserving all other show data', () => {
    const show = project();
    const rig = {
      fixtures: [
        { ...lamp('source'), mvr: {sourceId: b.toUpperCase()}, y: 0.25, depth: 1 },
        { ...lamp(a.toUpperCase()), name: 'Tour', group: 'wings' as const, x: 0, y: 0, depth: 0 },
      ],
      venue: { width: 12, depth: 8, height: 6 },
    };
    const original = structuredClone({show,rig});
    const result = positionUpdate(show, rig);
    expect({show,rig}).toEqual(original);
    expect(result).toMatchObject({matched: 2, changed: 2, ignored: 0, unmatched: 0});
    expect(validateShow(result.show)).toEqual({
      ...show, fixtures: [
        { ...show.fixtures[0], x: 0.25, y: 0.5, depth: 0.25 },
        { ...show.fixtures[1], x: 0.5, y: 0.625, depth: 0.75 },
      ],
    });
    const again = positionUpdate(result.show, rig);
    expect(again.changed).toBe(0);
    expect(again.show).toBe(result.show);
  });

  it('never guesses from identical names, local labels, nil UUIDs or unassigned positions', () => {
    const show = project();
    show.fixtures.push(lamp(NIL), lamp('same label'));
    const rig = {venue, fixtures:[lamp('local'), lamp(NIL), lamp('same label')]};
    const result = positionUpdate(show, rig);
    expect(result).toMatchObject({matched: 0, changed: 0, ignored: 3, unmatched: 4});
    expect(result.show).toBe(show);
  });

  it('counts unchanged matches and ignores unpaired units even outside the active venue', () => {
    const result = positionUpdate(project(), {
      fixtures: [{...lamp('other'), x: 1}, {...lamp(b), y: 0.75}],
      venue: {width: 48, depth: 32, height: 24},
    });
    expect(result).toMatchObject({matched: 1, changed: 0, ignored: 1, unmatched: 1});
  });

  it('rejects ambiguous source or active UUIDs, including copied fixture metadata', () => {
    const show = project();
    expect(() => positionUpdate(show, {venue, fixtures:[lamp(a), lamp(a.toUpperCase())]})).toThrow(/ambiguous.*UUID/i);
    show.fixtures.push({...show.fixtures[0],id:'copy'});
    expect(() => positionUpdate(show, {venue, fixtures:[lamp(a)]})).toThrow(/ambiguous.*UUID/i);
  });

  it.each([{x: 0}, {x: 1}, {depth: 1}, {y: 0}, {depth: NaN}, {y: 1.001}])(
    'rejects invalid or out-of-bounds positions atomically (%o)', fields => {
      const show = project(), original = structuredClone(show);
      const rig = {
        fixtures: [{...lamp(a), y: 0.9}, {...lamp(b), ...fields}],
        venue: {width: 48, depth: 32, height: 24},
      };
      expect(() => positionUpdate(show, rig)).toThrow(/outside the venue/);
      expect(show).toEqual(original);
    },
  );
});
