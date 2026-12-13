import {
  kinds,
  numberIn,
  roles,
  summarize,
  validateRig,
  validateShow,
  type Cue,
  type Fixture,
  type Show,
  type Venue,
} from './model';
import { validatePersonality, type Personality } from './personalities';
import { validateEffects, type EffectClip } from './fx';
import { validateSet, type SetPiece } from './scenic';

export const bundleFormat = 'open-ambilight/production/1';
export const maxJson = 32 * 1024 * 1024;
export type CueRange = { first: number; last: number };
type Base = { format: typeof bundleFormat; name: string };
export type FixtureRef = Pick<Fixture, 'id' | 'name' | 'kind' | 'group'>;
type Load = FixtureRef & Pick<Fixture, 'circuit' | 'watts' | 'cable'>;
type Rig = {
  fixtures: (Omit<Fixture, 'personality'> & { profileIndex?: number })[];
  profiles: Personality[];
  venue: Venue;
  scenic: boolean;
  set?: SetPiece[];
};
export type ProductionBundle = Base &
  (
    | ({
        kind: 'show';
        cues: Cue[];
        duration: number;
        bpm: number;
        master: number;
        levels: Show['levels'];
        effects?: EffectClip[];
      } & Rig)
    | ({ kind: 'rig' } & Rig)
    | { kind: 'cues'; refs: FixtureRef[]; origin: number; duration: number; bpm: number; cues: Cue[] }
    | { kind: 'effects'; duration: number; bpm: number; effects: EffectClip[] }
    | { kind: 'set'; venue: Venue; set: SetPiece[]; refs: FixtureRef[] }
    | { kind: 'power'; rows: Load[] }
  );
export type BundleKind = ProductionBundle['kind'];

function packRig(show: Show): Rig {
  const index = new Map<string, number>();
  const profiles: Personality[] = [];
  const fixtures = show.fixtures.map(({ personality, ...fixture }) => {
    if (!personality) return fixture;
    const key = JSON.stringify(personality);
    if (!index.has(key)) {
      index.set(key, profiles.length);
      profiles.push(personality);
    }
    return { ...fixture, profileIndex: index.get(key) };
  });
  const { venue, scenic, set } = show;
  return { fixtures, profiles, venue, scenic, set };
}

export function references(fixtures: Fixture[], cues: Cue[] = [], set: SetPiece[] = []): FixtureRef[] {
  const used = new Set<string>();
  for (const c of cues) {
    for (const id of Object.keys(c.focus)) used.add(id);
    for (const layer of c.layers) for (const id of layer.mask ?? []) used.add(id);
  }
  for (const p of set) if (p.fixtureId) used.add(p.fixtureId);
  return fixtures
    .filter((f) => used.has(f.id))
    .map(({ id, name, kind, group }) => ({ id, name, kind, group }));
}

function compose(show: Show, kind: BundleKind, range?: CueRange): ProductionBundle {
  const { name, venue, duration, bpm, cues, effects, set, master, levels } = validateShow(show);
  const base: Base = { format: bundleFormat, name };
  if (range && kind !== 'cues') throw Error('Choose a cue stack to export a cue range.');
  switch (kind) {
    case 'show':
      return { ...base, kind, ...packRig(show), duration, bpm, cues, master, levels, effects };
    case 'rig':
      return { ...base, kind, ...packRig(show) };
    case 'set':
      return { ...base, kind, venue, set: set ?? [], refs: references(show.fixtures, [], set) };
    case 'effects':
      return { ...base, kind, duration, bpm, effects: effects ?? [] };
    case 'power':
      return {
        ...base,
        kind,
        rows: show.fixtures.map(({ id, name, kind, group, circuit, watts, cable }) => ({
          id,
          name,
          kind,
          group,
          circuit,
          watts,
          cable,
        })),
      };
    case 'cues': {
      const { first, last } = range ?? { first: 1, last: cues.length };
      if (
        !Number.isInteger(first) ||
        !Number.isInteger(last) ||
        first < 1 ||
        last < first ||
        last > cues.length
      )
        throw Error('Choose an ascending cue range within the stack.');
      const origin = cues[first - 1].time;
      const span = (cues[last]?.time ?? duration) - origin;
      const selected = cues.slice(first - 1, last).map((c) => ({ ...c, time: c.time - origin }));
      return {
        ...base,
        kind,
        bpm,
        origin,
        duration: span,
        cues: selected,
        refs: references(show.fixtures, selected),
      };
    }
    default:
      throw Error('Unknown production package type.');
  }
}

function fields(v: unknown, allowed: string) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.getPrototypeOf(v) !== Object.prototype)
    throw Error('Expected a record in the production package.');
  const names = allowed.split(' ');
  for (const key of Object.keys(v))
    if (!names.includes(key)) throw Error('Unexpected field in production package: ' + key.slice(0, 48));
}
function list(v: unknown, limit: number) {
  if (!Array.isArray(v) || v.length > limit)
    throw Error('Expected a list of up to ' + limit.toLocaleString('en-US') + ' items.');
}
function text(v: unknown, limit: number, blank = false) {
  return typeof v === 'string' && v.length <= limit && (blank || !!v.trim()) && !/[\x00-\x1f]/.test(v);
}
function ids(rows: { id: string }[]) {
  const known = new Set<string>();
  for (const row of rows) {
    if (!text(row?.id, 128) || known.has(row.id) || Object.hasOwn(Object.prototype, row.id))
      throw Error('Missing, unsafe or duplicate fixture ID.');
    known.add(row.id);
  }
  return known;
}
function checkRefs(refs: FixtureRef[], power = false) {
  list(refs, 8192);
  const known = ids(refs);
  for (const f of refs) {
    fields(f, 'id name group kind' + (power ? ' circuit watts cable' : ''));
    if (
      !text(f.name, 256) ||
      !roles.includes(f.group) ||
      typeof f.kind !== 'string' ||
      !Object.hasOwn(kinds, f.kind)
    )
      throw Error('Invalid fixture reference.');
  }
  return known;
}

const rigFields = 'profiles fixtures venue scenic set';
function unpackRig(data: Rig): Fixture[] {
  fields(data.venue, 'width height depth backdrop');
  if (typeof data.scenic !== 'boolean') throw Error('Missing stage visibility.');
  list(data.fixtures, 8192);
  list(data.profiles, data.fixtures.length);
  for (const profile of data.profiles) {
    fields(profile, 'catalog manufacturer name mode cells panRange tiltRange channels');
    validatePersonality(profile);
    for (const ch of profile.channels) fields(ch, 'role name value cell');
  }
  const used = new Set<number>();
  let expanded = 0;
  const fixtures = data.fixtures.map((f) => {
    fields(
      f,
      'id name kind group ledCount x y width height rotation outputTarget dmxUniverse dmxChannel enabled optic zoom focusDistance gobo depth watts circuit cable focus profile pan tilt profileIndex',
    );
    const { profileIndex, ...rest } = f;
    if (profileIndex === undefined) return rest;
    if (!Number.isInteger(profileIndex) || profileIndex < 0 || profileIndex >= data.profiles.length)
      throw Error('Unknown fixture profile index.');
    used.add(profileIndex);
    const personality = data.profiles[profileIndex];
    expanded += personality.channels.length;
    if (expanded > 524288)
      throw Error('Split this rig into smaller packages. The expanded channel maps exceed 524,288 slots.');
    return { ...rest, personality };
  });
  if (used.size !== data.profiles.length) throw Error('Unused fixture profile in the package.');
  validateRig(fixtures, data.venue);
  return fixtures;
}

function checkSet(set: SetPiece[], venue: Venue, known: Set<string>) {
  validateSet(set, venue);
  for (const p of set) {
    fields(p, 'id name kind color x y z width height depth yaw pitch roll fixtureId mesh');
    if (p.mesh) fields(p.mesh, 'vertices indices');
    if (p.fixtureId !== undefined && !known.has(p.fixtureId))
      throw Error('A set piece refers to an unknown fixture.');
  }
}
function checkEffects(clips: EffectClip[], duration: number) {
  validateEffects(clips, duration);
  for (const clip of clips)
    fields(
      clip,
      'id name kind start duration fadeIn fadeOut intensity volume spread speed color x y depth count enabled pattern seed',
    );
}

function checkCues(cues: Cue[], known: Set<string>, duration: number, bpm: number) {
  list(cues, 512);
  for (const c of cues) {
    fields(c, 'id name time fade notes layers focus');
    list(c.layers, 24);
    if (!c.focus || typeof c.focus !== 'object' || Array.isArray(c.focus))
      throw Error('Check recorded focus.');
    for (const [id, aim] of Object.entries(c.focus)) {
      if (!known.has(id)) throw Error('A recorded focus refers to an unknown fixture.');
      fields(aim, 'pan tilt');
      if (!numberIn(aim.pan, -180, 180) || !numberIn(aim.tilt, -90, 90))
        throw Error('Invalid recorded focus angle.');
    }
    if (c.time >= duration) throw Error('A cue starts outside the package.');
    for (const l of c.layers) {
      fields(
        l,
        'id name enabled target mask effect colors level speed spread signal amount blend phaser movement travel phase zoom gobo',
      );
      if (l.mask !== undefined) {
        list(l.mask, known.size);
        if (new Set(l.mask).size !== l.mask.length || l.mask.some((id) => !known.has(id)))
          throw Error('A layer mask has an unknown or duplicate fixture.');
      }
    }
  }
  // The standalone stack has reference rows rather than a patch. Masks have
  // been checked above. Use Studio's native checks for all other layer values.
  validateShow({
    format: 'open-ambilight/6',
    name: 'Stack',
    fixtures: [],
    venue: { width: 1, height: 1, depth: 1 },
    scenic: false,
    bpm,
    master: 1,
    duration: Math.max(1, duration),
    levels: { ambient: 1, truss: 1, wings: 1, center: 1, rim: 1, floor: 1 },
    cues: cues.map((c) => ({ ...c, focus: {}, layers: c.layers.map((l) => ({ ...l, mask: undefined })) })),
  });
}

export function validateBundle(b: ProductionBundle): Fixture[] {
  if (!b || b.format !== bundleFormat || !text(b.name, 256))
    throw Error('Choose an Open Ambilight production package, version 1.');
  const common = 'format kind name ';
  switch (b.kind) {
    case 'rig':
    case 'show': {
      fields(b, common + rigFields + (b.kind === 'show' ? ' cues duration bpm master levels effects' : ''));
      const fixtures = unpackRig(b),
        known = ids(fixtures);
      if (b.set !== undefined) checkSet(b.set, b.venue, known);
      if (b.kind === 'show') {
        fields(b.levels, roles.join(' '));
        if (b.effects !== undefined) checkEffects(b.effects, b.duration);
        checkCues(b.cues, known, b.duration, b.bpm);
        validateShow(nativeShow(b, fixtures));
      }
      return fixtures;
    }
    case 'power':
      fields(b, common + 'rows');
      checkRefs(b.rows, true);
      for (const r of b.rows)
        if (!text(r.circuit, 256, true) || !numberIn(r.watts, 0, 100000) || !numberIn(r.cable, 0, 100000))
          throw Error('Check circuit, watts and cable length.');
      break;
    case 'set':
      fields(b, common + 'refs venue set');
      fields(b.venue, 'width height depth backdrop');
      validateRig([], b.venue);
      checkSet(b.set, b.venue, checkRefs(b.refs));
      break;
    case 'cues':
      fields(b, common + 'refs origin duration bpm cues');
      if (
        !numberIn(b.duration, 0, 86400) ||
        !b.duration ||
        !numberIn(b.origin, 0, 86400) ||
        b.origin + b.duration > 86400 + 1e-8
      )
        throw Error('Invalid cue range timing.');
      checkCues(b.cues, checkRefs(b.refs), b.duration, b.bpm);
      break;
    case 'effects':
      fields(b, common + 'duration bpm effects');
      if (!numberIn(b.duration, 1, 86400) || !numberIn(b.bpm, 40, 240))
        throw Error('Invalid effects timeline.');
      checkEffects(b.effects, b.duration);
      break;
    default:
      throw Error('Unknown production package type.');
  }
  return [];
}

export function nativeShow(b: Extract<ProductionBundle, { kind: 'show' }>, fixtures: Fixture[]): Show {
  const { name, venue, scenic, duration, bpm, master, levels, cues, effects, set } = b;
  return {
    format: 'open-ambilight/6',
    name,
    venue,
    scenic,
    duration,
    bpm,
    master,
    levels,
    cues,
    fixtures,
    ...(effects === undefined ? {} : { effects }),
    ...(set === undefined ? {} : { set }),
  };
}

export function exportBundle(show: Show, kind: BundleKind, range?: CueRange): string {
  const b = compose(show, kind, range);
  validateBundle(b);
  const json = JSON.stringify(b);
  if (new TextEncoder().encode(json).length > maxJson)
    throw Error('The production JSON exceeds 32 MiB. Split this project into modules.');
  return json;
}
export function parseBundle(json: string): ProductionBundle {
  if (json.length > maxJson || new TextEncoder().encode(json).length > maxJson)
    throw Error('The production JSON exceeds 32 MiB.');
  let b: ProductionBundle;
  try {
    b = JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Cannot read this production JSON.');
  }
  validateBundle(b);
  return b;
}

export function bundleSummary(b: ProductionBundle): string {
  const fixtures = validateBundle(b);
  const seconds = (n: number) => Number(n.toFixed(3)) + ' s';
  let stats: string;
  switch (b.kind) {
    case 'power':
      stats =
        b.rows.length +
        ' fixtures · ' +
        new Set(b.rows.map((r) => r.circuit).filter((s) => s.trim())).size +
        ' circuits · ' +
        b.rows.reduce((n, r) => n + r.watts, 0) +
        ' W · ' +
        Number(b.rows.reduce((n, r) => n + r.cable, 0).toFixed(3)) +
        ' m cable';
      break;
    case 'set':
      stats = b.set.length + ' pieces · ' + b.refs.length + ' linked fixtures';
      break;
    case 'effects':
      stats = b.effects.length + ' previews · ' + seconds(b.duration);
      break;
    case 'cues':
      stats =
        b.cues.length +
        ' cues · ' +
        b.cues.reduce((n, c) => n + c.layers.length, 0) +
        ' layers · ' +
        seconds(b.duration) +
        ' from ' +
        seconds(b.origin);
      break;
    default:
      stats =
        fixtures.length +
        ' fixtures · ' +
        b.profiles.length +
        ' channel maps · ' +
        summarize(fixtures).watts +
        ' W · ' +
        (b.set?.length ?? 0) +
        ' set pieces';
      if (b.kind === 'show')
        stats +=
          ' · ' +
          b.cues.length +
          ' cues · ' +
          (b.effects?.length ?? 0) +
          ' previews · ' +
          seconds(b.duration);
  }
  return b.name + ' · ' + stats;
}
