import { describe, expect, it } from 'vitest';
import { mountChanges, mountDescription } from '../cadMountReview';
import { hang, moveHung, moveMember } from '../hanging';
import { createShow } from '../presets';
import { createPiece } from '../scenic';

function example() {
  const s = createShow('arena');
  s.venue = { width: 20, height: 12, depth: 10 };
  s.set = ['Rear', 'Front'].map((name, i) => ({
    ...createPiece('truss', s.venue), x: 10, y: 7, z: 7 - i * 5, name,
  }));
  const id = s.fixtures[0].id;
  return { id, show: hang(s, 0, [id], 'line', 1, 0.5) };
}

describe('CAD review of fixture supports', () => {
  it('distinguishes a rigid move from an edited offset on a rolled truss', () => {
    const { show, id } = example();
    const rolled = moveHung(show, [{ ...show.set![0], roll: -90, y: 6 }, show.set![1]]);
    expect(mountChanges(show, rolled).rows.size).toBe(0);
    const edited = moveMember(rolled, 0, id, [0.1, -0.75, 0]);
    const diff = mountChanges(show, edited);
    expect(diff.summary).toBe('1 mount offset changed');
    const row = diff.rows.get(id)!;
    expect(mountDescription(row.before)).toBe('Rear   /   X 0   Y -500   Z 0 mm');
    expect(mountDescription(row.after)).toBe('Rear   /   X 100   Y -750   Z 0 mm');
  });
  it('compares support identity even at the same world position, including detach and relink', () => {
    const { show, id } = example();
    const loose = hang(show, 0, [id], 'detach');
    const next = hang(loose, 1, [id], 'link');
    next.fixtures = [...next.fixtures].reverse();
    const diff = mountChanges(show, next);
    expect(diff.summary).toBe('1 support change');
    expect(mountDescription(diff.rows.get(id)?.after)).toBe('Front   /   X 0   Y -500   Z 5000 mm');
    expect(mountDescription(mountChanges(show, loose).rows.get(id)?.after)).toBe('Unlinked');
    expect(mountChanges(loose, next).rows.get(id)?.transfer).toBe(true);
  });
  it('ignores submillimetre exchange noise, renames, removals and unlinked fixtures', () => {
    const { show, id } = example();
    const edited = moveMember(show, 0, id, [0, -0.5001, 0]);
    const named = { ...edited, set: edited.set!.map(p => ({ ...p, name: 'Renamed' })) };
    expect(mountChanges(show, named).summary).toBe('');
    expect(mountChanges(show, { ...named, fixtures: [] }).rows.size).toBe(0);
    expect(mountChanges(show, { ...show, venue: { ...show.venue, height: 14 } }).rows.size).toBe(1);
  });
});
