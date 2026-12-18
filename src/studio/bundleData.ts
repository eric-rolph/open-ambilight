import { projectWall } from './projectWall';
import {
  kinds,
  numberIn,
  roles,
  summarize,
  validateCueStack,
  validateRig,
  validateShow,
  type Cue,
  type Fixture,
  type Show,
  type Venue,
} from './model';
import { validatePersonality, type Personality } from './personalities';
import { declarationBudget } from './fixtureFidelity';
import { validateEffects, type EffectClip } from './fx';
import { validateSet, type SetPiece } from './scenic';
import { validateExecutors, maxPages, pageSize, maxTake, type Executor, type TakeEvent } from './executors';
import { maxLibrary, validateLibrary, type LibraryEntry } from './library';
import { balanceRows } from './bundleBalance';
import { trackedSources } from './tracking';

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
        beatOffset?: number;
        beatSha256?: string;
        wallScore?: Show['wallScore'];
        timecode?: Show['timecode'];
        desk?: Show['desk'];
        projection?: Show['projection'];
        equipmentPreview?: boolean;
        outputAimPreview?: boolean;
        referencePassages?: Show['referencePassages'];
        lyrics?: Show['lyrics'];
        master: number;
        levels: Show['levels'];
        wallSurfaces?: Show['wallSurfaces'];
        effects?: EffectClip[];
        library?: LibraryEntry[];
        executors?: Executor[];
        take?: TakeEvent[];
      } & Rig)
    | ({ kind: 'rig' } & Rig)
    | { kind: 'library'; refs: FixtureRef[]; library: LibraryEntry[] }
    | {
        kind: 'cues';
        refs: FixtureRef[];
        origin: number;
        duration: number;
        bpm: number;
        cues: Cue[];
        library?: LibraryEntry[];
      }
    | {
        kind: 'playbacks';
        library?: LibraryEntry[];
        refs: FixtureRef[];
        duration: number;
        bpm: number;
        executors: Executor[];
        take?: TakeEvent[];
      }
    | { kind: 'effects'; duration: number; bpm: number; effects: EffectClip[] }
    | { kind: 'set'; venue: Venue; set: SetPiece[]; refs: FixtureRef[] }
    | { kind: 'power'; rows: Load[] }
  );
export type BundleKind = ProductionBundle['kind'];

/** Recipe references need the show's desk, which standalone modules cannot carry. */
export function usesRecipePool(kind: BundleKind, source: { cues?: Cue[]; executors?: Executor[] }) {
  if (kind === 'cues') return !!source.cues?.some((cue) => cue.recipes);
  if (kind === 'playbacks') return !!source.executors?.some((x) => x.steps.some((cue) => cue.recipes));
  return false;
}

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

export function references(
  fixtures: Fixture[],
  cues: Cue[] = [],
  set: SetPiece[] = [],
  library: LibraryEntry[] = [],
  take: TakeEvent[] = [],
): FixtureRef[] {
  const used = new Set<string>();
  for (const e of take) if (e.target) used.add(e.target.fixture);
  for (const c of cues) {
    for (const id of Object.keys(c.focus)) used.add(id);
    for (const id of Object.keys(c.marks ?? {})) used.add(id);
    for (const id of Object.keys(c.tracking ?? {})) used.add(id);
    if (c.assert && c.assert !== 'all') for (const id of Object.keys(c.assert.fixtures ?? {})) used.add(id);
    for (const id of Object.keys(c.transition?.individual ?? {})) used.add(id);
    for (const part of c.transition?.parts ?? []) for (const id of part.fixtures) used.add(id);
    for (const layer of c.layers) for (const id of layer.mask ?? []) used.add(id);
  }
  for (const p of set) {
    if (p.fixtureId) used.add(p.fixtureId);
    for (const id of p.hung ?? []) used.add(id);
  }
  for (const entry of library) for (const id of entry.values.mask ?? []) used.add(id);
  return fixtures
    .filter((f) => used.has(f.id))
    .map(({ id, name, kind, group }) => ({ id, name, kind, group }));
}

function dependencies(library: LibraryEntry[] | undefined, cues: Cue[]) {
  const ids = new Set<string>();
  for (const cue of cues)
    for (const l of cue.layers) for (const id of Object.values(l.links ?? {})) ids.add(id);
  return ids.size ? library?.filter((entry) => ids.has(entry.id)) : undefined;
}

function compose(show: Show, kind: BundleKind, range?: CueRange): ProductionBundle {
  const { name, venue, duration, bpm, cues, effects, set, master, levels, executors, take, library } =
    validateShow(show);
  const base: Base = { format: bundleFormat, name };
  if (range && kind !== 'cues') throw Error('Choose a cue stack to export a cue range.');
  switch (kind) {
    case 'show':
      return {
        ...base,
        kind,
        ...packRig(show),
        duration,
        bpm,
        beatOffset: show.beatOffset,
        beatSha256: show.beatSha256,
        wallScore: show.wallScore,
        ...(show.timecode ? { timecode: structuredClone(show.timecode) } : {}),
        ...(show.desk ? {desk:show.desk}:{}),
        projection: show.projection,
        equipmentPreview: show.equipmentPreview,
        outputAimPreview: show.outputAimPreview,
        referencePassages: show.referencePassages,
        lyrics: show.lyrics,
        cues,
        master,
        levels,
        ...(show.wallSurfaces === undefined ? {} : { wallSurfaces: show.wallSurfaces }),
        effects,
        executors,
        take,
        library,
      };
    case 'rig':
      return { ...base, kind, ...packRig(show) };
    case 'set':
      return { ...base, kind, venue, set: set ?? [], refs: references(show.fixtures, [], set) };
    case 'effects':
      return { ...base, kind, duration, bpm, effects: effects ?? [] };
    case 'library':
      return { ...base, kind, library: library ?? [], refs: references(show.fixtures, [], [], library) };
    case 'playbacks': {
      const steps = executors?.flatMap((x) => x.steps) ?? [];
      return {
        ...base,
        kind,
        duration,
        bpm,
        executors: executors ?? [],
        take,
        library: dependencies(library, steps),
        refs: references(show.fixtures, steps, [], [], take),
      };
    }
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
      // The source of an inherited value can be outside this export. Capture
      // the state at entry once, leaving every subsequent cue sparse.
      // trackedSources settles earlier trajectories and retains the paths
      // authored on this first cue, even when other axes are inherited.
      if (first > 1) {
        const entry = trackedSources(cues, first - 1);
        if (entry.size) selected[0].tracking = structuredClone(Object.fromEntries(entry));
      }
      return {
        ...base,
        kind,
        bpm,
        origin,
        duration: span,
        cues: selected,
        library: dependencies(library, selected),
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
  fields(data.venue, 'width height depth backdrop mvrFloorMm sky twilight');
  if (typeof data.scenic !== 'boolean') throw Error('Missing stage visibility.');
  list(data.fixtures, 8192);
  list(data.profiles, data.fixtures.length);
  for (const profile of data.profiles) {
    fields(profile, 'catalog manufacturer name mode cells panRange tiltRange channels fidelity');
    validatePersonality(profile);
    for (const ch of profile.channels) fields(ch, 'role name value cell range');
  }
  const used = new Set<number>();
  const countDetails = declarationBudget();
  let expanded = 0;
  const fixtures = data.fixtures.map((f) => {
    fields(
      f,
      'id name kind group ledCount x y width height rotation outputTarget dmxUniverse dmxChannel enabled optic zoom iris frost framing strobe focusDistance gobo depth watts circuit cable focus profile pan tilt panRate tiltRate settleSeconds zoomRate matchedPreview profileIndex mvr pixelFeed accessory prismFit bladeFit photometry',
    );
    if (f.prismFit !== undefined) fields(f.prismFit, 'catalog circular linear travel rpm');
    if (f.accessory !== undefined) fields(f.accessory, 'name transmission angle');
    const { profileIndex, ...rest } = f;
    if (profileIndex === undefined) return rest;
    if (!Number.isInteger(profileIndex) || profileIndex < 0 || profileIndex >= data.profiles.length)
      throw Error('Unknown fixture profile index.');
    used.add(profileIndex);
    const personality = data.profiles[profileIndex];
    countDetails(personality.fidelity);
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
    fields(p, 'id name kind color x y z width height depth yaw pitch roll fixtureId hung kinetic mesh');
    if (p.mesh) fields(p.mesh, 'vertices indices doubleSided');
    if (p.fixtureId !== undefined && !known.has(p.fixtureId))
      throw Error('A set piece refers to an unknown fixture.');
    if (p.hung?.some((id) => !known.has(id)))
      throw Error('Unknown hanging fixture on “' + p.name + '”. Repair the links in Set designer.');
  }
}
function checkEffects(clips: EffectClip[], duration: number) {
  validateEffects(clips, duration);
  for (const clip of clips)
    fields(
      clip,
      'id name kind start duration fadeIn fadeOut intensity volume spread speed color x y depth count enabled pattern seed ' +
      'rays opening incline spectrum phrasing divergence chopRate pitch yaw mount',
    );
}

// Validate the wire fields and explicit target references. Native cue validation
// checks the look, local step times and ranges independently of the main stack.
function checkCueFields(cues: Cue[], known: Set<string>) {
  list(cues, 2048);
  if (!cues.length) throw Error('Include at least one cue in each stack.');
  for (const c of cues) {
    fields(
      c,
      'id name time fade notes layers focus trigger transition marks tracking assert balance phraseFamily scoreOrigin arc live pixels pixelTracks videoCall program callNumber recipes kinetic twilight wallMix projection',
    );
    list(c.layers, 24);
    if (!c.focus || typeof c.focus !== 'object' || Array.isArray(c.focus))
      throw Error('Check recorded focus.');
    for (const [id, aim] of Object.entries(c.focus)) {
      if (!known.has(id)) throw Error('A recorded focus refers to an unknown fixture.');
      fields(aim, 'pan tilt');
      if (!numberIn(aim.pan, -180, 180) || !numberIn(aim.tilt, -90, 90))
        throw Error('Invalid recorded focus angle.');
    }
    for (const l of c.layers) {
      fields(
        l,
        'id name enabled target mask effect colors keepColor liveOverlay level speed spread signal amount blend phaser movement travel phase zoom iris frost focusDistance framing strobe panSpin tiltSpin gobo links point choreography focusPath inheritMotion program',
      );
      if (l.point !== undefined) fields(l.point, 'x y depth');
      if (l.links !== undefined) fields(l.links, 'color move beam level group point');
      if (l.mask !== undefined) {
        list(l.mask, known.size);
        if (new Set(l.mask).size !== l.mask.length || l.mask.some((id) => !known.has(id)))
          throw Error('A layer mask has an unknown or duplicate fixture.');
      }
    }
  }
}

function checkPlaybackFields(bank: Pick<Show, 'executors' | 'take'>, known: Set<string>) {
  if (bank.executors !== undefined) {
    list(bank.executors, maxPages * pageSize);
    let total = 0;
    for (const x of bank.executors) {
      fields(x, 'id slot name steps mode beat level attack release blend motion exclusive trackingPriority priorityClass hardLtp assertAll controls sequenceSource');
      list(x.steps, 32);
      if ((total += x.steps.length) > 256) throw Error('Use up to 256 steps across all playbacks.');
      if (x.steps.length || x.sequenceSource === undefined) checkCueFields(x.steps, known);
    }
  }
  if (bank.take !== undefined) {
    list(bank.take, maxTake);
    for (const event of bank.take) fields(event, 'at executor action value target');
  }
}

function checkLibraryFields(library: LibraryEntry[] | undefined) {
  if (library === undefined) return;
  list(library, maxLibrary);
  for (const entry of library) {
    fields(entry, 'id name kind values');
    fields(
      entry.values,
      'colors movement speed travel phase zoom iris frost framing gobo level signal amount target mask point',
    );
    if (entry.values.point !== undefined) fields(entry.values.point, 'x y depth');
  }
}

function checkAttached(library: LibraryEntry[] | undefined, fixtures: FixtureRef[], cues: Cue[]) {
  checkLibraryFields(library);
  validateLibrary({ library, fixtures, cues });
  if (library && library.length !== (dependencies(library, cues)?.length ?? 0))
    throw Error('A cue or playback package may contain only linked palettes.');
}

export function validateBundle(b: ProductionBundle): Fixture[] {
  if (!b || b.format !== bundleFormat || !text(b.name, 256))
    throw Error('Choose an Open Ambilight production package, version 1.');
  const common = 'format kind name ';
  switch (b.kind) {
    case 'rig':
    case 'show': {
      fields(
        b,
        common +
          rigFields +
          (b.kind === 'show'
            ? ' cues duration bpm beatOffset beatSha256 wallScore timecode desk referencePassages lyrics master levels wallSurfaces effects executors take library projection equipmentPreview outputAimPreview'
            : ''),
      );
      const fixtures = unpackRig(b),
        known = ids(fixtures);
      if (b.set !== undefined) checkSet(b.set, b.venue, known);
      if (b.kind === 'show') {
        fields(b.levels, roles.join(' '));
        if (b.effects !== undefined) checkEffects(b.effects, b.duration);
        checkCueFields(b.cues, known);
        checkPlaybackFields(b, known);
        checkLibraryFields(b.library);
        validateShow(nativeShow(b, fixtures));
        if (b.projection) {
          fields(b.projection, 'projectors zones clipIds art closed path depth radius beats');
          for (const p of b.projection.projectors) fields(p, 'x y z name phase');
          for (const z of b.projection.zones) fields(z, 'x y z w h d name kind');
          for (const dot of [...b.projection.art, ...b.projection.path]) fields(dot, 'x y');
        }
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
      fields(b.venue, 'width height depth backdrop mvrFloorMm sky twilight');
      validateRig([], b.venue);
      checkSet(b.set, b.venue, checkRefs(b.refs));
      break;
    case 'library':
      fields(b, common + 'refs library');
      checkRefs(b.refs);
      if (b.library === undefined) throw Error('Missing palette library.');
      checkLibraryFields(b.library);
      validateLibrary({ fixtures: b.refs, library: b.library, cues: [] });
      break;
    case 'cues':
      fields(b, common + 'refs origin duration bpm cues library');
      if (
        !numberIn(b.duration, 0, 86400) ||
        !numberIn(b.bpm, 40, 240) ||
        !b.duration ||
        !numberIn(b.origin, 0, 86400) ||
        b.origin + b.duration > 86400 + 1e-8
      )
        throw Error('Invalid cue range timing.');
      checkCueFields(b.cues, checkRefs(b.refs));
      if (usesRecipePool(b.kind, b))
        throw Error('Use a complete show bundle to carry recipe groups and presets.');
      validateCueStack({ fixtures: b.refs, duration: b.duration, cues: b.cues });
      checkAttached(b.library, b.refs, b.cues);
      break;
    case 'playbacks':
      fields(b, common + 'refs duration bpm executors take library');
      if (!numberIn(b.duration, 1, 86400) || !numberIn(b.bpm, 40, 240))
        throw Error('Invalid playback timeline.');
      if (b.executors === undefined) throw Error('Missing playback list.');
      checkPlaybackFields(b, checkRefs(b.refs));
      if (usesRecipePool(b.kind, b))
        throw Error('Use a complete show bundle to carry recipe groups and presets.');
      validateExecutors({
        fixtures: b.refs,
        duration: b.duration,
        bpm: b.bpm,
        executors: b.executors,
        take: b.take,
      });
      checkAttached(
        b.library,
        b.refs,
        b.executors.flatMap((x) => x.steps),
      );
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
  const { name, venue, scenic, duration, bpm, master, levels, cues, effects, set, executors, take, library } =
    b;
  return {
    format: 'open-ambilight/6',
    name,
    venue,
    scenic,
    duration,
    bpm,
    ...(b.beatOffset === undefined ? {} : { beatOffset: b.beatOffset }),
    ...(b.desk ? {desk:structuredClone(b.desk)}:{}),
    ...(b.timecode === undefined ? {} : { timecode: structuredClone(b.timecode) }),
    ...(b.projection === undefined ? {} : { projection: structuredClone(b.projection) }),
    ...(b.equipmentPreview === undefined ? {} : { equipmentPreview: b.equipmentPreview }),
    ...(b.outputAimPreview === undefined ? {} : { outputAimPreview: b.outputAimPreview }),
    ...(b.referencePassages === undefined ? {} : { referencePassages: b.referencePassages }),
    ...(b.lyrics === undefined ? {} : { lyrics: b.lyrics }),
    ...(b.beatSha256 === undefined ? {} : { beatSha256: b.beatSha256 }),
    ...(b.wallScore === undefined ? {} : { wallScore: structuredClone(b.wallScore) }),
    master,
    levels,
    cues,
    fixtures,
    ...(effects === undefined ? {} : { effects }),
    ...(set === undefined ? {} : { set }),
    ...(b.wallSurfaces === undefined ? {} : { wallSurfaces: b.wallSurfaces }),
    ...(executors === undefined ? {} : { executors }),
    ...(take === undefined ? {} : { take }),
    ...(library === undefined ? {} : { library }),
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
  const paletteCount = (n: number) => (n === 1 ? '1 palette' : n + ' palettes');
  let stats: string;
  switch (b.kind) {
    case 'library':
      stats =
        paletteCount(b.library.length) +
        ' · ' +
        b.refs.length +
        (b.refs.length === 1 ? ' linked fixture' : ' linked fixtures');
      break;
    case 'playbacks':
      stats =
        b.executors.length +
        ' playbacks · ' +
        b.executors.reduce((n, x) => n + x.steps.length, 0) +
        ' steps · ' +
        (b.take?.length ?? 0) +
        ' recorded events · ' +
        b.bpm +
        ' BPM';
      break;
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
          (b.executors?.length ?? 0) +
          ' playbacks · ' +
          (b.take?.length ?? 0) +
          ' recorded events · ' +
          (b.effects?.length ?? 0) +
          ' previews · ' +
          seconds(b.duration);
      if (b.kind === 'show' && b.wallScore) {
        const count = b.wallScore.score.scenes.length;
        stats += ' · ' + count + (count === 1 ? ' wall cut' : ' wall cuts') +
          (projectWall(b) ? '' : ' (recording mismatch)');
        const locks = b.wallScore.mapping;
        if (locks?.length) {
          const panels = new Set(fixtures.filter(f => f.kind === 'matrix').map(f => f.id));
          const missing = locks.filter(entry => !panels.has(entry.id)).length;
          stats += ' · ' + locks.length + (locks.length === 1 ? ' cabinet lock' : ' cabinet locks');
          if (missing) stats += ' (' + missing + ' without a matching panel)';
        }
      }
      if (b.kind === 'show' && b.lyrics?.length)
        stats += ' · ' + b.lyrics.length + (b.lyrics.length === 1 ? ' lyric line' : ' lyric lines');
  }
  if (b.kind === 'show' || b.kind === 'cues' || b.kind === 'playbacks') {
    if (b.kind !== 'playbacks') {
      const marks = b.cues.reduce((n, cue) => n + Object.keys(cue.marks ?? {}).length, 0);
      if (marks) stats += ' · ' + marks + (marks === 1 ? ' mark' : ' marks');
      const tracks = b.cues.reduce((n, cue) => n + Object.keys(cue.tracking ?? {}).length, 0);
      if (tracks) stats += ' · ' + tracks + (tracks === 1 ? ' tracking row' : ' tracking rows');
    }
    if (b.library?.length) stats += ' · ' + paletteCount(b.library.length);
    const count = Array.from(balanceRows(b)).length;
    if (count) stats += ' · ' + count + (count === 1 ? ' balance adjustment' : ' balance adjustments');
  }
  return b.name + ' · ' + stats;
}
