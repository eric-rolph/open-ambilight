import { scoreFingerprint } from './assistantVersions';
import { cadReplacements } from './cadReplacements';
import type { Show } from './model';
import type { applyCadRevision } from './mvrCad';
import { factory } from './patchCommands';
import { touringChart } from './touring';
import { styles } from './scoreOrigin';
import { expandSections, type Passage } from './sectionScore';
import type { SongMap } from './songScan';

// A proposal can be reopened and edited. The worker must compute an entirely
// new review. No controls for playback, approval or AI requests belong here.
export type CadProductionDraft = {
  choices: Map<string, string>;
  style: string;
  sections?: Passage[];
  originalLooks: Set<string>;
};

export function productionSettings(proposal?: CadProductionDraft) {
  if (!proposal) return;
  const { choices, style, sections, originalLooks } = proposal;
  if (!choices.size && style === '' && sections === undefined && !originalLooks.size) return;
  return {
    choices: [...choices],
    style,
    sections: sections === undefined ? null : structuredClone(sections),
    originalLooks: [...originalLooks],
  };
}

type Settings = NonNullable<ReturnType<typeof productionSettings>>;
export type SavedProduction = Settings & { analysis: string | null; profiles: string | null };

// A catalogue key alone can survive a channel revision. Fingerprint each
// selected template once, including documented wheel positions, zoom limits
// and steady-open values. Omit volatile documentation URLs and prose.
function profiles(combined: Map<string, string>) {
  if (!combined.size) return;
  const keys = new Set(combined.values());
  const selected = factory
    .filter((p) => keys.has(p.catalog!))
    .map((mode) => {
      const chart = touringChart(mode);
      return {
        mode,
        beam: chart?.beam,
        stripOptic: chart?.stripOptic,
        options: chart?.options,
        open: chart?.open && Array.from({ length: 256 }, (_, i) => chart.open!(i)),
      };
    });
  check(selected.length === keys.size);
  return selected;
}

// Section scoring can resolve Nightfall implicitly. A single style without
// a map instead uses the cue names and levels, even on that same recording.
// An explicit map must match the exact analysis, not just the audio file.
export function productionAnalysis(show: Show, settings: Settings, music?: SongMap) {
  if (!settings.sections && !settings.style) return null;
  const source = settings.sections || music ? show : { ...show, beatSha256: undefined };
  return scoreFingerprint(source, music);
}

function check(valid: unknown): asserts valid {
  if (!valid) throw Error('Invalid equipment or score proposal in the CAD review.');
}

export function readProductionSettings(data: Settings, revision: ReturnType<typeof applyCadRevision>) {
  const { show, requiredModes } = revision;
  const { choices, style, sections, originalLooks } = data;
  check(typeof style === 'string' && (!style || Object.hasOwn(styles, style)));
  check(Array.isArray(choices) && choices.length <= show.fixtures.length);
  const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
  const modes = new Map<string, string>();
  for (const entry of choices) {
    check(Array.isArray(entry) && entry.length === 2);
    const [id, key] = entry;
    check(typeof id === 'string' && typeof key === 'string' && !modes.has(id));
    const f = fixtures.get(id);
    if (!f) throw Error('A proposed replacement has no matching fixture on the revised drawing.');
    if (requiredModes.has(id))
      throw Error('The drawing already specifies a mode for ' + f.name + '. Review the pairing first.');
    if (key === f.personality?.catalog) throw Error('Choose a different factory mode for ' + f.name + '.');
    modes.set(id, key);
  }
  check(Array.isArray(originalLooks) && originalLooks.length <= show.cues.length);
  const ids = new Set(show.cues.map((c) => c.id));
  const held = new Set(originalLooks);
  check(held.size === originalLooks.length && originalLooks.every((id) => ids.has(id)));
  if (sections !== null) {
    check(!style && expandSections(sections, show.cues.length).some((s) => s !== 'keep'));
  }
  check(modes.size || style || sections || held.size);
  // Resolve incoming modes from the drawing every time. Validate the combined
  // footprint, wheel translations and recipe membership on an isolated copy.
  const combined = new Map([...requiredModes, ...modes]);
  if (combined.size) cadReplacements(show, combined);
  const result: CadProductionDraft = { choices: modes, style, originalLooks: held };
  if (sections) result.sections = sections;
  return { proposal: result, profiles: profiles(combined) };
}
