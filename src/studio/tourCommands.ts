import type { StageGroupRole } from '../types';
import { localRequest } from './director';
import { groups, roles, type Fixture, type Show } from './model';
import { maxCommand, maxSteps, planSteps } from './showPlan';
import { fillTour } from './tourFill';
import { validateRules, type TourRules } from './tourMap';
import { isPixelBank } from './pixelLook';
import { checkFeeds } from './tourPixels';

function available(fixtures: readonly Fixture[]) {
  const present = new Set(fixtures.map((f) => f.group));
  return roles.filter((r) => present.has(r));
}

function group(label: string, present: StageGroupRole[], side: string) {
  const role = roles.find((r) => r === label || groups[r].toLowerCase() === label);
  if (!role || !present.includes(role)) throw Error('Choose an existing ' + side + ' group.');
  return role;
}

// The order of comma lists is significant for a pairwise clone. Never
// silently collapse repeated fixture numbers or sort them by the patch.
function fixtureIds(input: string, fixtures: readonly Fixture[], side: string) {
  const ids = new Set<string>();
  const text = input.replace(/^fixtures? /, '').replace(/ (?:through|thru) /g, '-');
  for (const token of text.split(',')) {
    const match = /^#?([1-9]\d{0,3})(?:\s*-\s*#?([1-9]\d{0,3}))?$/.exec(token.trim());
    if (!match) throw Error('Use fixture numbers or ranges, such as 1,3-5.');
    const first = Number(match[1]),
      last = Number(match[2] ?? match[1]);
    if (first > last || last > fixtures.length)
      throw Error('Choose ascending ' + side + ' fixture ranges from 1 to ' + fixtures.length + '.');
    for (let i = first; i <= last; i++) {
      const id = fixtures[i - 1].id;
      if (ids.has(id)) throw Error('Each ' + side + ' fixture can appear only once.');
      ids.add(id);
    }
  }
  return [...ids];
}

/** Edit mapping rules only. Nothing here repatches a show or sends output. */
export function applyTourCommands(
  source: Show,
  destination: Show,
  rules: TourRules,
  text: string,
): TourRules {
  const lines = planSteps(text);
  const src = source.fixtures,
    dst = destination.fixtures;
  if (!src.length || !dst.length) throw Error('Choose a source and destination rig with fixtures.');
  let draft = structuredClone(validateRules(src, dst, rules));
  const from = available(src),
    to = available(dst);
  const mapped = new Set<StageGroupRole>();
  const assigned = new Set<string>();
  const feeds = new Set<string>();
  let pins = new Map(Object.entries(draft.pins));
  let mode: TourRules['mode'] | undefined;
  for (const [i, raw] of lines.entries()) {
    try {
      const line = raw.toLowerCase().replace(/\s+/g, ' ');
      const match = /^match (identity|spatial|spread|capability)$/.exec(line);
      const map = /^map (.+?) to (.+)$/.exec(line);
      const fill = /^fill (.+?) from (.+)$/.exec(line);
      const pixel = /^feed (\S+) from (\S+)$/.exec(line);
      const clone = /^clone (.+?) to (.+)$/.exec(line);
      const edit = /^(skip|release) (.+)$/.exec(line);
      if (match || line === 'spread the rig across all matching fixtures') {
        const next = (match?.[1] ?? 'spread') as TourRules['mode'];
        if (mode && mode !== next) throw Error('Choose one match mode.');
        mode = draft.mode = next;
      } else if (line === 'clear overrides') {
        draft.roles = {};
        delete draft.feeds;
        feeds.clear();
        pins.clear();
        mapped.clear();
        assigned.clear();
      } else if (pixel) {
        const [,bank,input] = pixel;
        if (!isPixelBank(bank) || !(isPixelBank(input) || input === 'layers' || input === 'auto'))
          throw Error('Use a pixel bank, for example “feed strip-floor from matrix-center”.');
        if (feeds.has(bank)) throw Error('Choose one pixel feed per destination.');
        feeds.add(bank);
        if (input === 'auto') {
          delete draft.feeds?.[bank];
          if (draft.feeds && !Object.keys(draft.feeds).length) delete draft.feeds;
        } else (draft.feeds ??= {})[bank] = input;
        validateRules(src,dst,draft);
        checkFeeds(source,draft);
      } else if (fill) {
        const target = fill[1] === 'all' ? 'all' : group(fill[1], to, 'destination');
        const donor = group(fill[2], from, 'source');
        // Fill only destinations left open by earlier rules in this draft.
        // Later commands must see the newly reserved destinations too.
        draft.pins = Object.fromEntries(pins);
        draft = fillTour(source, destination, draft, target, donor);
        pins = new Map(Object.entries(draft.pins));
      } else if (map) {
        const role = group(map[1], from, 'source');
        if (map[2] === 'reset') {
          delete draft.roles[role];
          mapped.delete(role);
        } else {
          if (mapped.has(role)) throw Error('Map each source group only once, or reset it first.');
          draft.roles[role] = map[2] === 'none' ? null : group(map[2], to, 'destination');
          mapped.add(role);
        }
      } else if (clone || edit) {
        const sources = fixtureIds(clone ? clone[1] : edit![2].replace(/ to /g, ' through '), src, 'source');
        const targets = clone ? fixtureIds(clone[2], dst, 'destination') : [];
        if (clone && sources.length !== 1 && sources.length !== targets.length)
          throw Error('Clone one source to many fixtures, or use equal source and destination counts.');
        // Resolve the entire line together, including any previously pinned
        // sources trading destinations. Never steal from an unrelated source.
        if (clone) {
          const replacing = new Set(sources);
          const claimed = new Set(targets);
          for (const [id, ids] of pins)
            if (!replacing.has(id) && ids.some((target) => claimed.has(target)))
              throw Error('Duplicate destination. Release its current source before reassigning.');
        }
        sources.forEach((id, j) => {
          if (edit?.[1] === 'release') {
            pins.delete(id);
            assigned.delete(id);
          } else {
            if (assigned.has(id)) throw Error('Assign each source only once, or release it first.');
            pins.set(id, !clone ? [] : sources.length > 1 ? [targets[j]] : targets);
            assigned.add(id);
          }
        });
      } else {
        throw Error('Use match, map, feed, fill, clone, skip, release or clear overrides.');
      }
    } catch (error) {
      throw Error(
        'Step ' + (i + 1) + ' · ' + (error instanceof Error ? error.message : 'Check this mapping.'),
      );
    }
  }
  draft.pins = Object.fromEntries(pins);
  return validateRules(src, dst, draft);
}

export async function suggestTour(
  brief: string,
  source: Show,
  destination: Show,
  rules: TourRules,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  const request = brief.trim();
  if (!request || request.length > 1600) throw Error('Describe the mapping in 1–1,600 characters.');
  const src = source.fixtures,
    dst = destination.fixtures;
  if (!src.length || !dst.length) throw Error('Choose a source and destination rig with fixtures.');
  validateRules(src, dst, rules);
  // Keep IDs, labels, addresses, venue geometry and the score on this side
  // of the request. Numbering must still mean the same thing on return.
  const order = (s: Show) => s.fixtures.map((f) => [f.id, f.group]);
  const signature = () => JSON.stringify([order(source), order(destination), rules]);
  const initial = signature();
  const context =
    'Tour v1\n' +
    JSON.stringify({
      source: src.length,
      destination: dst.length,
      sourceGroups: available(src),
      destinationGroups: available(dst),
      mode: rules.mode,
    });
  const reply = await localRequest('direct', { task: 'plan', brief: request, context }, signal);
  signal.throwIfAborted();
  if (signature() !== initial)
    throw Error('The rig or mapping changed. Draft again with the new fixture order.');
  if (
    !reply ||
    Object.keys(reply).length !== 1 ||
    !Array.isArray(reply.commands) ||
    !reply.commands.length ||
    reply.commands.length > maxSteps ||
    !reply.commands.every(
      (line: unknown) =>
        typeof line === 'string' &&
        line.trim() &&
        line.length <= maxCommand &&
        !/[\x00-\x1f\u007f\u0085\u2028\u2029]/.test(line),
    )
  )
    throw Error('No valid touring draft returned.');
  const text = reply.commands.join('\n');
  applyTourCommands(source, destination, rules, text);
  return text;
}
