import { cadCandidate, cadProgramReviewer } from './cadReplacements';
import { wireRoles } from './controlPatch';
import { compareFixtureModes, describeFixtureMode, type ModeSummary } from './modeReview';
import type { Fixture, Show } from './model';
import { slotAddress } from './outputReview';
import { buildPatch } from './patch';
import { factory } from './patchCommands';
import { applyPersonality } from './personalities';
import { fixture } from './presets';

const modes = new Map(factory.map((p) => [p.catalog!, p]));
const templates = new Map<string, { sample: Fixture; summary: ModeSummary }>();
// Describe encoder roles once per factory mode, including trim bytes that
// older mode revisions reserve. The source always uses its saved channel map.
function reference(key: string) {
  if (!templates.has(key)) {
    const sample = applyPersonality(fixture('moving_head', 'truss'), modes.get(key)!);
    templates.set(key, { sample, summary: describeFixtureMode(sample) });
  }
  return templates.get(key)!;
}

type Reservation = { number: number; name: string; muted: boolean; start: number; end: number };
function reservations(fixtures: Fixture[], unit: Fixture, choices: ReadonlyMap<string, string>) {
  const intervals: Reservation[] = [];
  const pending = new Set(choices.keys());
  const u = unit.dmxUniverse;
  fixtures.forEach((f, index) => {
    const key = choices.get(f.id);
    if (key && modes.has(key)) pending.delete(f.id);
    if (f.id === unit.id || f.dmxUniverse > u) return;
    const reserve = (start: number, width: number) => {
      const end = Math.min(512, start + width - 1);
      intervals.push({
        number: index + 1,
        name: f.name,
        muted: !f.enabled || !!key,
        start,
        end,
      });
    };
    // All personalities are indivisible. Use the proposed footprint even
    // when another replacement is muted or still under review.
    const p = (key && modes.get(key)) || f.personality;
    if (p) {
      if (f.dmxUniverse === u) reserve(f.dmxChannel, p.channels.length);
      return;
    }
    const width = wireRoles[f.profile].length;
    if (f.dmxChannel + width * f.ledCount <= 513) {
      if (f.dmxUniverse === u) reserve(f.dmxChannel, width * f.ledCount);
      return;
    }
    // A strip may leave one or two slots unused before the next pixel.
    // Resolve its actual spans once, never once per replacement candidate.
    const span = buildPatch([f]).rows[0].spans.find((s) => s.universe === u);
    if (span) reserve(span.channel, span.count * width);
  });
  intervals.sort((a, b) => a.start - b.start || a.number - b.number);
  return { intervals, stale: pending.size > 0 };
}

export const modeAddress = (u: number, start: number, end: number) =>
  'U' + slotAddress(u, start) + (end === start ? '' : '–' + slotAddress(u, end));

/** Single-unit preview against the current CAD addresses and every staged
 * mode. This cannot approve a transaction. Prepare revision still validates
 * all fixtures, recipe scopes, wheel mappings and the complete show. */
export function reviewCadModes(show: Show, id: string, choices: ReadonlyMap<string, string>) {
  const f = show.fixtures.find((row) => row.id === id);
  if (!f) return;
  const { intervals, stale } = reservations(show.fixtures, f, choices);
  const { dmxUniverse: u, dmxChannel: start } = f;
  const source = describeFixtureMode(f);
  const before = buildPatch([f]).rows[0];
  const address =
    before.spans.length && before.endUniverse !== u
      ? 'U' + slotAddress(u, start) + '–' + slotAddress(before.endUniverse, before.endChannel)
      : modeAddress(u, start, Math.min(512, start + source.channels - 1));
  const overlap = (end: number) =>
    intervals
      .filter((span) => span.start <= end && span.end >= start)
      .map((span) => ({ ...span, start: Math.max(span.start, start), end: Math.min(span.end, end) }));
  const check = cadProgramReviewer(show, id, choices);
  const rows = factory
    .filter((p) => p.catalog !== source.key)
    .map((p) => {
      const key = p.catalog!;
      const { sample, summary } = reference(key);
      const end = start + p.channels.length - 1;
      const overflow = Math.max(0, end - 512);
      const overlaps = overlap(end);
      const same = p.manufacturer === f.personality?.manufacturer && p.name === f.personality.name;
      let reason = '';
      try {
        cadCandidate(f, p);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Review the fixture in Patch.';
        reason = (message.startsWith(f.name + ' · ') ? message.slice(f.name.length + 3) : message).replace(
          ' Choose a compatible mode in Patch.',
          '',
        );
      }
      const diff = compareFixtureModes(f, sample, summary, source);
      if (!reason && !overflow && !overlaps.length && !stale) reason = check(key);
      const fit = !reason && !overflow && !overlaps.length && !stale;
      const travelLoss = (['pan', 'tilt'] as const).filter(
        (k) => source[k] !== null && summary[k] !== null && source[k]! > summary[k]!,
      );
      return {
        key,
        summary,
        diff,
        reason,
        same,
        travelLoss,
        fit,
        overflow,
        overlaps,
        address: modeAddress(u, start, Math.min(512, end)),
      };
    });
  // Keep the product where possible, prefer full travel and precision, then
  // minimize slot use. An address-only conflict precedes incompatible modes.
  rows.sort(
    (a, b) =>
      Number(b.fit) - Number(a.fit) ||
      Number(!!a.reason) - Number(!!b.reason) ||
      Number(b.same) - Number(a.same) ||
      a.travelLoss.length - b.travelLoss.length ||
      a.diff.fineLost.length - b.diff.fineLost.length ||
      a.summary.channels - b.summary.channels ||
      a.key.localeCompare(b.key),
  );
  const last = Math.min(512, (intervals.find((s) => s.end >= start)?.start ?? 513) - 1);
  const plot = {
    intervals,
    start,
    end: before.spans.length
      ? start + before.spans[0].count * (f.personality ? source.channels : wireRoles[f.profile].length) - 1
      : 512,
    capacity: Math.max(0, last - start + 1),
  };
  return {
    source,
    address,
    rows,
    stale,
    universe: u,
    plot,
    overlaps: overlap(plot.end),
    staged: choices.get(id),
    accessory: f.accessory?.name,
  };
}
