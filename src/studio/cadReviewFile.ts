import {
  productionAnalysis,
  productionSettings,
  readProductionSettings,
  type CadProductionDraft,
  type SavedProduction,
} from './cadProductionDraft';
import type { SongMap } from './songScan';
import { reviewPairs, type PairingDecisions, type PairPick } from './cadPairing';
import type { Show } from './model';
import {
  applyCadRevision,
  defaultCad,
  cadFields,
  CadPatchError,
  originalRows,
  type CadChange,
  type CadChoice,
  type CadOptions,
} from './mvrCad';
import type { MvrStudy } from './mvrScene';

const format = 'open-ambilight/cad-review-1';
const productionFormat = 'open-ambilight/cad-review-2';
// An editor predating cue transfers must reject the file rather than restoring
// a mode swap while silently omitting its routes.
const adaptationFormat = 'open-ambilight/cad-review-3';
// A planned head changes the rig membership. Older readers must not restore
// a transfer without regenerating that head and reserving its footprint.
const spareFormat = 'open-ambilight/cad-review-4';

// Older readers must not silently discard cue-level beam positions.
const aimFormat = 'open-ambilight/cad-review-5';
const paceFormat = 'open-ambilight/cad-review-9';
const lensFormat = 'open-ambilight/cad-review-8';
const motionFormat = 'open-ambilight/cad-review-7';
const widthFormat = 'open-ambilight/cad-review-6';

const wallFormat = 'open-ambilight/cad-review-10';
function productionVersion({ adaptations, wall }: Pick<SavedProduction, 'adaptations' | 'wall'>) {
  if (wall) return wallFormat;
  if (!adaptations) return productionFormat;
  if (adaptations.some(([, plan]) => plan.spare?.zoomRate !== undefined)) return paceFormat;
  if (adaptations.some(([, plan]) => plan.holds?.some(h => h.widths))) return lensFormat;
  if (adaptations.some(([, plan]) => plan.holds?.some(h => h.path))) return motionFormat;
  if (adaptations.some(([, plan]) => plan.holds?.some(h => h.diameter !== undefined))) return widthFormat;
  if (adaptations.some(([, plan]) => plan.holds?.length)) return aimFormat;
  return adaptations.some(([, plan]) => plan.spare) ? spareFormat : adaptationFormat;
}

export const maxCadReviewBytes = 8 * 1024 * 1024;
const encoder = new TextEncoder();

// Object key order can change when native files expand pooled fixture
// declarations. Preserve all IDs, array order and full numerical precision.
function canonical(value: unknown) {
  return JSON.stringify(value, (_, v) => {
    if (typeof v === 'number' && !Number.isFinite(v)) throw Error('Invalid CAD review value.');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, v[k]]),
    );
  });
}

async function digest(value: unknown) {
  if (!globalThis.crypto?.subtle) throw Error('Open Studio over HTTPS or localhost to verify saved reviews.');
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(canonical(value)));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Bind to the resolved drawing including rig order, origin, hierarchy, geometry
// and matching evidence. The archive can be repacked. No private meshes,
// fixture metadata or show data are written to the recovery file.
function drawing(study: MvrStudy, legacy = false) {
  if (legacy && study.rig) {
    // Original review files predate support evidence. Reconstruct the old
    // digest only when recovering edits the old editor could make.
    const rig = { ...study.rig };
    delete rig.cadParents;
    delete rig.rigging;
    delete rig.hangRevision;
    delete rig.deliveredHangs;
    study = { ...study, rig };
  }
  const links = study.rig?.cadLinks;
  if (!links) return digest(study);
  // The MVR reader shares large candidate lists across identical fixtures.
  // Intern by content as well as reference to avoid a quadratic JSON payload.
  const seen = new Map<unknown[], number>();
  const lists = new Map<string, number>();
  function index(values: unknown[]) {
    if (!seen.has(values)) {
      const key = canonical(values);
      if (!lists.has(key)) lists.set(key, lists.size);
      seen.set(values, lists.get(key)!);
    }
    return seen.get(values)!;
  }
  const cadLinks = links.map((l) => ({
    ...l,
    // Inspection metadata can grow with the catalogue. It does not affect decisions.
    stock: undefined,
    compatible: index(l.compatible),
    alternatives: index(l.alternatives),
  }));
  return digest({ ...study, rig: { ...study.rig, cadLinks }, lists: [...lists.keys()] });
}

async function sources(show: Show, study: MvrStudy, base?: MvrStudy, legacy = false) {
  const [local, returned, original] = await Promise.all([
    digest(show),
    drawing(study, legacy),
    base ? drawing(base, legacy) : null,
  ]);
  return { format, local, returned, original };
}

function choices(cad: CadOptions) {
  const p = cad.pairing;
  return {
    xyz: cad.xyz,
    axes: cad.axes,
    name: cad.name,
    patch: cad.patch,
    plotFocus: cad.plotFocus ?? false,
    hang: cad.hang ?? false,
    reaim: cad.reaim ?? false,
    excluded: [...(cad.excluded ?? [])],
    decisions: [...(cad.decisions ?? [])],
    pairing: p
      ? {
          picks: [...p.picks],
          retain: p.retain,
          templates: [...(p.templates ?? [])],
          supports: p.supports?.size ? [...p.supports] : null,
          retire: [...(p.retire ?? [])],
        }
      : null,
  };
}

// Drawing-only drafts also represent work. Ignore a pristine editor and a
// reload of the same choices. Discard consent must always be granted again.
export function replacesDrawing(current: CadOptions, incoming: CadOptions) {
  const before = JSON.stringify(choices(current));
  const initial = {
    ...defaultCad,
    pairing: current.pairing ? { picks: new Map(), retain: false } : undefined,
  };
  return !!current.pairing?.discard?.size ||
    (before !== JSON.stringify(choices(initial)) && before !== JSON.stringify(choices(incoming)));
}

function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid CAD review. Choose a saved review from Studio.');
}

function fields(data: object, names: string[]) {
  check(
    data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      Object.keys(data).length === names.length &&
      names.every((k) => Object.hasOwn(data, k)),
  );
}

const row = (i: number, n: number) => Number.isInteger(i) && i >= 0 && i < n;
function indices(items: number[], n: number) {
  check(Array.isArray(items) && items.length <= n && items.every((i) => row(i, n)));
  const rows = new Set(items);
  check(rows.size === items.length);
  return rows;
}

function pairs<K, V>(items: [K, V][], max: number, valid: (key: K, value: V) => boolean) {
  check(Array.isArray(items) && items.length <= max);
  const result = new Map<K, V>();
  for (const entry of items) {
    check(Array.isArray(entry) && entry.length === 2);
    const [key, value] = entry;
    check(!result.has(key) && valid(key, value));
    result.set(key, value);
  }
  return result;
}

function decode(data: ReturnType<typeof choices>, local: number, incoming: number) {
  const toggles = [...Object.keys(cadFields), 'reaim'];
  fields(data, [...toggles, 'excluded', 'decisions', 'pairing']);
  check(toggles.every((k) => typeof data[k as keyof typeof data] === 'boolean'));
  const { xyz, axes, name, patch, plotFocus, hang, reaim, pairing: p } = data;
  const excluded = indices(data.excluded, local);
  const decisions = pairs<string, CadChoice>(
    data.decisions,
    local * Object.keys(cadFields).length,
    (key, value) => {
      const match = typeof key === 'string' && /^(0|[1-9]\d*)\/(\w+)$/.exec(key);
      return (
        !!match &&
        row(Number(match[1]), local) &&
        Object.hasOwn(cadFields, match[2]) &&
        (value === 'studio' || value === 'returned')
      );
    },
  );
  let pairing: PairingDecisions | undefined;
  if (p !== null) {
    fields(p, ['picks', 'retain', 'templates', 'retire', 'supports']);
    check(typeof p.retain === 'boolean');
    pairing = {
      picks: pairs<number, PairPick>(
        p.picks,
        incoming,
        (i, action) => row(i, incoming) && (action === 'skip' || action === 'add' || row(action, local)),
      ),
      templates: pairs<number, number>(
        p.templates,
        incoming,
        (i, template) => row(i, incoming) && row(template, local),
      ),
      retire: indices(p.retire, local),
      ...(p.supports === null
        ? {}
        : {
            supports: pairs<number, number>(
              p.supports,
              incoming,
              (i, support) => row(i, incoming) && Number.isInteger(support) && support >= 0,
            ),
          }),
      retain: p.retain,
    };
  }
  return { xyz, axes, name, patch, plotFocus, hang, reaim, excluded, decisions, pairing };
}

// Pending pairings and conflicts can be resumed. Recheck even a file with a
// valid checksum. It can propose decisions, never approve a revision or output.
function verify(
  show: Show,
  study: MvrStudy,
  base: MvrStudy | undefined,
  options: ReturnType<typeof decode>,
  production?: ReturnType<typeof productionSettings>,
) {
  const rig = study.rig;
  check(rig && !study.fixtureErrors.length);
  if (base) originalRows(show, base, study);
  const report = options.pairing && reviewPairs(show, study, options.pairing);
  if (!report) check((rig.cadMatch || rig.cadBase) && rig.fixtures.length === show.fixtures.length);
  if (!production && !options.decisions.size && !options.excluded.size) return;
  if (production && report?.blocked) throw Error(report.blocked);
  let proposal = options;
  if (report?.blocked && options.pairing) {
    // A still-unresolved spare must not prevent saving the choices for a
    // different pair. Compare only resolved rows without adding or retiring.
    const picks = new Map<number, PairPick>();
    for (const item of report.exceptions)
      picks.set(item.incoming, typeof item.choice === 'number' ? item.choice : 'skip');
    proposal = { ...options, pairing: { picks, retain: true } };
  }
  let changes: CadChange[];
  let revision: ReturnType<typeof applyCadRevision> | undefined;
  try {
    revision = applyCadRevision(show, study, { ...proposal, base });
    changes = revision.differences;
  } catch (error) {
    // Preserve the operator's progress even while resolving a DMX collision.
    if (production || !(error instanceof CadPatchError)) throw error;
    changes = error.differences;
  }
  const rows = new Set(changes.map((d) => d.row));
  const keys = new Set(changes.filter((d) => d.branch).map((d) => d.row + '/' + d.field));
  for (const i of options.excluded) check(rows.has(i));
  for (const key of options.decisions.keys()) check(keys.has(key));
  if (production && revision) {
    if (revision.unresolved)
      throw Error('Resolve the drawing conflicts before restoring equipment or scoring.');
    if (revision.focusConflict) throw Error(revision.focusConflict);
    return readProductionSettings(production, revision, show);
  }
}

function bounded(text: string) {
  if (text.length > maxCadReviewBytes || encoder.encode(text).length > maxCadReviewBytes)
    throw Error('Choose a CAD review up to 8 MiB.');
  return text;
}

export async function saveCadReview(
  show: Show,
  study: MvrStudy,
  cad: CadOptions,
  proposal?: CadProductionDraft,
  music?: SongMap,
): Promise<string> {
  // Confirm loss of changed local fixtures in person on every resume.
  const settings = choices(cad);
  const production = productionSettings(proposal);
  const options = decode(settings, show.fixtures.length, study.rig?.fixtures.length ?? 0);
  let verified: ReturnType<typeof verify>;
  try {
    verified = verify(show, study, cad.base, options, production);
  } catch (error) {
    if (!production || !(error instanceof Error)) throw error;
    throw Error(error.message + ' Uncheck “Include equipment and score” to save only the drawing choices.');
  }
  const [identity, analysis, profiles] = await Promise.all([
    sources(show, study, cad.base),
    production ? productionAnalysis(show, production, music) : null,
    verified?.profiles ? digest(verified.profiles) : null,
  ]);
  const draft = {
    ...identity,
    settings,
    ...(production && {
      format: productionVersion(production),
      production: { ...production, analysis, profiles },
    }),
  };
  return bounded(JSON.stringify({ ...draft, checksum: await digest(draft) }, null, 2));
}

type CadReview = ReturnType<typeof decode> & { production?: CadProductionDraft };

// v3 reviews made before the transfer inspector hashed the regenerated
// instructions without their derived lineage. Only retry that exact recipe
// for a pre-history show. Identity, approvals, routes and channel values
// still pass the ordinary checks. The proposal carries no compiled show.
function legacyDigestInput(source: Show, profiles: NonNullable<ReturnType<typeof readProductionSettings>['profiles']>) {
  if (!('equipment' in profiles) || !profiles.equipment) return;
  const rows = (s: Show) =>
    [...s.cues, ...(s.executors ?? []).flatMap((p) => p.steps)]
      .flatMap((cue) => Object.values(cue.tracking ?? {}))
      .flatMap((row) => Object.values(row));
  if (rows(source).some((move) => move?.transfers)) return;
  const equipment = structuredClone(profiles.equipment);
  for (const move of rows(equipment)) if (move) delete move.transfers;
  return { ...profiles, equipment };
}

export async function readCadReview(
  text: string,
  show: Show,
  study: MvrStudy,
  base?: MvrStudy,
  music?: SongMap,
): Promise<CadReview> {
  let data: Awaited<ReturnType<typeof sources>> & {
    settings: ReturnType<typeof choices>;
    production?: SavedProduction;
    checksum: string;
  };
  const source = bounded(text);
  try {
    data = JSON.parse(source);
  } catch {
    throw Error('Cannot read this file. Choose a saved CAD review in JSON format.');
  }
  const adapted = data?.format === adaptationFormat || data?.format === spareFormat || data?.format === aimFormat || data?.format === widthFormat || data?.format === motionFormat || data?.format === lensFormat || data?.format === paceFormat;
  const mapped = data?.format === wallFormat;
  const full = mapped || adapted || data?.format === productionFormat;
  fields(data, [
    'format',
    'local',
    'returned',
    'original',
    'settings',
    'checksum',
    ...(full ? ['production'] : []),
  ]);
  check(full || data.format === format);
  const hex = (s: string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
  check(
    hex(data.local) &&
      hex(data.returned) &&
      (data.original === null || hex(data.original)) &&
      hex(data.checksum),
  );
  check(data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings));
  const legacy = !Object.hasOwn(data.settings, 'hang');
  if (full) {
    check(!legacy && data.production);
    fields(data.production, [
      'choices',
      'style',
      'sections',
      'originalLooks',
      'analysis',
      'profiles',
      ...(mapped ? ['wall'] : []),
      ...(adapted || (mapped && Object.hasOwn(data.production, 'adaptations')) ? ['adaptations'] : []),
    ]);
    check(data.production.analysis === null || hex(data.production.analysis));
    check(data.production.profiles === null || hex(data.production.profiles));
  }
  const options = decode(
    legacy ? { ...data.settings, hang: false } : data.settings,
    show.fixtures.length,
    study.rig?.fixtures.length ?? 0,
  );
  if (legacy) for (const key of options.decisions.keys()) check(!key.endsWith('/hang'));
  const { checksum, ...draft } = data;
  const [expected, actual, analysis] = await Promise.all([
    digest(draft),
    sources(show, study, base, legacy),
    data.production ? productionAnalysis(show, data.production, music) : null,
  ]);
  if (expected !== checksum) throw Error('The CAD review has changed or is damaged. Choose the saved copy.');
  if (data.local !== actual.local) throw Error('Reopen the exact Studio show used to save this review.');
  if (data.returned !== actual.returned)
    throw Error('Choose the same returned MVR used to save this review.');
  if (data.original !== actual.original)
    throw Error(
      data.original
        ? 'Compare the same original MVR before resuming.'
        : 'Remove the original MVR to resume this two-way review.',
    );
  if (data.production && analysis !== data.production.analysis)
    throw Error('Restore the same music analysis before resuming this score.');
  const verified = verify(show, study, base, options, data.production);
  if (!verified) return options;
  check(data.production && data.format === productionVersion(data.production));
  const profiles = verified.profiles ? await digest(verified.profiles) : null;
  if (profiles !== data.production.profiles) {
    const legacy =
      data.format === adaptationFormat && verified.profiles && legacyDigestInput(show, verified.profiles);
    if (legacy && (await digest(legacy)) === data.production.profiles)
      return { ...options, production: verified.proposal };
    throw Error(
      data.production.adaptations
        ? 'The factory profiles changed or cue transfers differ. Review the equipment again before continuing.'
        : 'The proposed factory profiles changed. Review the equipment again on this version of Studio.',
    );
  }
  return { ...options, production: verified.proposal };
}
