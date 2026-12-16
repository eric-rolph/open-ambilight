// Private local process. The host selects all paths at launch. No tool takes
// a path or can overwrite a show, send output or persist approval state.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, statSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url);
const studio = name => jiti('../../src/studio/' + name + '.ts');
const { agentLabel, agentOverview, agentCue, agentFixtures } = studio('agentInspect');
const { agentDraft, replayEdit, draftSummary, changePage, musicRows } = studio('agentDraft');
const { agentImpact } = studio('agentImpact');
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
  function remember(name, data, created = Date.now()) {
    if (items.size >= limit) throw Error('Session full. Discard a draft first (12 maximum).');
    if ([...items.values()].some(d => d.name === name)) throw Error('Choose a different draft name.');
    const id = randomUUID();
    const summary = { id, name, ...draftSummary(data) };
    items.set(id, { ...data, name, created, summary });
    return summary;
  }
  if (versions) {
    const incoming = importVersions(read(versions, packetLimit), source);
    if (incoming.length > limit) throw Error('Open up to 12 saved versions at once.');
    for (const { name, draft, created } of incoming) {
      remember(name, replayEdit(base, draft, revision), created);
    }
  }
  return {
    revision, writable: !!folder,
    overview({ id }) {
      return { ...agentOverview(id ? find(id).plan.show : base), revision, view: id ?? 'source',
        canExport: !!folder, drafts: [...items].map(([id, { name }]) => ({ id, name })) };
    },
    cue({ id, cue, layer }) { return agentCue(id ? find(id).plan.show : base, cue, layer); },
    fixtures({ id, start, count }) { return agentFixtures(id ? find(id).plan.show : base, start, count); },
    catalog(args) {
      const plan = args.id && find(args.id).plan;
      return catalog(plan?.show ?? base, plan, args);
    },
    propose({ revision: expected, name, parent, ...edit }) {
      if (expected !== revision) throw Error('Different show revision. Inspect the source again.');
      requireCurrent();
      return remember(name, agentDraft(base, edit, revision, parent ? find(parent) : undefined));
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
