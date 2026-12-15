import type { Fixture, Venue } from './model';
import { aimAtPoint } from './heads';
import { autoPatch } from './patch';
import { rockRoom } from './rockPlots';
import { createPiece, type SetPiece } from './scenic';
import type { fixture } from './presets';

// Editorial design exercises. See docs/venue-studies.md for the sources and
// the distinction between published room details and our invented plot.
export const venueNames = {
  redrocks: 'Red Rocks',
  sydney: 'Sydney Opera House · Concert Hall',
  orlando: 'Kia Center · Orlando',
};
type Room = keyof typeof venueNames;
type Study = Room | `${Room}-house`;
export const venueTemplates = Object.fromEntries(
  Object.entries(venueNames).flatMap(([id, name]) => [
    [id, name + ' · House + tour'],
    [id + '-house', name + ' · House'],
  ]),
);
export const isVenueStudy = (key?: string | null): key is Study => !!key && Object.hasOwn(venueTemplates, key);
export const roomOf = (key: Study) => key.split('-')[0] as Room;
export const venueNotes = {
  redrocks: 'A canyon study with a sample local rig. Add the tour for the LED wall, extra trusses and floor beams.',
  sydney: 'Sixteen lighting pods with wash and profile proxies, plus eight side movers. The tour adds two bars and footlights.',
  orlando: 'End stage with 12 spot proxies brought inside the drawing for rehearsal. The tour adds a three-truss rig and backline.',
};
const rooms: Record<Room, Venue> = {
  redrocks: rockRoom,
  sydney: { width: 14.5, height: 10, depth: 12.3, backdrop: 'stage' },
  orlando: { width: 18, height: 11, depth: 12, backdrop: 'stage' },
};

export function venuePlot(key: Study, lamp: typeof fixture, festival: () => Fixture[], keepFestivalIds = false) {
  const room = roomOf(key);
  const venue = { ...rooms[room] };
  const { width: w, height: h, depth: d } = venue;
  const set: SetPiece[] = [];
  const lights: Fixture[] = [];
  let owner: 'House' | 'Tour' = 'House';
  const series = `venue-${room}-`;
  // House comes first even in the larger package. Its addresses, IDs and
  // physical transforms stay stable through transfer and project exchange.
  function piece(kind: SetPiece['kind'], name: string, props: Partial<SetPiece>, fixtures: Fixture[] = []) {
    const title = owner + ' · ' + name;
    const p = {
      ...createPiece(kind, venue),
      id: series + 'piece-' + (set.length + 1),
      name: title,
      color: owner === 'House' ? '#899cb3' : '#b69378',
      ...props,
    };
    if (fixtures.length) {
      p.hung = fixtures.map((f, i) => {
        const id = keepFestivalIds && room === 'redrocks' ? f.id : series + 'light-' + (lights.length + 1);
        lights.push({
          ...f, id, name: owner + ' · ' + f.name,
          circuit: title + ' / ' + (1 + Math.floor(i / 4)),
        });
        return id;
      });
    }
    set.push(p);
  }
  function line(name: string, lamps: Fixture[], type: 'fly' | 'tower' | 'floor' | 'panel' = 'fly') {
    const first = lamps[0], last = lamps.at(-1)!;
    const floor = type === 'floor', tower = type === 'tower', panel = type === 'panel';
    const size = floor ? Math.min(0.2, (1 - first.y) * h * 0.6) : 0.3;
    piece(floor ? 'box' : 'truss', name, {
      x: (first.x + last.x) * w / 2,
      y: floor ? size / 2 : (1 - first.y) * h + (tower ? (first.y - last.y) * h / 2 : panel ? 0.68 : 0.44),
      z: first.depth * d + (tower ? 0.38 : 0),
      width: (tower ? Math.abs(first.y - last.y) * h : Math.abs(first.x - last.x) * w) + 0.82,
      height: size, depth: floor ? 0.46 : size, roll: tower ? -90 : 0,
    }, lamps);
  }
  const row = (name: string, count: number, y: number, depth: number, kind: Fixture['kind'], group: Fixture['group'],
    props: Partial<Fixture> = {}, left = 0.08, right = 0.92) =>
    Array.from({ length: count }, (_, i) => {
      const x = left + (right - left) * (i / (count - 1));
      return lamp(kind, group, x, y, depth, {
        name: name + ' ' + (i + 1), pan: (0.5 - x) * 95, tilt: 22, zoom: 16, ...props,
      });
    });

  if (room === 'redrocks') {
    const bank = festival();
    const bar = (i: number) => line('Truss ' + (i + 1), bank.slice(i * 24, i * 24 + 24));
    const tower = (i: number) => line('Tower ' + (i < 3 ? 'L' : 'R') + (i % 3 + 1),
      bank.slice(96 + i * 8, 104 + i * 8), 'tower');
    bar(0);
    bar(3);
    tower(0);
    tower(3);
    for (const x of [0.035, 0.965]) {
      for (const z of [0.12, 0.9]) {
        piece('cylinder', (x < 0.5 ? 'Left' : 'Right') + (z < 0.5 ? ' front post' : ' rear post'), {
          x: x * w, y: h / 2, z: z * d, width: 0.42, height: h, depth: 0.42, color: '#414756',
        });
      }
    }
    if (room === key) {
      owner = 'Tour';
      bar(1);
      bar(2);
      [1, 2, 4, 5].forEach(tower);
      line('Rock wash', bank.slice(144, 168), 'floor');
      line('Floor beams', bank.slice(168, 192), 'floor');
      line('Video wall', bank.slice(192, 320), 'panel');
      line('Upper pixels', bank.slice(320, 344));
      line('Lower pixels', bank.slice(344, 368));
      line('Apron', bank.slice(368), 'floor');
      piece('box', 'Artist riser', { x: w / 2, y: 0.4, z: d * 0.42, width: 6.4, height: 0.8, depth: 3.6, color: '#303344' });
    }
  } else if (room === 'sydney') {
    for (let i = 0; i < 16; i++) {
      const x = 0.14 + 0.24 * (i % 4), z = 0.11 + 0.24 * Math.floor(i / 4), name = 'Pod ' + (i + 1);
      // Stagger front and back keys across the playing area. Solving from
      // actual fixture offsets keeps a negative tilt from reversing the pan.
      const bank = Math.floor(i / 4);
      const wash = lamp('spot', 'ambient', x - 0.025, 0.14, z, {
        name: name + ' wash', focus: 'Stage wash', zoom: 35,
      });
      const profile = lamp('moving_head', 'truss', x + 0.025, 0.14, z, {
        name: name + ' profile', zoom: 16,
      });
      const key = { x: .5 + .88 * (x - .5), y: 1, depth: [.43, .69, .18, .54][bank] };
      const special = { x: .5 + .78 * (x - .5), y: 1, depth: [.61, .74, .27, .40][bank] };
      line(name, [
        { ...wash, ...aimAtPoint(wash, venue, key) },
        { ...profile, ...aimAtPoint(profile, venue, special) },
      ]);
    }
    for (const x of [0.04, 0.96]) {
      const side = x < 0.5 ? 'Left' : 'Right';
      line(side + ' side light', Array.from({ length: 4 }, (_, i) => {
        const unit = lamp('moving_head', 'wings', x, 0.24 + i * 0.15, 0.62, {
          name: side + ' side ' + (i + 1), zoom: 19,
        });
        const mark = { x: x < .5 ? .61 : .39, y: 1, depth: .19 + i * .13 };
        return { ...unit, ...aimAtPoint(unit, venue, mark) };
      }), 'tower');
    }
    for (let i = 0; i < 3; i++) {
      const height = 0.22 * (i + 1);
      piece('box', 'Orchestra tier ' + (i + 1), {
        x: w / 2, y: height / 2, z: d - 3.3 + i * 1.25, width: w - 1.6 - i, height, depth: 1.25, color: '#92684d',
      });
    }
    if (room === key) {
      owner = 'Tour';
      line('Specials', row('Special', 8, 0.25, 0.44, 'moving_head', 'center'));
      line('Backlight', row('Backlight', 8, 0.23, 0.94, 'moving_head', 'rim'));
      line('Footlights', row('Footlight', 8, 0.97, 0.05, 'strip', 'floor',
        { ledCount: 12, width: 0.105, height: 0.012 }), 'floor');
    }
  } else {
    // This is the stage working area. The twelve spots are compressed
    // proxies for coverage, not the actual followspot locations or patch.
    for (const left of [true, false]) {
      const name = (left ? 'Left' : 'Right') + ' spot proxy';
      line(name, row(name, 6, 0.1, 0.025, 'spot', 'truss', { tilt: -36, zoom: 10, focus: 'Stage key' },
        left ? 0.06 : 0.68, left ? 0.32 : 0.94));
    }
    piece('box', 'Rolling stage fascia', { x: w / 2, y: -0.45, z: 0, width: w, height: 0.9, depth: 0.25, color: '#323749' });
    if (room === key) {
      owner = 'Tour';
      for (let i = 0; i < 3; i++) {
        const name = 'Overhead ' + (i + 1);
        line(name, row(name, 12, 0.14 + 0.055 * i, 0.25 + i * 0.3, 'moving_head', i === 1 ? 'wings' : 'center'));
      }
      line('Backline', row('Backline', 12, 0.935, 0.88, 'moving_head', 'floor', { tilt: -21, zoom: 9 }), 'floor');
      line('Pixel edge', row('Pixel edge', 12, 0.98, 0.07, 'strip', 'rim',
        { ledCount: 24, width: 0.072, height: 0.01 }), 'floor');
      piece('box', 'Drum riser', { x: w / 2, y: 0.4, z: d * 0.68, width: 4.8, depth: 3, height: 0.8, color: '#323749' });
    }
  }
  return { venue, fixtures: autoPatch(lights), set };
}
