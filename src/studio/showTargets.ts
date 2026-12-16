import { callLabel, callNumber } from './callNumbers';
import type { Fixture, Show } from './model';
import { channelName, slotAddress } from './outputReview';
import { buildPatch, MAX_UNIVERSE, type Patch } from './patch';
import { isChannelLookup } from './toolSearch';

type Target = { kind: 'cue' | 'fixture'; index: number; title: string; detail: string };
const limit = 8;

function words(value: string) {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
}

function plotIds(fixture: Fixture) {
  const { fixtureId, fixtureIdNumeric } = fixture.mvr ?? {};
  return [...new Set([fixtureId, fixtureIdNumeric?.toString()].filter((v): v is string => !!v))];
}

function describe(s: Show, kind: Target['kind'], index: number): Target {
  if (kind === 'cue') {
    const c = s.cues[index];
    const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
    const start = pad(c.time / 60) + ':' + pad(c.time % 60) + '.' + pad((c.time * 100) % 100);
    return {
      kind,
      index,
      title: 'Cue ' + callLabel(c, index) + ' · ' + c.name,
      detail: start + ' · Fade ' + Number(c.fade.toFixed(3)) + ' s',
    };
  }
  const f = s.fixtures[index];
  const p = f.personality;
  const ids = plotIds(f);
  const detail = [
    'DMX ' + slotAddress(f.dmxUniverse, f.dmxChannel),
    p && [p.manufacturer, p.name, p.mode].join(' '),
    ids.length && 'MVR ID ' + ids.join(' / '),
    !f.enabled && 'Disabled',
  ]
    .filter(Boolean)
    .join(' · ');
  return { kind, index, title: 'Fixture ' + (index + 1) + ' · ' + f.name, detail };
}

// Collisions and repeated plot labels need a choice, even on a disabled rig.
function matchingFixtures(s: Show, matches: (f: Fixture) => boolean) {
  const hits: Target[] = [];
  for (const [i, f] of s.fixtures.entries()) {
    if (matches(f)) hits.push(describe(s, 'fixture', i));
    if (hits.length === limit) break;
  }
  return hits;
}

/** Walk actual spans rather than materializing a per-channel index. Padding between
 * whole pixels has no owner, and does not advance the fixture's local slot. */
function channelTargets(s: Show, value: string, patch?: Patch): Target[] {
  const match = /^u(\d+)\s*[./:]\s*(\d+)$/.exec(value);
  if (!match) return [];
  const universe = Number(match[1]), channel = Number(match[2]);
  if (universe < 1 || universe > MAX_UNIVERSE || channel < 1 || channel > 512) return [];
  const hits: Target[] = [];
  const { rows } = patch ?? buildPatch(s.fixtures);
  for (let i = 0; i < rows.length && hits.length < limit; i++) {
    const row = rows[i], f = s.fixtures[i];
    if (!row.spans.length || universe < row.spans[0].universe || universe > row.endUniverse || f?.id !== row.id) continue;
    const width = row.custom ? row.channels : row.channels / row.fixture.ledCount;
    let offset = 0;
    for (const span of row.spans) {
      const size = span.count * width;
      if (span.universe < universe) {
        offset += size;
        continue;
      }
      const delta = channel - span.channel;
      if (span.universe === universe && delta >= 0 && delta < size) {
        const slot = offset + delta;
        const hit = describe(s, 'fixture', i);
        hit.detail = ['U' + slotAddress(universe, channel), 'Slot ' + (slot + 1), channelName(f, slot),
          hit.detail, ...row.errors].join(' · ');
        hits.push(hit);
      }
      break;
    }
  }
  return hits;
}

/** Return plain text for display. Numeric addresses never fall back to a partial name match. */
export function findTargets(s: Show, query: string, patch?: Patch): Target[] {
  const text = query.trim().normalize('NFKC').toLowerCase();
  const prefix = /^(cue|fixture|dmx|mvr)(?=$|[\s:#@])/.exec(text);
  const scope = prefix?.[1];
  const value = scope ? text.slice(scope.length).replace(/^\s*[:#@]?\s*/, '') : text;
  if (!value) return [];

  if (isChannelLookup(text)) return channelTargets(s, value, patch);
  if (scope === 'dmx') {
    const address = /^(\d+)\s*[./:]\s*(\d+)$/.exec(value);
    if (!address) return [];
    const universe = Number(address[1]), channel = Number(address[2]);
    return matchingFixtures(s, (f) => f.dmxUniverse === universe && f.dmxChannel === channel);
  }
  if (scope === 'mvr') {
    const id = value.replace(/^id\s+/, '');
    return matchingFixtures(s, (f) => plotIds(f).some((v) => v.normalize('NFKC').toLowerCase() === id));
  }
  if (/^[\d.+-]+$/.test(value)) {
    if (scope === 'fixture' && /^\d+$/.test(value)) {
      const i = Number(value) - 1;
      return s.fixtures[i] ? [describe(s, 'fixture', i)] : [];
    }
    if (scope === 'cue' && /^(?:\d+|\d*\.\d{1,3})$/.test(value)) {
      const i = s.cues.findIndex((c, index) => callNumber(c, index) === Number(value));
      return i < 0 ? [] : [describe(s, 'cue', i)];
    }
    return [];
  }

  const needle = words(value);
  if (!needle || /^(the|a|an|and|of|to|cue|fixture|dmx|mvr)$/.test(needle)) return [];
  const tokens = needle.split(' ');
  const buckets: Target[][] = [[], [], [], []];
  function consider(kind: Target['kind'], i: number, name: string, model = '') {
    const label = words(name);
    const terms = (model ? label + ' ' + model : label).split(' ');
    const match = tokens.every((q) => terms.some((t) => t === q || (!/\d$/.test(q) && t.startsWith(q))));
    if (!match) return;
    const rank =
      label === needle ? 0 : label.startsWith(needle) ? 1 : tokens.every((q) => terms.includes(q)) ? 2 : 3;
    if (buckets[rank].length < limit) buckets[rank].push(describe(s, kind, i));
  }
  if (scope !== 'fixture') s.cues.forEach((c, i) => consider('cue', i, c.name));
  if (scope !== 'cue') {
    // A large patch repeats the same models. Keep this cache local so an edit is visible on the next search.
    const models = new Map<string, string>();
    s.fixtures.forEach((f, i) => {
      const p = f.personality;
      if (!p) return consider('fixture', i, f.name);
      const key = [p.manufacturer, p.name, p.mode, p.catalog].join(' ');
      if (!models.has(key)) models.set(key, words(key));
      consider('fixture', i, f.name, models.get(key));
    });
  }
  return buckets.flat().slice(0, limit);
}
