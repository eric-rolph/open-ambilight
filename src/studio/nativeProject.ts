import { zipSync, unzipSync, strToU8 } from 'fflate';
import { traceEdits, type Lineage } from './nativeLineage';
import { inspectExchange, extension, type Review } from './fileExchange';
import { checkReturn, nativeInventory, type ReturnTypeKey } from './nativeReturn';
import { wireInventory, wireControls, writeWireConstant, writeWireLayout } from './wireProject';
import { maxInventory, maxControls, writeMaxConstant, writeMaxLayout } from './maxProject';
import { readResolume } from './resolume';
import { reviseMvr } from './mvrRevision';
import { exportPortablePlot } from './portablePlot';
import { exportTable } from './touchTable';
import { decodeTouchDat } from './touchDat';
import { touchBridge } from './touchNative';
import { combinedEos } from './eosCombined';
import { packPair } from './maPairReview';
import type { Show } from './model';
import { platforms, type ProjectKind as Kind } from './nativeFormats';

export { platforms, nativeTypes } from './nativeFormats';
export const isProject = (f: File) => Object.hasOwn(platforms, extension(f.name));
export const isBundle = (f: File) => /\.native\.zip$/i.test(f.name);
const MiB = 1024 * 1024;
const limits: Record<ReturnTypeKey, number> = {
  maxpat: 16,
  wire: 16,
  avc: 32,
  xml: 16,
  zip: 34,
  csv: 16,
  esf3d: 64,
  tsv: 4,
  table: 5,
  rpp: 16,
  als: 8,
  qxw: 16,
  xsq: 16,
  mvr: 128,
};
const key = (f: File) => extension(f.name) as ReturnTypeKey;
function bound(file: File, mb: number) {
  if (!file.size || file.size > mb * MiB) throw Error('Use a non-empty file up to ' + mb + ' MiB.');
}
async function digest(data: Uint8Array) {
  if (!globalThis.crypto?.subtle)
    throw Error('Open Studio over HTTPS or localhost for file integrity checks.');
  const bytes =
    data.buffer instanceof ArrayBuffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
      ? data.buffer
      : data.slice().buffer;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
}
async function stamp(file: File, data: Uint8Array) {
  return { name: file.name, size: file.size, sha256: await digest(data) };
}
export async function inspectProject(file: File) {
  if (!isProject(file)) throw Error('Choose a native project.');
  const kind = extension(file.name) as Kind;
  bound(file, Object.hasOwn(limits, kind) ? limits[kind as ReturnTypeKey] : 256);
  const data = new Uint8Array(await file.arrayBuffer());
  const text = new TextDecoder().decode(data.subarray(0, 32));
  let identification = 'Extension only · contents opaque';
  if (kind === 'als' || kind === 'qxw' || kind === 'xsq') {
    const records = nativeInventory(kind, data);
    identification = records.rows.length + ' records · ' + records.scope;
  }
  if (kind === 'maxpat') identification = maxInventory(data).rows.length + ' boxes · Max patch';
  if (kind === 'wire') {
    identification = wireInventory(data).rows.length + ' nodes · Wire patch';
  }
  if (kind === 'avc') {
    identification = readResolume(data).software + ' · supported deck layout';
  }
  if (kind === 'show') {
    if (data.length < 16 || !text.startsWith('GMA3\0')) throw Error('Expected a grandMA3 backup header.');
    identification = 'GMA3 header · contents opaque';
  }
  if (kind === 'vwx' && /^VW\d+\./.test(new TextDecoder().decode(data.subarray(14, 24))))
    identification = 'VW header · contents opaque';
  if (kind === 'esf3d' && !text.startsWith('PK')) throw Error('Expected an Eos archive.');
  if (kind === 'rpp' && !text.trimStart().startsWith('<REAPER_PROJECT'))
    throw Error('Expected a REAPER project.');
  if (kind === 'rpp' || kind === 'esf3d') identification = 'Project header · review supported fields below';
  return { kind, platform: platforms[kind], identification, file, source: await stamp(file, data) };
}
type Project = Awaited<ReturnType<typeof inspectProject>>;
export function splitProjects(files: File[]) {
  const originals = files.filter(isProject);
  if (originals.length !== 1 || files.length > 2)
    throw Error('Select one native project and optionally its corresponding export.');
  const project = originals[0],
    companion = files.find((f) => f !== project);
  const service = platforms[extension(project.name) as Kind];
  if (companion && !service.accepts.includes(key(companion)))
    throw Error(service.title + ' accepts ' + service.accepts.join(' or ').toUpperCase() + '.');
  return { project, companion };
}
export async function objectFile(files: File[]) {
  if (files.length === 1) return files[0];
  if (files.length === 2 && files.every((f) => extension(f.name) === 'xml')) return packPair(files);
  throw Error('Choose one export or a sequence and timecode XML pair.');
}
export async function projectFiles(files: File[]) {
  if (files.length === 3 && files.some((f) => extension(f.name) === 'show')) {
    const project = files.find((f) => extension(f.name) === 'show')!;
    return splitProjects([project, await objectFile(files.filter((f) => f !== project))]);
  }
  return splitProjects(files);
}
function checkType(f: File) {
  const k = key(f);
  if (!Object.hasOwn(limits, k)) throw Error('Select an exchange file with a supported type.');
  bound(f, limits[k]);
  return k;
}
const tableType = (kind: string) => kind === 'tsv' || kind === 'table';
export function sameExchange(a: File, b: File) {
  return key(a) === key(b) || (tableType(key(a)) && tableType(key(b)));
}

export async function compareFiles(show: Show, sent: File, returned: File, project?: Project) {
  const kind = checkType(sent);
  const other = checkType(returned);
  const crossTable = kind !== other;
  if (!sameExchange(sent, returned)) throw Error('Both files must use the same format.');
  if (project && !project.platform.accepts.includes(kind))
    throw Error('The files do not belong to this project type.');
  const a = new Uint8Array(await sent.arrayBuffer()),
    b = new Uint8Array(await returned.arrayBuffer());
  // Compare the cells across representations but fingerprint the actual files.
  const result = crossTable
    ? checkReturn(
        show,
        'tsv',
        kind === 'table' ? decodeTouchDat(a) : a,
        other === 'table' ? decodeTouchDat(b) : b,
      )
    : checkReturn(show, kind, a, b);
  const expectedFile = await stamp(sent, a),
    returnedFile = await stamp(returned, b);
  return {
    format: 'open-ambilight.native-return/1',
    studio: show.name,
    source: project?.source,
    expectedFile,
    returnedFile,
    identical: expectedFile.sha256 === returnedFile.sha256,
    ...result,
    differences: result.issues.length,
    scopeLimit:
      'File comparison only. Native reload, playback and physical output require independent evidence.',
  };
}

// A returned project may be opaque. Associate it with its export by explicit
// operator selection only. Fingerprinting cannot establish their provenance.
export type ReturnSet = {
  returned: File;
  baseline?: File;
  backup?: Project;
  report: Awaited<ReturnType<typeof compareFiles>> & {
    baselineFile?: Project['source'];
    lineage?: Lineage;
    traceWarning?: string;
    savedProject?: Project['source'];
    sameProjectBytes?: boolean;
  };
};
export async function reviewReturn(show: Show, sent: File, files: File[], p?: Project, companion?: File): Promise<ReturnSet> {
  const backupFile = p && key(sent) !== p.kind ? files.find((f) => extension(f.name) === p.kind) : undefined;
  const backup = backupFile ? await inspectProject(backupFile) : undefined;
  const returned = await objectFile(files.filter((f) => f !== backupFile));
  const report: ReturnSet['report'] = await compareFiles(show, sent, returned, p);
  const baseline = p && p.kind === key(sent) ? p.file : companion;
  if (baseline && p && sameExchange(baseline, sent)) {
    checkType(baseline);
    const bytes = new Uint8Array(await baseline.arrayBuffer());
    report.baselineFile = await stamp(baseline, bytes);
    try {
      const cells = (f: File, data: Uint8Array) => key(f) === 'table' ? decodeTouchDat(data) : data;
      report.lineage = traceEdits(tableType(key(sent)) ? 'tsv' : key(sent), cells(baseline, bytes),
        cells(sent, new Uint8Array(await sent.arrayBuffer())),
        cells(returned, new Uint8Array(await returned.arrayBuffer())));
    } catch (e) {
      report.traceWarning = e instanceof Error ? e.message : 'Check the original export.';
    }
  }
  return {
    returned,
    baseline: baseline && p && key(sent) !== p.kind && sameExchange(baseline, sent) ? baseline : undefined,
    backup,
    report: backup
      ? {
          ...report,
          savedProject: backup.source,
          sameProjectBytes: backup.source.sha256 === p!.source.sha256,
        }
      : report,
  };
}

export type ProjectAction = {
  label: string;
  controls?: { id: string; key: string; type: 'integer' | 'float'; value: number }[];
  prepare: (control?: number, value?: number) => { data: Uint8Array; summary: string; notes: string[] };
};
export type Handoff = { original: File; actions: ProjectAction[]; info: string; warnings: string[] };
export async function handoff(show: Show, p: Project, companion?: File): Promise<Handoff> {
  const own = p.platform.accepts.includes(p.kind);
  const file = companion ?? (own ? p.file : undefined);
  if (!file || !p.platform.accepts.includes(key(file)) || (isProject(file) && file !== p.file))
    throw Error('Choose an export from the same project.');
  const kind = checkType(file);
  if (kind === 'wire' || kind === 'maxpat') {
    const max = kind === 'maxpat';
    const layout = max ? writeMaxLayout : writeWireLayout;
    const write = max ? writeMaxConstant : writeWireConstant;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const controls = max ? maxControls(bytes) : wireControls(bytes);
    const inventory = max ? maxInventory(bytes) : wireInventory(bytes);
    const { rows, notes } = inventory;
    if ('canEdit' in inventory && !inventory.canEdit)
      return { original: file, actions: [], info: notes[0], warnings: notes };
    const actions: ProjectAction[] = [
      {
        label: max
          ? 'Move top-level boxes and cord bends to a 64 px margin'
          : 'Move graph origin to a 64 px margin',
        prepare: () => ({ data: layout(bytes), summary: 'Updated node layout', notes }),
      },
    ];
    if (controls.length)
      for (const move of [false, true])
        actions.push({
          label: max
            ? 'Edit a saved scalar' + (move ? ' and move the patch to 64 px' : '')
            : move
              ? 'Edit a numeric input and move the graph to 64 px'
              : 'Edit a numeric input',
          controls,
          prepare: (i, value) => {
            if (i === undefined || !controls[i] || value === undefined || !Number.isFinite(value))
              throw Error('Choose an input and enter a number.');
            const c = controls[i];
            const edited = write(bytes, c.id, c.key, value);
            return {
              data: move ? layout(edited) : edited,
              summary:
                'Node ' +
                c.id +
                ' · ' +
                c.key +
                ' · ' +
                c.value +
                ' → ' +
                value +
                (move ? ' · Updated layout' : ''),
              notes,
            };
          },
        });
    return {
      original: file,
      actions,
      warnings: notes,
      info: max ? notes[0] : rows.length + ' nodes · ' + controls.length + ' editable inputs',
    };
  }
  if (kind === 'mvr') {
    const data = new Uint8Array(await file.arrayBuffer());
    const { compareMvr } = await import('./mvrCompare');
    const report = compareMvr(show, data);
    return {
      original: file,
      info:
        report.returnedMounts +
        ' mounts · ' +
        report.totals.uuid +
        ' UUID matches · ' +
        report.totals.changed +
        ' differences',
      warnings: [
        ...report.warnings,
        'Use CAD review before returning a revision. A fresh plot is available separately.',
      ],
      actions: [
        {
          label: 'Update linked mounts in MVR',
          prepare: () => {
            const result = reviseMvr(data, show.fixtures, show.venue);
            return {
              data: result.bytes ?? data,
              summary: result.changes.length + ' mounts revised · ' + result.count + ' total',
              notes: [],
            };
          },
        },
      ],
    };
  }
  const review = await inspectExchange(show, file);
  if (
    typeof review === 'string' ||
    (kind === 'zip' && !review.paired) ||
    (kind === 'xml' && !review.title.startsWith('grandMA3')) ||
    (kind === 'csv' && !review.title.startsWith('ETC Eos'))
  )
    throw Error('Use a supported ' + p.platform.title + ' export.');
  const actions: ProjectAction[] = [];
  if (kind === 'avc' && review.video) {
    const video = review.video;
    const warnings = [
      'Only labels are written. Clip routing, effects, media references and automation stay in the composition. A name change can affect external controls.',
    ];
    const all = new Map<string, string>();
    for (const [i, deck] of video.decks.entries()) {
      const labels = new Map<string, string>();
      for (const column of deck.columns) {
        const cue = show.cues[column.number - 1];
        if (cue && column.fields.length) labels.set(deck.id + '/' + column.id, cue.name);
        const next = show.cues[all.size];
        if (next && column.fields.length && column.clips.length)
          all.set(deck.id + '/' + column.id, next.name);
      }
      if (labels.size)
        actions.push({
          label: i + 1 + ' · ' + deck.name + ' · Name ' + labels.size + ' columns by cue number',
          prepare: () => ({
            data: video.save(labels),
            summary: deck.name + ' · ' + labels.size + ' linked labels',
            notes: warnings,
          }),
        });
    }
    if (all.size && video.decks.length > 1)
      actions.unshift({
        label: 'Across decks · Name ' + all.size + ' columns with clip records in cue order',
        prepare: () => ({
          data: video.save(all),
          summary: all.size + ' labels across decks',
          notes: warnings,
        }),
      });
    return {
      original: file,
      actions,
      warnings,
      info:
        video.decks.length + ' decks · ' + video.decks.reduce((n, d) => n + d.columns.length, 0) + ' columns',
    };
  }
  const add = (r: Review) => {
    if (!r.copy) return;
    // xLights adds a new timing track regardless of the current selection.
    const tracks = kind === 'xsq' ? [undefined] : r.tracks?.map(t => t.name) ?? [undefined];
    for (const track of tracks) {
      actions.push({
        label: [r.copyLabel ?? r.title, track].filter(Boolean).join(' · '),
        prepare: () => {
          const data = r.copy!(track);
          const report = checkReturn(show, kind, data, data);
          return { data, summary: report.expected + ' records · ' + report.scope, notes: r.warnings };
        },
      });
    }
  };
  if (review.domains) for (const d of review.domains) add(d.review());
  else add(review);
  if (
    kind === 'csv' &&
    review.domains?.some((d) => d.name === 'Patch') &&
    review.domains.some((d) => d.name === 'Cue lists')
  )
    actions.push(...combinedEos(show, new Uint8Array(await file.arrayBuffer())));
  return { original: file, actions, info: review.info, warnings: review.warnings };
}
export function fresh(show: Show, p: Project) {
  if (p.kind === 'toe') return new File([exportTable(show).slice()], 'Studio-cues.tsv');
  if (p.platform.accepts.includes('mvr'))
    return new File([exportPortablePlot(show.fixtures, show.venue, show.set)], 'Studio-plot.mvr');
  throw Error('Use an original export for this application.');
}
export function revised(file: File, data: Uint8Array) {
  return new File([data.slice()], file.name.replace(/\.[^.]+$/, '') + ' - Studio.' + key(file));
}

const manifest = 'handoff.json';
const readme = 'Read me.txt';
const bridge = 'oa_bridge.py';
const maximum = 128 * MiB;
const instructions = (p: Project) =>
  strToU8(
    'Original project and Studio revision. Keep a backup. Review in an offline copy before using.\n' +
      p.platform.how,
  );
export async function packageProject(p: Project, sent: File, proof?: ReturnSet, companion?: File) {
  const k = checkType(sent);
  if (!p.platform.accepts.includes(k)) throw Error('Incompatible handoff format.');
  const baseline = k !== p.kind ? proof?.baseline ?? companion : undefined;
  if (baseline) {
    checkType(baseline);
    if (!sameExchange(baseline, sent)) throw Error('Check the original export type.');
  }
  if (p.file.size + sent.size + (baseline?.size ?? 0) + (proof?.returned.size ?? 0) + (proof?.backup?.file.size ?? 0) > maximum)
    throw Error('Over 128 MiB together. Keep the original and download the revision separately.');
  const original = new Uint8Array(await p.file.arrayBuffer()),
    data = new Uint8Array(await sent.arrayBuffer());
  if ((await digest(original)) !== p.source.sha256) throw Error('The native file changed. Start again.');
  const files: Record<string, Uint8Array> = { ['original.' + p.kind]: original, ['studio.' + k]: data };
  const baseData = baseline ? new Uint8Array(await baseline.arrayBuffer()) : undefined;
  if (baseline && baseData) files['baseline.' + key(baseline)] = baseData;
  const meta = {
    baseline: baseline && baseData ? await stamp(baseline, baseData) : undefined,
    format: baseline ? (proof ? 'open-ambilight.native/4' : 'open-ambilight.native/3') : proof ? 'open-ambilight.native/2' : 'open-ambilight.native/1',
    source: p.source,
    sent: await stamp(sent, data),
    returned: proof?.report.returnedFile,
    backup: proof?.backup?.source,
  };
  if (proof) {
    const { returned, backup, report } = proof;
    const saved = new Uint8Array(await returned.arrayBuffer());
    if (
      (meta.baseline && report.baselineFile?.sha256 !== meta.baseline.sha256) ||
      report.source?.sha256 !== p.source.sha256 ||
      report.expectedFile.sha256 !== meta.sent.sha256 ||
      report.returnedFile.sha256 !== (await digest(saved)) ||
      report.returnedFile.name !== returned.name ||
      report.savedProject?.sha256 !== backup?.source.sha256
    )
      throw Error('Files changed since comparison. Compare the return again.');
    files['returned.' + checkType(returned)] = saved;
    if (backup) {
      const bytes = new Uint8Array(await backup.file.arrayBuffer());
      if (backup.kind !== p.kind || p.kind === k || (await digest(bytes)) !== backup.source.sha256)
        throw Error('Check the saved project and compare the return again.');
      files['backup.' + p.kind] = bytes;
    }
  }
  files[manifest] = strToU8(JSON.stringify(meta, null, 2));
  files[readme] = instructions(p);
  if (k === 'tsv') files[bridge] = strToU8(touchBridge(data));
  if (k === 'table') files[bridge] = strToU8(touchBridge(decodeTouchDat(data)));
  return zipSync(files, { level: 0 });
}

// Restore only known files. The result is recomputed from the returned data, never trusted from a manifest.
export function unpackProject(bytes: Uint8Array) {
  if (bytes.length > 140 * MiB) throw Error('Choose a Studio native ZIP up to 140 MiB.');
  const names = new Set<string>();
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (e) => {
      if (
        names.has(e.name) ||
        (![manifest, readme, bridge].includes(e.name) &&
          !/^(original|studio|returned|backup|baseline)\.[a-z0-9]{2,6}$/.test(e.name)) ||
        names.size >= 8 ||
        e.compression !== 0 ||
        e.size !== e.originalSize ||
        (total += e.size) > 140 * MiB ||
        (e.name === manifest && e.size > 16384)
      )
        throw Error('Unexpected native ZIP entry.');
      names.add(e.name);
      return true;
    },
  });
  if (!files[manifest]) throw Error('Missing handoff manifest.');
  const meta = JSON.parse(new TextDecoder().decode(files[manifest]));
  const archive = meta?.format === 'open-ambilight.native/2' || meta?.format === 'open-ambilight.native/4';
  const hasBaseline = meta?.format === 'open-ambilight.native/3' || meta?.format === 'open-ambilight.native/4';
  if (hasBaseline !== !!meta?.baseline) throw Error('Missing or unexpected original export.');
  if (!archive && !hasBaseline && meta?.format !== 'open-ambilight.native/1') throw Error('Unknown handoff version.');
  if ((!archive && (meta.returned || meta.backup)) || (archive && !meta.returned))
    throw Error('Incomplete return manifest.');
  const allowed = new Set([
    manifest,
    readme,
    'original.' + extension(String(meta.source?.name)),
    'studio.' + extension(String(meta.sent?.name)),
  ]);
  if (hasBaseline) allowed.add('baseline.' + extension(String(meta.baseline.name)));
  if (archive) allowed.add('returned.' + extension(String(meta.returned.name)));
  if (meta.backup) allowed.add('backup.' + extension(String(meta.backup.name)));
  if (allowed.has('studio.tsv') || allowed.has('studio.table')) allowed.add(bridge);
  if (names.size !== allowed.size || [...names].some((name) => !allowed.has(name)))
    throw Error('The ZIP contents do not match the handoff manifest.');
  const restore = async (label: string, v: Project['source']) => {
    if (!v || typeof v.name !== 'string' || !v.name || /[\\/\x00-\x1f]/.test(v.name))
      throw Error('Invalid project name.');
    const field = label + '.' + extension(v.name),
      data = files[field];
    if (!data || data.length !== v.size || (await digest(data)) !== v.sha256)
      throw Error('The project or revision failed its SHA-256 check.');
    return new File([data.slice()], v.name);
  };
  return Promise.all([restore('original', meta.source), restore('studio', meta.sent)]).then(
    async ([file, sent]) => {
      const project = await inspectProject(file);
      if (!project.platform.accepts.includes(checkType(sent)))
        throw Error('Incompatible project and revision.');
      const baseline = hasBaseline ? await restore('baseline', meta.baseline) : undefined;
      if (baseline) {
        checkType(baseline);
        if (!sameExchange(baseline, sent) || key(sent) === project.kind) throw Error('Incompatible original export.');
      }
      if (file.size + sent.size + (baseline?.size ?? 0) > maximum) throw Error('Native handoff exceeds 128 MiB.');
      function verifyText(name: string, expected: Uint8Array) {
        const data = files[name];
        if (data.length !== expected.length || !expected.every((v, i) => data[i] === v))
          throw Error(name + ' differs from the current Studio template. Inspect the archive offline.');
      }
      verifyText(readme, instructions(project));
      if (key(sent) === 'tsv') verifyText(bridge, strToU8(touchBridge(files['studio.tsv'])));
      if (key(sent) === 'table')
        verifyText(bridge, strToU8(touchBridge(decodeTouchDat(files['studio.table']))));
      const returned = archive ? await restore('returned', meta.returned) : undefined;
      const backup = meta.backup ? await restore('backup', meta.backup) : undefined;
      if (returned) {
        const a = checkType(sent);
        checkType(returned);
        if (!sameExchange(sent, returned)) throw Error('Incompatible return format.');
        if (backup && (extension(backup.name) !== project.kind || a === project.kind))
          throw Error('Incompatible saved project.');
        if (file.size + sent.size + (baseline?.size ?? 0) + returned.size + (backup?.size ?? 0) > maximum)
          throw Error('Native handoff exceeds 128 MiB.');
      }
      return { project, sent, returned, backup, baseline };
    },
  );
}
