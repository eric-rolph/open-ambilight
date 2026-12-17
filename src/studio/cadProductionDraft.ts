import { validateWallPlan, type CadWallPlan } from './cadWall';
import { reviseWall } from './cadWallSource';
import { scoreFingerprint } from './assistantVersions';
import { assertAimHold } from './cadAimHold';
import { adaptedReplacements, type CadAdaptation } from './cadAdapt';
import { assertSpare, spareId } from './cadSpare';
import { validAttribute } from './tracking';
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
  wall?: CadWallPlan;
  adaptations?: Map<string, CadAdaptation>;
  style: string;
  sections?: Passage[];
  originalLooks: Set<string>;
};

export function productionSettings(proposal?: CadProductionDraft) {
  if (!proposal) return;
  const { choices, style, sections, originalLooks, adaptations } = proposal;
  if (!choices.size && style === '' && sections === undefined && !originalLooks.size && !adaptations?.size && !proposal.wall)
    return;
  return {
    choices: [...choices],
    ...(proposal.wall && { wall: structuredClone(proposal.wall) }),
    ...(adaptations?.size ? { adaptations: structuredClone([...adaptations]) } : {}),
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
function profiles(keys: Set<string>) {
  if (!keys.size) return;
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

// A saved handoff may name a tracked control and a receiving mount. Never
// restore instructions, approval flags or generated targets from the packet.
// Check the coordinates against the reconciled stacks before recomputing the
// entire transfer, including release boundaries and playback collisions.
function readAdaptations(show: Show, modes: Map<string, string>, entries: Settings['adaptations']) {
  if (entries === undefined) return;
  check(Array.isArray(entries) && entries.length && entries.length <= modes.size);
  const ids = new Set(show.fixtures.map((f) => f.id));
  const steps = new Map(show.executors?.map((x) => [x.slot, x.steps]));
  const result = new Map<string, CadAdaptation>();
  for (const entry of entries) {
    check(Array.isArray(entry) && entry.length === 2);
    const [id, plan] = entry;
    check(!result.has(id) && modes.has(id));
    check(plan && typeof plan === 'object' && !Array.isArray(plan));
    // The drawing has no corresponding receiver for a planned spare. Only this
    // source may use its derived ID. Rig definitions must come from the catalogue.
    const addsSpare = Object.hasOwn(plan, 'spare');
    const targets = Object.hasOwn(plan, 'holds');
    check(Object.keys(plan).length === (addsSpare ? 4 : 3) + Number(targets));
    if (addsSpare) assertSpare(plan.spare);
    const receiver = addsSpare ? spareId(id) : undefined;
    if (receiver) check(!ids.has(receiver));
    check(plan.key === modes.get(id) && Array.isArray(plan.routes) && Array.isArray(plan.acknowledged));
    check(plan.acknowledged.every((v) => typeof v === 'string' && v.length > 0));
    check(new Set(plan.acknowledged).size === plan.acknowledged.length);
    const seen = new Set<string>();
    for (const route of plan.routes) {
      check(route && typeof route === 'object' && !Array.isArray(route));
      const { first, playback, attribute, to } = route;
      check(Object.keys(route).length === (Object.hasOwn(route, 'playback') ? 4 : 3));
      check(playback === undefined || Number.isInteger(playback));
      const stack = playback === undefined ? show.cues : steps.get(playback);
      check(stack && Number.isInteger(first) && first >= 1 && first <= stack.length);
      check(typeof attribute === 'string' && validAttribute(attribute));
      check(typeof to === 'string' && to !== id && (ids.has(to) || to === receiver));
      const tracking = stack[first - 1].tracking;
      check(tracking && Object.hasOwn(tracking, id) && Object.hasOwn(tracking[id], attribute));
      const source = [playback ?? 0, first, attribute].join('/');
      check(!seen.has(source));
      seen.add(source);
    }
    if (receiver) check(plan.routes.some((route) => route.to === receiver));
    if (targets) {
      const points = plan.holds;
      check(Array.isArray(points) && points.length > 0 && points.length <= plan.routes.length * show.cues.length);
      const receivers = new Set(plan.routes.map(r => r.to));
      for (const p of points) {
        assertAimHold(p);
        check(receivers.has(p.to) && p.index < show.cues.length);
      }
    }
    result.set(id, plan);
  }
  return result;
}

export function readProductionSettings(data: Settings, revision: ReturnType<typeof applyCadRevision>, source?: Show) {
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
    check(!style && (expandSections(sections, show.cues.length).some((s) => s !== 'keep') || sections.some(p => p.wall)));
  }
  check(modes.size || style || sections || held.size || data.wall);
  // Rebuild from the original, authenticated drawing pair. A review contains
  // only named routing decisions. Never import arbitrary projection matrices.
  const wall = Object.hasOwn(data, 'wall') ? validateWallPlan(data.wall) : undefined;

  // Resolve incoming modes from the drawing every time. Validate the combined
  // footprint, wheel translations and recipe membership on an isolated copy.
  const combined = new Map([...requiredModes, ...modes]);
  const adaptations = readAdaptations(show, modes, data.adaptations);
  const equipment = combined.size ? adaptedReplacements(show, combined, adaptations) : undefined;
  const result: CadProductionDraft = { choices: modes, style, originalLooks: held };
  if (sections) result.sections = sections;
  if (wall) {
    check(source && (wall.mode !== 'existing' || wall.overrides?.length));
    check(reviseWall(source, equipment ?? show, wall).report);
    result.wall = wall;
  }
  const keys = new Set(combined.values());
  if (!adaptations) return { proposal: result, profiles: profiles(keys) };
  result.adaptations = adaptations;
  // A destination may keep its profile and still receive different values
  // after a chart revision. Bind both ends and the regenerated programming
  // to the digest. Only the digest, never the show, goes into the file.
  check(equipment);
  const destinations = new Map(equipment.fixtures.map((f) => [f.id, f]));
  for (const [id, plan] of adaptations) {
    const source = fixtures.get(id)!.personality?.catalog;
    if (source) keys.add(source);
    for (const { to } of plan.routes) {
      const target = destinations.get(to)?.personality?.catalog;
      check(target);
      keys.add(target);
    }
  }
  return { proposal: result, profiles: { modes: profiles(keys), adaptations: [...adaptations], equipment } };
}
