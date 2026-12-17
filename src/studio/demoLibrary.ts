import { festivalNightfall } from '../walls/rig';
import { counterpoint, threeVoices } from './counterpoint';
import {
  nightfallAtRedRocks,
  nightfallRecordingShow,
  recordingGrid,
  recordingLength,
} from './nightfallRecording';
import { nightfallShowcase } from './nightfallShowcase';
import { productionNightfall } from './nightfallRig';
import type { Command } from './toolSearch';
import type { Icon } from './ui';

// One entry per recording. The other arrangements are lessons or legacy
// workspaces. Their URLs and autosave keys predate this menu.
export const performances: Command[] = [
  [
    'concert:showcase',
    'Disc3',
    'Nightfall · Showcase',
    '400 lights · Four drops and a piano break · 3:02',
    '',
    'music demo featured festival homepage performance',
  ],
  [
    'concert:who-else',
    'AudioWaveform',
    'Who Else Did You Tell',
    'Lyric cues · SoundCloud or silent preview · 3:27',
    '',
    'demo concert music song laser strobe Eric Rolph',
  ],
];
export const guideCommand: Command = [
  'nightfallGuide',
  'Columns2',
  'Inside Nightfall',
  'Compare lighting, LED patterns and rigs',
  '',
  'nightfall demo practice showcase touring comparison red rocks seats audience counterpoint three voices strip pixel wall matrix stems previous encore base original generic saved edits synth patch manufacturer rehearsal',
];

export const mixes = {
  showcase: { name: 'Showcase', create: nightfallShowcase },
  touring: { name: 'Touring', create: () => productionNightfall() },
  voices: { name: 'Three Voices', create: threeVoices },
  counterpoint: { name: 'Counterpoint', create: counterpoint },
  redrocks: { name: 'Red Rocks', create: () => nightfallShowcase('redrocks') },
  stems: { name: 'Stem mix', create: () => nightfallRecordingShow('amphitheatre', 'concert', true) },
  generic: { name: 'Generic rig', create: nightfallAtRedRocks },
  concert: { name: 'Encore', create: () => nightfallRecordingShow('amphitheatre', 'concert', false) },
  base: { name: 'Previous lighting', create: () => nightfallRecordingShow('amphitheatre', 'off', false) },
};
export type Mix = keyof typeof mixes;
export function isMix(value?: string | null): value is Mix {
  return !!value && Object.hasOwn(mixes, value);
}

type Comparison = {
  label: string;
  create: typeof nightfallShowcase;
  camera?: 'pixels';
  passage: { label: string; start: number; end: number };
};
type Lesson = {
  mix: Mix;
  icon: Icon;
  title: string;
  hint: string;
  at: number;
  comparison?: Comparison;
  panel?: 'modes' | 'seat';
};
// Mark phrases on the measured grid, including the pickup. The paused
// comparison can land on a revealing frame partway through the phrase.
function passage(label: string, from: number, to: number) {
  const at = (beat: number) => Math.round((recordingGrid.offset + beat * recordingGrid.beat) * 1000) / 1000;
  return { label, start: at(from), end: at(to) };
}
export const lessons: Lesson[] = [
  {
    mix: 'showcase',
    icon: 'Spotlight',
    title: 'Shape the first drop',
    at: 31,
    hint: 'Look above the screen. Showcase opens the beams into a fan and lights up the front edge of the stage.',
    comparison: {
      label: 'Touring',
      create: mixes.touring.create,
      passage: passage('Loop the first drop', 60, 72),
    },
  },
  {
    mix: 'counterpoint',
    icon: 'Grid3x3',
    title: 'Program the LED wall',
    at: 141,
    hint: 'Look at the screen. Counterpoint replaces warm diamonds with teal ripples programmed across 8,192 LEDs.',
    comparison: {
      label: 'Video backdrop',
      create: festivalNightfall,
      passage: passage('Loop the wall', 296, 304),
    },
  },
  {
    mix: 'voices',
    icon: 'Layers',
    title: 'Separate the pixel tracks',
    at: 31,
    hint: 'Look at the bottom rows. The wall stays the same while the backline and ambient strips run separate patterns.',
    comparison: {
      label: 'Counterpoint',
      create: counterpoint,
      camera: 'pixels',
      passage: passage('Loop the strips', 64, 76),
    },
  },
  {
    mix: 'stems',
    icon: 'AudioLines',
    title: 'Build tension before a drop',
    at: 119,
    hint: 'Watch the wash pull back as the instruments drop out, then return on the first kick of Firebreak.',
    comparison: {
      label: 'Encore',
      create: mixes.concert.create,
      passage: passage('Loop the build and drop', 248, 264),
    },
  },
  {
    mix: 'redrocks',
    icon: 'Eye',
    title: 'Watch from row 36',
    at: 32,
    panel: 'seat',
    hint: 'View Showcase from 70 modeled audience rows on USGS terrain. Check the view from a seat or the full bowl.',
  },
  {
    mix: 'touring',
    icon: 'Cable',
    title: 'Compare fixture modes',
    at: 0,
    panel: 'modes',
    hint: 'Switch from Extended to Compact to see how the same 400 fixtures fit into 101 or 93 DMX universes.',
  },
];

export const archive: Command[] = [
  ['concert:base', 'Layers', mixes.base.name, 'Basic score without concert accents'],
  ['concert:concert', 'AudioLines', mixes.concert.name, 'Adds bass accents and alternating beams'],
  ['concert:generic', 'Cable', mixes.generic.name, 'Red Rocks with generic fixtures · 58 universes'],
  ['concert:nightfall-original', 'History', 'Synth study', 'Original two-minute score and recording'],
  [
    'concert:nightfall',
    'History',
    'Earlier Nightfall workspace',
    'Saved edits from the original extended link',
  ],
];

export function demoSlot(id: string) {
  if (id === 'nightfall-original') return 'nightfall';
  if (id === 'nightfall') return 'nightfall-extended';
  if (isMix(id)) return 'nightfall-extended-' + id;
  return id;
}

export function concertLink(id: string, position?: number, study = false) {
  if (id === 'who-else' || id === 'nightfall' || id === 'nightfall-original') return './?show=' + id;
  if (!isMix(id)) return;
  const lesson = study ? lessons.find((l) => l.mix === id) : undefined;
  const start = position !== undefined && position >= 0 && position < recordingLength ? position : undefined;
  const at = lesson ? (start ?? lesson.at) : id === 'showcase' ? 0 : (start ?? 0);
  const panel =
    lesson?.panel === 'seat' || (!study && id === 'redrocks')
      ? '&row=36&seat=94&eye=standing&crowd=seated'
      : lesson?.panel === 'modes'
        ? '&panel=modes'
        : '';
  return './?show=nightfall&mix=' + id + '&at=' + at.toFixed(3) + panel + (lesson ? '&paused=1' : '');
}
