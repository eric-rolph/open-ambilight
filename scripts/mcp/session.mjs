// Private local process. The host selects all paths at launch. No tool takes
// a path or can overwrite a show, send output or persist approval state.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, statSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url);
const studio = name => jiti('../../src/studio/' + name + '.ts');
const { agentLabel, agentOverview, agentCue, agentFixtures } = studio('agentInspect');
const { agentDraft, replayEdit, draftSummary, changePage, musicRows } = studio('agentDraft');
const { agentImpact } = studio('agentImpact');
const { compareWheels, compareWheelRange, wheelMenu } = studio('wheelEvidence');
const { wheelSteps, verifyWheelSteps } = studio('wheelDirection');
const { arcEnd } = studio('arcPlan');
const { cueDuration } = studio('transition');
const { arcPalettes, neutralArc } = studio('arcLook');
const { confirmBalance } = studio('balanceTargets');
const { transferSource, exportVersions, importVersions, packetLimit } = studio('assistantVersions');
const { serializeTourShow } = studio('tourShow');
const { validateShow } = studio('model');
const { preflight } = studio('preflight');
const { buildPatch } = studio('patch');
const { templateSources } = studio('programFields');
const { nightfallShowcase } = studio('nightfallShowcase');

const limit = 12;
const digest = text => createHash('sha256').update(text).digest('hex');
function read(path, max) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > max) throw Error('Use a regular Studio file within the size limit.');
  const data = readFileSync(path);
  if (data.length > max) throw Error('Studio file size exceeded.');
  return data.toString('utf8').replace(/^\uFEFF/, '');
}

function page(list, start, count, describe) {
  if (start > list.length && start !== 1) throw Error('No item at that number.');
  const rows = list.slice(start - 1, start - 1 + count).map((row, i) => describe(row, start + i));
  return { start, total: list.length, nextStart: start + rows.length <= list.length ? start + rows.length : null, rows };
}
function catalog(show, plan, { section, start, count }) {
  const list = (rows, describe) => page(rows ?? [], start, count, describe);
  switch (section) {
    case 'music': return list(musicRows(show), row => row);
    case 'set': return list(show.set, (item, piece) => {
      const { name, kind, x, y, z, width, height, depth, yaw, pitch, roll, color, fixtureId, hung } = item;
      return { piece, name: agentLabel(name), kind, x, y, z, width, height, depth, yaw, pitch, roll, color,
        hung: hung?.length, anchorFixture: fixtureId && show.fixtures.findIndex(f => f.id === fixtureId) + 1 };
    });
    case 'effects': return list(show.effects, (item, clip) => {
      const { name, kind, start, duration, color, pattern, intensity, volume, enabled, count, phrasing } = item;
      return { clip, name: agentLabel(name), kind, start, duration, color, pattern, intensity, volume, enabled, count, phrasing, simulated: true };
    });
    case 'palettes': return list(show.library, ({ name, kind, values }, palette) =>
      ({ palette, name: agentLabel(name), kind, fields: Object.keys(values) }));
    case 'executors': return list(show.executors, item => {
      const { name, slot, mode, level, blend, motion, priorityClass, sequenceSource } = item;
      const linked = sequenceSource && show.executors.find(x => x.id === sequenceSource);
      return { name: agentLabel(name), slot, mode, level, blend, motion, priorityClass, sourceSlot: linked?.slot,
        steps: (linked || item).steps.length };
    });
    case 'checks': return list(plan?.checks ?? preflight(show, buildPatch(show.fixtures)), item => {
      const { title, severity, detail, cueIndex, fixtureIndex } = item;
      return { title: agentLabel(title, 180), severity, detail: agentLabel(detail, 600), cue: cueIndex == null ? undefined : cueIndex + 1,
        fixture: fixtureIndex == null ? undefined : fixtureIndex + 1 };
    });
    default: throw Error('Unknown production section.');
  }
}

export const diagnostic = message => agentLabel(message, 900);
export const palettes = Object.keys(arcPalettes);

// The same catalog ID can correspond to multiple revisions. Only share menus
// whose compiled mappings match. Re-match by raw ID before redacting labels.
function optics(before, after, fixture, fixtureSide, time) {
  const target = (fixtureSide === 'after' ? after : before).fixtures[fixture - 1];
  if (!Number.isInteger(fixture) || !target)
    throw Error('Choose a fixture on the ' + fixtureSide + ' side. Use fixtureSide after for new fixtures.');
  const pair = compareWheels(before, after, target.id, time);
  const menus = [];
  function snapshot(show, source) {
    if (!source) return null;
    const cue = show.cues[source.cue - 1];
    const result = {
      fixture: source.fixture, id: agentLabel(source.id, 128), name: agentLabel(source.name),
      catalog: source.catalog, enabled: source.enabled, lit: source.lit, cue: source.cue,
      start: cue.time, end: show.cues[source.cue]?.time ?? show.duration, transitionSeconds: cueDuration(cue),
      preview: source.preview, visibleMask: source.visibleMask, previewOrigin: source.previewOrigin,
      previewRecipe: source.previewRecipe, matchedPreview: source.matchedPreview, projectedMasks: source.projectedMasks,
    };
    if (!source.wheels.length) return { ...result, wheels: [], note: 'No verified wheel mapping in this fixture mode.' };
    const chart = source.wheels.map(({ key, name, selector, role, drive, stepped, slots }) =>
      ({ key, name, selector, role, drive, stepped, slots }));
    const existing = menus.find(m => m.catalog === source.catalog && isDeepStrictEqual(m.wheels, chart));
    const menu = existing?.number ?? menus.push({ number: menus.length + 1, catalog: source.catalog, wheels: chart });
    const wheels = source.wheels.map(w => {
      const { key, origin, recipe, patched, requested, resolved, readback, bytes, status, reason } = w;
      // Never place a name, raw selector byte or user-supplied ID in a command.
      const position = w.slots.find(s => !s.macro && s.slot !== '0' && s.value !== requested?.split('@')[0]);
      const example = source.enabled && position && !cue.arc?.locked && !recipe && !origin?.protectedOnRegeneration && status !== 'unknown'
        ? 'cue ' + source.cue + ' fixture ' + source.fixture + ' ' + key.toLowerCase() + ' ' +
          position.slot + (w.drive ? '@forward35' : '') + ' only' : undefined;
      return { key, origin, recipe, patched, requested, resolved, readback, bytes, status, reason, example };
    });
    return { ...result, menu, wheels };
  }
  return {
    scope: pair.scope, time: pair.time, audio: pair.audio,
    before: snapshot(before, pair.before), after: snapshot(after, pair.after), changes: pair.changes, menus,
    syntax: 'Join menu to menus.number and key to wheels.key. Use propose_edit with a listed slot. Slot 0 opens. ' +
      'Drive counts motion bytes. Only numbered nonzero slots with a drive accept @index0–100, @forward1–100 or @reverse1–100. ' +
      'Stepped drives also accept @stepforward1–100 or @stepreverse1–100. Use macros only on explicit request. ' +
      'Generic gobo patterns are preview only. Examples show syntax. Preserve protected moves and check subsequent cues.',
  };
}

export async function openSession({ show, out, versions }) {
  const readShow = () => read(show, 16 * 1024 * 1024);
  const text = show ? readShow() : undefined;
  const original = text && digest(text);
  const base = show ? validateShow(JSON.parse(text)) : nightfallShowcase();
  if (!show) templateSources(base);
  const source = await transferSource(base);
  const revision = source.source;
  const folder = out && realpathSync(out);
  if (folder && !statSync(folder).isDirectory()) throw Error('--out must be an existing folder.');
  const items = new Map();

  function requireCurrent() {
    if (!show) return;
    try { if (digest(readShow()) === original) return; } catch { /* no path disclosure */ }
    throw Error('Source file changed or unavailable. Restart with the current show.');
  }
  function find(id) {
    if (!items.has(id)) throw Error('Unknown or discarded draft. Inspect the show to list available drafts.');
    return items.get(id);
  }
  function available(name) {
    if (items.size >= limit) throw Error('Session full. Discard a draft first (12 maximum).');
    if ([...items.values()].some(d => d.name === name)) throw Error('Choose a different draft name.');
  }
  function remember(name, data, created = Date.now()) {
    available(name);
    const id = randomUUID();
    const summary = { id, name, ...draftSummary(data) };
    items.set(id, { ...data, name, created, summary });
    return summary;
  }
  function checkRevision(expected) {
    if (expected !== revision) throw Error('Different show revision. Inspect the source again.');
    requireCurrent();
  }
  function propose({ revision: expected, name, parent, ...edit }, verify) {
    checkRevision(expected);
    const data = agentDraft(base, edit, revision, parent ? find(parent) : undefined);
    verify?.(data.plan.show);
    requireCurrent();
    return remember(name, data);
  }
  if (versions) {
    const incoming = importVersions(read(versions, packetLimit), source);
    if (incoming.length > limit) throw Error('Open up to 12 saved versions at once.');
    for (const { name, draft, created } of incoming) {
      remember(name, replayEdit(base, draft, revision), created);
    }
  }
  return {
    revision, writable: !!folder, requireCurrent,
    overview({ id }) {
      return { ...agentOverview(id ? find(id).plan.show : base), revision, view: id ?? 'source',
        canExport: !!folder, drafts: [...items].map(([id, { name }]) => ({ id, name })) };
    },
    cue({ id, cue, layer }) { return agentCue(id ? find(id).plan.show : base, cue, layer); },
    fixtures({ id, start, count }) { return agentFixtures(id ? find(id).plan.show : base, start, count); },
    optics({ id, against, time, fixture, fixtureSide = 'before' }) {
      const left = against ? find(against).plan.show : base;
      const right = id ? find(id).plan.show : base;
      return { revision, left: against ?? 'source', right: id ?? 'source',
        ...optics(left, right, fixture, fixtureSide, time) };
    },
    catalog(args) {
      const plan = args.id && find(args.id).plan;
      return catalog(plan?.show ?? base, plan, args);
    },
    propose: args => propose(args),
    proposeOptics({ revision: expected, name, parent, cue, fixture, through = fixture, scope, wheels }) {
      checkRevision(expected);
      available(name);
      const current = parent ? find(parent).plan.show : base;
      const start = current.fixtures[fixture - 1], entry = current.cues[cue - 1];
      if (!start || !entry) throw Error('Choose an existing cue and fixture.');
      if (new Set(wheels.map(w => w.key)).size !== wheels.length) throw Error('Choose each wheel once.');
      if (wheels.some(w => w.direction === 'rest' && w.amount)) throw Error('Use zero percent at rest.');
      const selection = { cue, fixture, last: through, scope };
      const edits = Object.fromEntries(wheels.map(({ key, ...edit }) => [key, edit]));
      const batch = wheelSteps(current, selection, wheelMenu(start), edits, true);
      const ids = current.fixtures.slice(fixture - 1, through).map(f => f.id);
      // Complete readback before allocating a draft. A rejected request cannot
      // consume a version slot or leave partially applied wheel positions.
      const samples = [];
      const draft = propose({ revision: expected, name, parent, lines: batch.lines }, after => {
        verifyWheelSteps(current, after, selection, batch);
        for (const i of [cue - 1, cue]) {
          if (!current.cues[i]) continue;
          const time = (current.cues[i].time + arcEnd(current, i)) / 2;
          const rows = compareWheelRange(current, after, ids, time);
          const changes = rows.flatMap(r => r.changes.filter(c => Object.hasOwn(edits, c.key)));
          const review = rows.filter(r => r.after.wheels.some(w =>
            Object.hasOwn(edits, w.key) && (w.recipe || !['matched', 'held'].includes(w.status))));
          samples.push({
            cue: i + 1, time, audio: rows[0].audio,
            changedBytes: changes.reduce((total, c) => total + c.changedBytes, 0),
            changedFixtures: rows.filter(r => r.changes.some(c => c.changedBytes && Object.hasOwn(edits, c.key))).length,
            darkFixtures: rows.filter(r => !r.after.lit).length,
            reviewCount: review.length, reviewFirst: review.slice(0, 8).map(r => r.after.fixture),
          });
        }
      });
      const ends = batch.expected.map(row => row.end);
      return { draft, selection, firstEndCue: Math.min(...ends), lastEndCue: Math.max(...ends), samples,
        note: 'Last affected cues are inclusive. Samples compare these wheels with the parent or source at cue midpoints. Use inspect_optics at other instants. Dark fixtures may still move. No physical readback.' };
    },
    startLook({ revision: expected, name, parent, goals, cameras, wall }) {
      checkRevision(expected);
      available(name);
      if (new Set(goals.map(g => g.cue)).size !== goals.length) throw Error('Give one goal per cue.');
      if (new Set(cameras).size !== cameras.length) throw Error('Choose each camera once.');
      if (goals.length * cameras.length > 4) throw Error('Choose at most four cue-camera combinations.');
      const current = parent ? find(parent).plan.show : base;
      if (goals.some(g => !current.cues[g.cue - 1])) throw Error('Choose cues inside the selected show.');
      const ordered = [...goals].sort((a, b) => a.cue - b.cue);
      const request = { show: serializeTourShow(current), goals: ordered, cameras, wall };
      function finish({ audio, solutions, scope }) {
        // A renderer can take several seconds. The host can replace its
        // source or the client can discard the parent while we wait.
        requireCurrent();
        if (parent) find(parent);
        const lines = [], warnings = [];
        if (!Array.isArray(solutions) || solutions.length !== ordered.length) throw Error('Incomplete visual rehearsal.');
        for (const [i, result] of solutions.entries()) {
          const { cue, palette, delta } = ordered[i];
          const before = current.cues[cue - 1].arc ?? neutralArc();
          if (result.cue !== cue || result.target !== delta) throw Error('Visual goal mismatch.');
          if (result.status !== 'met' && result.status !== 'unchanged')
            warnings.push('Cue ' + cue + ' · ' + result.reason);
          if (!result.line) continue;
          // Accept only a level and the explicitly requested palette.
          // Rebuild the line locally and pass the complete edit through
          // the same patch, ownership and protection checks as propose_edit.
          const color = palette && palette !== before.palette ? ' ' + palette : '';
          const line = 'cue ' + cue + ' arc' + color + ' level ' + result.level;
          if (!['met', 'partial'].includes(result.status) || before.locked || result.line !== line ||
              !Number.isInteger(result.level) || result.level < 1 || result.level > 100 ||
              result.palette !== (palette ?? before.palette))
            throw Error('Unexpected visual edit. No draft was created.');
          lines.push(line);
        }
        const report = { revision, parent: parent ?? 'source', cameras, wall, audio, solutions, warnings, scope,
          units: 'Mean display luma in percent. Deltas and errors are percentage points. Level is the Song arc setting in percent.' };
        if (lines.length) report.draft = propose({ revision, name, parent, lines }, next => {
          confirmBalance(current, next, solutions);
        });
        return report;
      }
      return { request, finish };
    },
    changes({ id, start, count }) {
      const { summary, plan } = find(id);
      return { draft: summary, ...changePage(plan, start, count) };
    },
    compare({ id, against, times, fixture }) {
      if (id === against) throw Error('Compare two different drafts or omit against to compare to source.');
      return agentImpact(against ? find(against).plan.show : base, find(id).plan.show, times, fixture);
    },
    renderInput({ id, against, times, camera, wall }) {
      requireCurrent();
      const left = against ? find(against).plan.show : base;
      const right = id ? find(id).plan.show : base;
      if (times.some(t => !Number.isFinite(t) || t < 0 || t >= Math.min(left.duration, right.duration)))
        throw Error('Choose a time inside both scores.');
      const serialized = serializeTourShow(left);
      return { left: serialized, right: right === left ? serialized : serializeTourShow(right), times, camera, wall };
    },
    discard({ id }) {
      const { name } = find(id);
      items.delete(id);
      return { discarded: name };
    },
    exportReview({ ids }) {
      if (!folder) throw Error('Start with --out and an existing review folder.');
      if (new Set(ids).size !== ids.length) throw Error('Select each version once.');
      const batch = ids.map(id => {
        const { name, draft, plan, created } = find(id);
        return { name, draft, created, cue: plan.position.cue, time: 0, colors: [], project: 'mcp', base: revision };
      });
      const packet = exportVersions(source, batch);
      requireCurrent();
      const file = 'review-' + randomUUID() + '.versions.json';
      try { writeFileSync(join(folder, file), packet, { flag: 'wx', mode: 0o600 }); }
      catch { throw Error('Cannot save to review folder. Check free space and write permission.'); }
      return { file, names: batch.map(v => v.name), revision,
        next: 'Open the same show in Studio. Choose Assistant → Open and select this file. Preview before applying.' };
    },
  };
}
