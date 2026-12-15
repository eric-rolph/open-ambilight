import { exportBundle } from './bundleData';
import { scanEosLevels, type EosLook } from './eosLevels';
import { type Cue, type Show, validateShow } from './model';
import { buildPatch, MAX_UNIVERSE } from './patch';
import { createShow, fixture, makeLayer } from './presets';

type Study = {
  show: Show;
  warnings: string[];
  preview: { number: string; name: string; lit: number }[];
};

function referenceCue(look: EosLook, index: number, channels: number[], show: Show): Cue {
  const recorded = new Map(look.levels.map(({ channel, value }) => [channel, value]));
  const tracking: NonNullable<Cue['tracking']> = {};
  // These are isolated snapshots. Explicit zero moves on absent members prevent
  // a level from a previous submaster from leaking into the next study.
  channels.forEach((channel, i) => {
    tracking[show.fixtures[i].id] = {
      level: { kind: 'move', owner: 'operator', value: recorded.get(channel) ?? 0 },
    };
  });
  const label = look.name.replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').trim();
  const title = !label || label === look.id ? look.id : look.id + ' - ' + label;
  const source = 'Eos ' + look.id + ' · ' + recorded.size + ' recorded channels';
  const notes = look.notes || '';
  return {
    id: 'eos:' + look.id,
    name: title.length <= 256 ? title : label,
    notes: source.length + 1 + notes.length <= 4000 ? source + (notes ? '\n' + notes : '') : notes,
    time: index * 5,
    fade: 0,
    focus: {},
    tracking,
    layers: [
      makeLayer({
        effect: 'solid',
        name: 'Recorded levels',
        colors: ['#ffffff', '#ffffff', '#ffffff'],
        level: 0,
        signal: 'off',
        amount: 0,
      }),
    ],
  };
}

/** Build a separate reference show. No source patch, macros or timing enter the stack. */
export function createEosStudy(bytes: Uint8Array): Study {
  const scan = scanEosLevels(bytes);
  const looks = scan?.looks.filter((look) => !look.reason && look.levels.length) ?? [];
  if (!scan || !looks.length)
    throw Error('No complete static intensity looks. Export literal levels with their parent targets.');
  if (looks.length > 512) throw Error('Choose up to 512 static looks for one rehearsal stack.');
  const ids = new Set<number>();
  for (const look of looks) for (const level of look.levels) ids.add(level.channel);
  if (ids.size > 8192) throw Error('Use up to 8,192 distinct channels for one rehearsal stack.');
  if (looks.length * ids.size > 200000)
    throw Error('Choose fewer looks or channels. Each study holds up to 200,000 levels including zeroes.');

  const channels = [...ids].sort((a, b) => a - b);
  const columns = Math.ceil(Math.sqrt(channels.length * 2));
  const rows = Math.ceil(channels.length / columns);
  const first = MAX_UNIVERSE - Math.ceil(channels.length / 512) + 1;
  const show = createShow('blank');
  show.name = 'Eos intensity study';
  show.master = 1;
  show.fixtures = channels.map((channel, i) => {
    // Studio requires a unique placeholder address even on a disabled dimmer.
    // Reuse the ASCII importer's unpatched token so ASC export omits those slots.
    const id = 'usitt:' + channel + ':0:100';
    return fixture(
      'spot',
      'truss',
      ((i % columns) + 0.5) / columns,
      (Math.floor(i / columns) + 0.5) / rows,
      0.5,
      {
        id,
        name: 'Channel ' + channel + ' · Unpatched',
        width: Math.min(0.04, 0.8 / columns),
        height: Math.min(0.04, 0.8 / rows),
        profile: 'dimmer',
        enabled: false,
        watts: 0,
        cable: 0,
        dmxUniverse: first + Math.floor(i / 512),
        dmxChannel: (i % 512) + 1,
        mvr: { sourceId: id, fixtureIdNumeric: channel, fixtureId: String(channel) },
      },
    );
  });
  if (!buildPatch(show.fixtures).valid) throw Error('Cannot reserve unique rehearsal addresses.');
  show.cues = looks.map((look, i) => referenceCue(look, i, channels, show));
  show.duration = show.cues.length * 5;
  validateShow(show);
  // Fail before replacement if a full production export cannot preserve the study.
  const size = exportBundle(show, 'show').length;
  const warnings = [
    'Disabled dimmers use temporary addresses. Only channels present in eligible looks appear.',
    'Each look stands alone for five seconds. Missing channels are zero in the study. No desk timing, effects or commands transfer.',
  ];
  const skipped = scan.looks.filter((look) => look.reason);
  if (skipped.length)
    warnings.push(
      'Excluded ' +
        skipped.length +
        ' unsupported looks · ' +
        skipped
          .slice(0, 6)
          .map((look) => look.id)
          .join(', ') +
        (skipped.length > 6 ? '…' : '.'),
    );
  if (size >= 2_000_000)
    warnings.push(
      'This study may exceed browser autosave space. Save a Production ZIP before leaving Studio.',
    );
  const preview = looks.map(({ id, name, levels }) => ({
    number: id,
    name,
    lit: levels.filter((level) => level.value > 0).length,
  }));
  return { show, warnings, preview };
}
