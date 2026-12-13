import { aimAtPoint } from './heads';
import { markable, markLanes, type Mark } from './marks';
import { validateShow, type Show } from './model';

/** The stage stays alive during the move. Each pair of rigs opens on a shared
 * line, then crosses to the opposite downstage pool for the ensemble entrance. */
export function markStudy(base: Show) {
  const show = structuredClone(base);
  const bank = show.fixtures.filter((f) => markable(f) && f.group === 'truss');
  if (!bank.length) throw Error('This rehearsal needs overhead heads.');
  show.name = 'Nightfall · A change of focus';
  const [first, solo, answer, reveal] = show.cues;
  const beat = 60 / show.bpm;
  for (const q of [solo, answer]) {
    q.balance = { ...q.balance, truss: { gain: 0, hue: 0, saturation: 1 } };
  }
  for (const q of [first, reveal]) {
    const opening = q === first;
    const upper = q.layers.find((l) => l.target === 'truss')!;
    delete upper.choreography;
    delete upper.point;
    delete upper.links;
    Object.assign(upper, {
      mask: bank.map((f) => f.id),
      movement: 'hold',
      effect: 'wash',
      signal: 'off',
      amount: 0,
      zoom: opening ? 23 : 9,
      iris: opening ? 0.62 : 1,
      frost: opening ? 0.38 : 0.04,
      gobo: opening ? 'dots' : 'open',
      colors: opening ? ['#6542ff', '#176aff', '#f172d4'] : ['#ff7338', '#ffeda4', '#ffc36c'],
      level: opening ? 0.58 : 0.76,
    });
    for (const f of bank) {
      const x = opening ? 0.5 + (f.x - 0.5) * 0.73 : 0.5 - (f.x - 0.5) * 0.65;
      q.focus[f.id] = aimAtPoint(f, show.venue, { x, y: 0.91, depth: opening ? 0.72 : 0.12 });
    }
  }
  reveal.name = 'Gold crossing';
  reveal.notes =
    'Groove · Overheads move in three waves under the solo. Reveal the crossed fans on the ensemble entrance.';
  // Only the dimmer and color take the incoming fade. Movement has its own clock.
  reveal.transition = {
    up: { start: 0, end: 0.68, ease: 'out' },
    color: { start: 0, end: 1, ease: 'smooth' },
  };
  reveal.fade = 2 * beat;
  const recipes: Omit<Mark, 'lanes'>[] = [
    { mode: 'early', delay: beat / 2, duration: beat * 6, settle: beat },
    { mode: 'defined', from: answer.id, delay: beat * 2, duration: beat * 5, settle: beat },
    { mode: 'late', delay: 0, duration: beat * 4, settle: beat },
  ];
  reveal.marks = Object.fromEntries(
    bank.map((f, i) => [f.id, { ...recipes[Math.floor((i * 3) / bank.length)], lanes: [...markLanes] }]),
  );
  return validateShow(show);
}
