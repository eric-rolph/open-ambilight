import { uid, type Show, type Cue, type Layer, type Colors } from './model';
import { makeLayer } from './presets';
import { pageSize, resolveSequence, validateExecutors, type Executor } from './executors';
export const deskStyles = { festival: 'Festival', club: 'Club', theatre: 'Theatre', winter: 'Winter' };
export type DeskStyle = keyof typeof deskStyles;

export function snapshot(cue: Cue, time = 0): Cue {
  const step = structuredClone(cue);
  // Standalone playbacks have no main-stack dark windows or tracking history.
  delete step.marks;
  delete step.callNumber;
  delete step.tracking;
  step.id = uid();
  step.time = time;
  for (const l of step.layers) l.id = uid();
  return step;
}
export function makeExecutor(slot: number, cues: Cue[]): Executor {
  if (!cues.length || cues.length > 32) throw Error('Choose 1–32 cues to store on this playback.');
  return {
    id: uid(),
    name: cues[0].name.slice(0, 128),
    slot,
    steps: cues.map((c, i) => snapshot(c, i)),
    mode: 'manual',
    beat: 1,
    level: 1,
    attack: 0.25,
    release: 0.55,
    blend: 'replace',
    motion: false,
    exclusive: 0,
  };
}
export function replacePage(s: Show, xs: Executor[]) {
  const slots = new Set(xs.map((x) => x.slot));
  const kept = (s.executors ?? []).filter((x) => !slots.has(x.slot));
  const executors = [...kept, ...xs].sort((a, b) => a.slot - b.slot);
  const take = s.take?.filter((e) => executors.some((x) => x.id === e.executor));
  const next = { ...s, executors, ...(take ? { take } : {}) };
  validateExecutors(next);
  return next;
}
/** Only the owning playback stores the cues. Preserve the follower's identity and take. */
export function bindSequence(x: Executor, bank: readonly Executor[], sourceSlot: number): Executor {
  if (x.trackingPriority !== undefined) throw Error('Only layer playbacks can share sequences.');
  if (sourceSlot === 0) {
    if (!x.sequenceSource) return x;
    const copy = resolveSequence(x, bank);
    delete copy.sequenceSource;
    copy.steps = copy.steps.map((cue, i) => snapshot(cue, i));
    return copy;
  }
  const source = bank.find((a) => a.slot === sourceSlot);
  if (!source || bank.some((a) => a.sequenceSource === x.id))
    throw Error('Choose an independent sequence, and detach any followers of this playback first.');
  const next = { ...x, sequenceSource: source.id, steps: [] };
  resolveSequence(next, bank);
  return next;
}
type Recipe = [
  string,
  Layer['target'],
  Layer['effect'],
  keyof typeof colors,
  number,
  Partial<Executor>?,
  Partial<Layer>?,
];
const colors = {
  ultraviolet: ['#3015c9', '#ab3cff', '#ff42ae'],
  glacier: ['#1666fc', '#1adaff', '#ddfbff'],
  amber: ['#ff5728', '#ffaf50', '#ffe0af'],
  pearl: ['#fff0da', '#ffead8', '#ffdec8'],
  red: ['#e10a35', '#ff2163', '#ff764b'],
  mint: ['#027167', '#1dffba', '#ddffab'],
  moon: ['#1d1a5a', '#394a96', '#a1ceff'],
  berry: ['#88042d', '#d91143', '#fa7773'],
  evergreen: ['#073a33', '#06bf71', '#dff89c'],
  violet: ['#3034ba', '#9363ff', '#ff90f7'],
  gold: ['#902101', '#ffab14', '#ffef9e'],
  ice: ['#e3fcff', '#aaeaff', '#57f6ff'],
};
const chase = { mode: 'loop', beat: 1, attack: 0.12, release: 0.35 } as const;
const hit = { mode: 'once', beat: 2, blend: 'add', attack: 0.05, release: 0.9 } as const;
const base = { exclusive: 1, attack: 1, release: 1 } as const;
const pages: Record<DeskStyle, Recipe[]> = {
  festival: [
    ['Violet veil', 'all', 'aurora', 'ultraviolet', 0.85, base, { speed: 0.5 }],
    ['Tidal blue', 'all', 'wash', 'glacier', 0.86, base],
    ['Low embers', 'floor', 'pulse', 'amber', 0.8, { blend: 'htp' }, { signal: 'kickOnset', amount: 0.66 }],
    ['Wing relay', 'wings', 'tracer', 'mint', 0.94, { ...chase, blend: 'replace' }, { speed: 1.3 }],
    [
      'Scissors',
      'truss',
      'mirror',
      'ice',
      0.84,
      { motion: true, exclusive: 2 },
      { movement: 'lattice', travel: 0.85, zoom: 5 },
    ],
    [
      'Sky fan',
      'truss',
      'fan',
      'violet',
      0.94,
      { motion: true, exclusive: 2 },
      { movement: 'canopy', travel: 0.9, zoom: 6 },
    ],
    ['Gold lift', 'rim', 'impact', 'gold', 0.85, hit],
    ['Release', 'all', 'cascade', 'ice', 0.63, { ...hit, beat: 4 }, { speed: 1.5 }],
  ],
  club: [
    ['Deep field', 'all', 'tunnel', 'moon', 0.82, base],
    ['Acid wash', 'all', 'mirror', 'mint', 0.87, base],
    ['Low pulse', 'floor', 'pulse', 'red', 0.8, { blend: 'htp' }, { signal: 'bass', amount: 0.72 }],
    ['Halves', 'wings', 'blocks', 'ultraviolet', 0.86, { ...chase, beat: 2 }],
    [
      'Rail sweep',
      'truss',
      'tracer',
      'glacier',
      0.82,
      { exclusive: 2, motion: true },
      { movement: 'rake', zoom: 4 },
    ],
    [
      'Crosscut',
      'truss',
      'sweep',
      'red',
      0.88,
      { exclusive: 2, motion: true },
      { movement: 'zipper', zoom: 6 },
    ],
    ['Echo', 'rim', 'radial', 'violet', 0.78, { ...chase, beat: 2, blend: 'add' }],
    ['White ripple', 'all', 'impact', 'ice', 0.5, hit],
  ],
  theatre: [
    ['Daylight', 'all', 'wash', 'pearl', 0.8, { ...base, attack: 2, release: 2 }, { speed: 0 }],
    ['Night', 'all', 'wash', 'moon', 0.66, { ...base, attack: 3, release: 3 }, { speed: 0 }],
    ['Apron fill', 'floor', 'solid', 'pearl', 0.47, { blend: 'htp', attack: 1.5 }],
    ['Stage left', 'wings', 'solid', 'amber', 0.69, { attack: 1.2 }],
    ['Stage right', 'wings', 'solid', 'glacier', 0.69, { attack: 1.2 }],
    ['Backlight', 'rim', 'wash', 'violet', 0.66, { blend: 'htp', attack: 2 }],
    ['Special', 'center', 'solid', 'pearl', 0.89, { blend: 'htp', attack: 1.2 }],
    ['Curtain', 'all', 'curtain', 'gold', 0.7, { ...hit, attack: 2, beat: 12, release: 3 }, { speed: 0.36 }],
  ],
  winter: [
    ['Evergreen', 'all', 'wash', 'evergreen', 0.9, base],
    ['Cranberry', 'all', 'wash', 'berry', 0.87, base],
    ['Icicles', 'truss', 'cascade', 'glacier', 0.86, { blend: 'htp' }],
    ['Candy chase', 'wings', 'marquee', 'red', 0.92, { ...chase, beat: 2 }],
    ['Windows', 'center', 'solid', 'amber', 0.85, { blend: 'htp' }],
    ['Stars', 'rim', 'constellation', 'gold', 0.8, { blend: 'add' }],
    ['Snowfall', 'all', 'spark', 'ice', 0.66, { blend: 'add' }],
    ['Aurora', 'all', 'aurora', 'mint', 0.83, { ...hit, beat: 12, release: 2 }],
  ],
};

/** Design passive, editable playbacks. No cue or runtime is changed until a human accepts. */
export function generatePage(s: Show, style: DeskStyle, page: number): Executor[] {
  if (!Object.hasOwn(pages, style) || !Number.isInteger(page) || page < 1 || page > 8)
    throw Error('Choose an existing playback style and a page from 1 to 8.');
  const fixtures = s.fixtures.filter((f) => f.enabled);
  const choose = (role: Layer['target']) =>
    role === 'all' || fixtures.some((f) => f.group === role) ? role : 'all';
  return pages[style].map(([name, role, effect, ink, level, config, settings], i) => {
    const target = choose(role);
    const bank = fixtures
      .filter((f) => target === 'all' || f.group === target)
      .sort((a, b) => a.x - b.x || a.depth - b.depth);
    const steps = config?.mode === 'loop' ? 4 : 1;
    const cues = Array.from({ length: steps }, (_, j) => {
      const col = colors[ink];
      const mask =
        style === 'theatre' && (i === 3 || i === 4) && bank.length > 1
          ? bank
              .filter((_, k) => (i === 3 ? k < Math.ceil(bank.length / 2) : k >= Math.ceil(bank.length / 2)))
              .map((f) => f.id)
          : steps > 1 && bank.length >= 2
            ? bank.filter((_, k) => k % 2 === j % 2).map((f) => f.id)
            : undefined;
      const palette = [0, 1, 2].map((k) => col[(k + j) % 3]) as Colors;
      const layer = makeLayer({
        name,
        colors: palette,
        effect,
        target,
        speed: 1,
        signal: 'off',
        level: 1,
        amount: 0,
        ...settings,
        ...(mask ? { mask } : {}),
      });
      return {
        id: uid(),
        name: name + (steps > 1 ? ' ' + (j + 1) : ''),
        time: j,
        fade: steps > 1 ? 0.12 : 0,
        focus: {},
        notes: '',
        layers: [layer],
      };
    });
    return {
      ...makeExecutor((page - 1) * pageSize + i + 1, cues),
      name,
      level,
      attack: 0.38,
      release: 0.7,
      ...config,
    };
  });
}
