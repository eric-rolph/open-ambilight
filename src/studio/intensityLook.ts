import { fixtureNumbers, scanDesk } from './deskExchange';
import { scanEosLevels, type EosLook } from './eosLevels';
import { levelBlock, levelMode } from './levelCommand';
import type { Fixture, Show } from './model';
import { buildPatch } from './patch';
import { trackingAt } from './tracking';

export type LookRow = {
  channel: number;
  value: number;
  fixture?: number;
  current?: number;
  reason?: string;
  mode?: 'Direct' | 'RGB';
};

// Study dimmers represent a channel even when the source hardware has many slots.
function reference(f: Fixture, channel: number) {
  return (
    !f.enabled &&
    f.profile === 'dimmer' &&
    !f.personality &&
    f.id === 'usitt:' + channel + ':0:100' &&
    f.mvr?.sourceId === f.id &&
    f.mvr.fixtureIdNumeric === channel
  );
}

/** Match by identity only. Addresses may move between venues. Keep the original file's
 * channel membership and ordering even when edited levels arrive in a different order. */
export function mapLook(s: Show, index: number, look: EosLook, bytes: Uint8Array): LookRow[] {
  if (!Number.isInteger(index) || !s.cues[index]) throw Error('Select a Studio cue to receive this look.');
  const scan = scanEosLevels(bytes);
  const source = scan?.looks.find((entry) => entry.id === look.id);
  if (!scan || !source) throw Error('Choose a recorded look from this Eos CSV.');
  if (source.reason || look.reason) throw Error(source.reason || look.reason);
  const edits = new Map(look.levels.map(({ channel, value }) => [channel, value]));
  if (
    !source.levels.length ||
    edits.size !== look.levels.length ||
    source.levels.length !== edits.size ||
    source.levels.some(({ channel }) => !edits.has(channel))
  )
    throw Error('Keep the complete recorded channel set for ' + source.id + '.');
  for (const value of edits.values())
    if (!Number.isFinite(value) || value < 0 || value > 1) throw Error('Enter levels from 0 to 100%.');

  const { index: numbers } = fixtureNumbers(s.fixtures);
  const patch = buildPatch(s.fixtures);
  if (!patch.valid) throw Error('Check the current Studio patch. ' + patch.errors[0]);
  const needsWidths =
    scan.hasPatch &&
    source.levels.some(({ channel }) => {
      const i = numbers.get(channel);
      return i !== undefined && !reference(s.fixtures[i], channel);
    });
  const widths = needsWidths
    ? new Map(scanDesk(bytes).preview.map((row) => [row.number, row.width]))
    : undefined;
  const tracked = trackingAt(s.cues, s.cues[index]);
  const block = levelBlock(s, index);
  return source.levels.map(({ channel }): LookRow => {
    const value = edits.get(channel)!;
    const i = numbers.get(channel);
    if (i === undefined) return { channel, value, reason: 'No matching Studio fixture.' };
    const { fixture: f, channels, spans } = patch.rows[i];
    const current = tracked?.get(f.id)?.level;
    const mode = levelMode(f);
    let reason = block(f);
    if (!reason && widths && !reference(f, channel)) {
      const width = widths.get(channel);
      if (!widths.has(channel)) reason = 'Missing Eos patch row.';
      else if (spans.length !== 1) reason = 'Review this multi-universe fixture in MVR.';
      else if (width !== undefined && width !== channels)
        reason = 'Eos uses ' + width + ' slots. Studio uses ' + channels + '.';
    }
    return {
      channel,
      value,
      fixture: i + 1,
      ...(mode && { mode }),
      ...(current !== undefined && { current }),
      ...(reason && { reason }),
    };
  });
}

const scenes = [
  ['2,Sub,,1,', 'Center pool', 'Focus the center with a soft overhead falloff.'],
  ['2,Sub,,2,', 'Wing silhouettes', 'Separate the edges and keep the backdrop low.'],
  ['4,Preset,,1,', 'Broken skyline', 'Stagger bright columns across the rig.'],
];
const peaks: Record<Fixture['group'], number[]> = {
  truss: [86, 32, 93],
  wings: [32, 88, 65],
  center: [26, 5, 44],
  floor: [20, 64, 92],
  rim: [14, 70, 78],
  ambient: [8, 0, 16],
};

function sceneLevels(f: Fixture) {
  const edge = Math.abs(2 * f.x - 1);
  const bands = 0.5 + 0.5 * Math.cos(12 * Math.PI * f.x + 4 * f.y + 2 * f.depth);
  const gain = [
    Math.exp(-3 * edge * edge) * (1 - f.y * 0.2),
    (0.25 + 0.75 * edge) * (0.75 + 0.25 * f.depth),
    0.12 + 0.88 * bands ** 2,
  ];
  return peaks[f.group].map((peak, i) => Math.round(peak * gain[i]));
}

/** A local exercise for the current plot. Omit all patch, cue and control data. */
export function practiceLevels(s: Show): Uint8Array {
  const { index } = fixtureNumbers(s.fixtures);
  if (!index.size || index.size > 8192) throw Error('Choose a rig with 1 to 8,192 fixtures.');
  const rows = Array.from(index, ([channel, i]) => {
    if (channel > 999999999) throw Error('Use Eos channels up to nine digits for practice looks.');
    return { channel, levels: sceneLevels(s.fixtures[i]) };
  });
  return new TextEncoder().encode(
    [
      'START_LEVELS',
      'TARGET_TYPE,TARGET_TYPE_AS_TEXT,TARGET_LIST_NUMBER,TARGET_ID,TARGET_PART_NUMBER,CHANNEL,PARAMETER_TYPE,PARAMETER_TYPE_AS_TEXT,LEVEL,LEVEL_REFERENCE_TYPE,LEVEL_REFERENCE_TYPE_AS_TEXT,LEVEL_REFERENCE_LIST_NUMBER,LEVEL_REFERENCE_ID,FADE_TIME,DELAY_TIME,MARK_CUE,TRACK_TYPE,EFFECT',
      ...scenes.flatMap(([prefix], i) =>
        rows.map(({ channel, levels }) => prefix + ',' + channel + ',1,Intens,' + levels[i] + ',,,,,0,0,,,'),
      ),
      'END_LEVELS',
      'START_TARGETS',
      'TARGET_TYPE,TARGET_TYPE_AS_TEXT,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL,EFFECTS,CUE_NOTES',
      ...scenes.map(([prefix, label, notes]) => prefix + ',' + label + ',,' + notes),
      'END_TARGETS',
      '',
    ].join('\r\n'),
  );
}
