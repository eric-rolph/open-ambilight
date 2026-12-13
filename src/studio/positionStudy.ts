import { createPiece, type SetPiece } from './scenic';
import { createShow } from './presets';
import { validateShow } from './model';

// Reuse the patch and cue data. The bars fit the existing trim and spacing,
// so opening the exercise never snaps lamps to a different row.
export function positionStudy(theatre = false) {
  const s = createShow(theatre ? 'theatre' : 'amphitheatre');
  const v = s.venue;
  const pieces: SetPiece[] = [];
  function row(name: string, start: number, n: number, tower = false) {
    const members = s.fixtures.slice(start, start + n);
    const a = members[0],
      b = members[n - 1];
    const span = tower ? (b.y - a.y) * v.height : (b.x - a.x) * v.width;
    const drop = tower ? 0 : 0.5;
    pieces.push({
      ...createPiece('truss', v),
      name,
      x: ((a.x + b.x) * v.width) / 2,
      y: (1 - (a.y + b.y) / 2) * v.height + drop,
      z: a.depth * v.depth,
      width: span + 1,
      roll: tower ? -90 : 0,
      hung: members.map((f) => f.id),
    });
  }
  if (theatre) {
    row('Front of house', 0, 12);
    row('Specials', 12, 8);
    row('Backlight', 20, 8);
  } else {
    for (let i = 0; i < 4; i++) row('Truss ' + (i + 1), i * 24, 24);
    for (let i = 0; i < 6; i++) row('Tower ' + (i < 3 ? 'L' : 'R') + ((i % 3) + 1), 96 + i * 8, 8, true);
  }
  return validateShow({
    ...s,
    set: pieces,
    scenic: false,
    name: theatre ? 'Theatre · Lighting positions' : 'Festival · Lighting positions',
  });
}
