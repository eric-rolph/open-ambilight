import { individualStudy } from './individualTime';
import { scoreParts } from './partScore';
import { validateShow, type Show } from './model';
import type { CuePart } from './transition';

export function partStudy(base: Show) {
  const show = individualStudy(base);
  const single = show.fixtures.length === 1;
  show.name = single ? 'Nightfall · Color tide' : 'Nightfall · After the downbeat';
  const q = show.cues[3];
  const all = show.fixtures.map((f) => f.id);
  const bank = Object.keys(q.transition!.individual!);
  const beat = 60 / show.bpm;
  function part(
    number: number,
    name: string,
    fixtures: string[],
    lanes: CuePart['lanes'],
    delay: number,
    duration: number,
    ease: CuePart['ease'],
  ): CuePart {
    return { number, name, fixtures, lanes, delay: delay * beat, duration: duration * beat, ease };
  }
  q.fade = 2 * beat;
  q.name = single ? 'Color tide' : 'Crossing lines';
  q.notes = 'Groove · One GO. Let the color change lead the reveal. Follow waits for the last part.';
  q.transition!.parts = single
    ? [
        part(1, 'Color tide', all, ['color'], 1, 7, 'smooth'),
        part(2, 'Pull back', all, ['down'], 0, 2, 'out'),
        part(3, 'Return', all, ['up'], 4, 6, 'in'),
      ]
    : [
        part(1, 'Open iris', bank, ['iris'], 4, 6, 'smooth'),
        part(2, 'Color reply', all, ['color'], 1, 3, 'out'),
        part(3, 'Cross stage', bank, ['pan', 'tilt'], 0, 8, 'smooth'),
        part(4, 'Bring up', all, ['up'], 2, 4, 'in'),
      ];
  show.cues[4].trigger = { kind: 'follow', value: Math.max(0, show.cues[4].time - q.time - 10 * beat) };
  for (const i of [7, 8, 11, 16, 17]) {
    const c = show.cues[i];
    c.transition = { ...c.transition, parts: scoreParts(show, i) };
  }
  return validateShow(show);
}
