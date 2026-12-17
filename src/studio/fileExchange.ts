import { inspectTable } from './touchTable';
import { decodeTouchDat, encodeTouchDat } from './touchDat';
import { inspectPairZip } from './maPairReview';
import { scanEosLevels } from './eosLevels';
import { reviewMidi, scanMidi, saveMidi } from './midiExchange';
import { reviewMaObjects, scanMaObjects, saveMaObjects } from './maObjects';
import { reviewEosTargets, scanEosTargets, saveEosTargets } from './eosTargets';
import { unzipSync } from 'fflate';
import { reviewDesk, saveDesk, scanDesk } from './deskExchange';
import { reviewQlc, saveQlc, scanQlc } from './qlcExchange';
import { readAugment, saveAugment } from './augmentExchange';
import { reviewXlights, saveXlights, scanXlights } from './xlightsExchange';
import { reviewAbleton, saveAbleton, scanAbleton } from './abletonExchange';
import { scanReaper, reviewReaper, saveReaper } from './reaperExchange';
import { readMa2, saveMa2 } from './ma2Exchange';
import { scanMax, readMax } from '../interaction/maxExchange';
import { isCallsHeader, reviewVideoCalls } from './exchange';
import { readResolume } from './resolume';
import { readUsitt } from './usittExchange';
import { isFixturePlot, reviewFixturePlot } from './fixturePlot3d';
import { maxCadBytes } from './scenicCad';
import { reviewSvgPlot } from './svgPlot';
import { createShow, makeLayer } from './presets';
import { validateShow, type Show } from './model';

export const fileTypes =
  '.mvr,.gdtf,.asc,.xml,.maxpat,.avc,.wire,.esf3d,.a3d,.csv,.qxw,.xsq,.fseq,.als,.rpp,.tsv,.table,.mid,.midi,.svg,.glb,.gltf,.obj,.dxf,.json,.oap,.zip,.otio,.edl,.show,.vwx,.toe,.esf';
export type Destination = 'mvr' | 'profile' | 'packages' | 'buildSet' | 'show' | 'csv' | 'signals' | 'wallTrack';
export type Changes = {
  show: Show;
  rows: number;
  changed: number;
  warnings: string[];
  preview: {
    number: number;
    name: string;
    before: string;
    after: string;
    fileTime?: number;
    fileName?: string;
    type?: string;
    profile?: string;
  }[];
};
type Inventory = ReturnType<typeof scanDesk>['preview'];
export type Review = {
  title: string;
  info: string;
  warnings: string[];
  inventory?: Inventory;
  tracks?: { name: string; count: number }[];
  compare?: (track?: string) => Changes;
  timing?: boolean;
  reaperWaves?: ReturnType<typeof scanReaper>['waves'];
  paired?: boolean;
  table?: boolean;
  frames?: File;
  positions?: boolean;
  levels?: { bytes: Uint8Array; data: NonNullable<ReturnType<typeof scanEosLevels>> };
  trackLabel?: string;
  requireMatch?: boolean;
  domains?: { name: string; review: () => Review }[];
  copy?: (track?: string, source?: Show) => Uint8Array;
  copyLabel?: string;
  reference?: Show;
  usitt?: ReturnType<typeof readUsitt>['preview'];
  max?: ReturnType<typeof scanMax>;
  video?: ReturnType<typeof readResolume>;
};
const guide: Record<string, string> = {
  show: 'In grandMA3, export the patch as MVR with fixture types. For cue names or timed Goto events, export each sequence or timecode object as XML. A .show backup needs the desk.',
  ma2: 'Export the rig via an MVR-capable console or use an editable patch worksheet. A console backup cannot be restored in Studio.',
  blend:
    'Open the project in Blender. Export glTF Binary (.glb) with Custom Properties for a Studio fixture plot. Export scenery separately.',
  vwx: 'In Vectorworks Spotlight use Export MVR with GDTF fixtures and GLB models. Export a DXF separately for a ground plan.',
  vsn: 'Open the Vision project in its source application and export an MVR plot from Spotlight.',
  esf: 'Export an Eos patch CSV, or use a supported Eos 3.x .esf3d for fixture positions.',
  dwg: 'Export an ASCII DXF ground plan or GLB mesh before opening in Set designer.',
  toe: 'A TouchDesigner network runs in TouchDesigner. Exchange cue tables as TSV, use Signals for OSC or render video for Wall Studio.',
  fbx: 'Convert the mesh to embedded GLB or OBJ in the authoring application.',
};
export const extension = (name: string) => name.split('.').at(-1)?.toLowerCase() ?? '';
const max: Record<string, number> = {
  tsv: 4,
  table: 5,
  maxpat: 5,
  avc: 32,
  a3d: 64,
  esf3d: 64,
  als: 8,
  zip: 64,
  json: 32,
};
export async function inspectExchange(s: Show, file: File): Promise<Destination | Review> {
  const ext = extension(file.name);
  if (Object.hasOwn(guide, ext)) throw Error(guide[ext]);
  if (!fileTypes.split(',').includes('.' + ext))
    throw Error('Unknown project type. Choose a supported export from the format guide.');
  if (ext === 'mvr') return 'mvr';
  if (ext === 'gdtf') return 'profile';
  if (ext === 'oap') return 'show';
  const timelineDestination = (timeline: { OTIO_SCHEMA?: string; metadata?: Record<string,unknown> }) =>
    timeline?.metadata?.['org.openambilight.walls'] ||
    (!timeline?.metadata?.['org.openambilight.studio'] && timeline?.OTIO_SCHEMA === 'Timeline.1')
      ? 'wallTrack' : 'packages';
  if (ext === 'edl') return 'wallTrack';
  if (ext === 'otio') {
    if (file.size <= 4 * 1024 * 1024) {
      const timeline = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
      return timelineDestination(timeline);
    }
    return 'packages';
  }
  if (ext === 'glb') {
    if (!file.size || file.size > maxCadBytes) throw Error('Choose a non-empty GLB up to 12 MiB.');
    const data = await file.arrayBuffer();
    if (!isFixturePlot(data)) return 'buildSet';
    return {
      title: '3D fixture plot',
      info: 'Mount positions · metres',
      warnings: [],
      positions: true,
      compare: () => reviewFixturePlot(s, data),
    };
  }
  if (['obj', 'gltf', 'dxf'].includes(ext)) return 'buildSet';
  if (ext === 'fseq') {
    if (!file.size || file.size > 512 * 1024 * 1024)
      throw Error('Choose a non-empty FSEQ file up to 512 MiB.');
    return { title: 'FSEQ', info: '', warnings: [], frames: file };
  }
  const size = max[ext] ?? 16;
  if (!file.size || file.size > size * 1024 * 1024)
    throw Error('Choose a non-empty file up to ' + size + ' MiB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = () => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (ext === 'zip') {
    let count = 0,
      paired = false,
      production = false;
    unzipSync(bytes, {
      filter: (e) => {
        if (++count > 8192) throw Error('Too many entries in the archive.');
        if (e.name === 'paired-sequence.xml' || e.name === 'paired-timecode.xml') paired = true;
        if (e.name === 'production.json') production = true;
        return false;
      },
    });
    if (paired) return inspectPairZip(s, bytes);
    return production ? 'packages' : 'profile';
  }
  if (ext === 'json') {
    const obj = JSON.parse(text());
    if (obj?.OTIO_SCHEMA === 'Timeline.1' && timelineDestination(obj)==='wallTrack') return 'wallTrack';
    if (obj?.format === 'open-ambilight/walls-2' || obj?.format === 'open-ambilight/walls-1') return 'wallTrack';
    if (obj?.format === 'open-ambilight/production/1') return 'packages';
    if (obj?.format === 'open-ambilight/6' || (obj?.version === 2 && obj.settings)) return 'show';
    if (Array.isArray(obj?.channels) || obj?.availableChannels || obj?.modes) return 'profile';
    throw Error(
      'Choose a Studio show, wall edit, production module, fixture profile or Classic backup. Open other JSON in its own editor.',
    );
  }
  if (ext === 'avc') {
    const video = readResolume(bytes);
    return { title: video.title, info: video.software, warnings: [], video };
  }
  if (ext === 'maxpat') {
    const data = scanMax(text());
    if (
      data.surface === 'stage' &&
      readMax(text(), 'stage').some((l) => l.zone !== 'all' && !s.fixtures.some((f) => f.group === l.zone))
    ) {
      data.warnings.push(
        'One or more target groups are missing. Open a show with those groups to load these routes.',
      );
      data.surface = undefined;
    }
    return { title: data.title, info: data.info, warnings: data.warnings, max: data };
  }
  if (ext === 'asc') {
    const { show, channels, patched, rows, warnings, preview } = readUsitt(bytes);
    return {
      title: 'USITT ASCII · Conventional dimmers',
      info: `${rows} cues · ${channels} channels · ${patched} patched dimmers`,
      warnings: [
        'Open as a new rehearsal show. All fixtures start disabled. Keep the original project for moving lights and equipment data.',
        ...warnings,
      ],
      reference: show,
      usitt: preview,
    };
  }
  if (ext === 'svg')
    return {
      title: 'SVG lighting plan',
      positions: true,
      info: 'Compare editable fixture positions with this show.',
      warnings: [],
      compare: () => reviewSvgPlot(s, text()),
    };
  if (ext === 'csv' || ext === 'qxw') {
    const eos = ext === 'csv';
    if (
      eos &&
      /^\uFEFF?"?Cue[",;\t]/.test(new TextDecoder().decode(bytes.subarray(0, 16))) &&
      isCallsHeader(text())
    ) {
      return {
        title: 'VJ call sheet',
        info: 'Nominal cue times · operator instructions only',
        warnings: [],
        compare: () => reviewVideoCalls(s, text()),
      };
    }
    if (eos && /^No\.,["]?Name["]?,["]?Group["]?,/.test(new TextDecoder().decode(bytes.subarray(0, 64))))
      return 'csv';
    const patchReview = (): Review => {
      const { rows, unpatched, preview, warnings } = (eos ? scanDesk : scanQlc)(bytes);
      return {
        title: eos ? 'ETC Eos patch' : 'QLC+ workspace',
        info: `${rows} fixtures · ${rows - unpatched} addressed · ${unpatched} unpatched`,
        inventory: preview,
        warnings,
        compare: () => (eos ? reviewDesk : reviewQlc)(s, bytes),
        copy: () => (eos ? saveDesk : saveQlc)(s, bytes),
        copyLabel: 'Save Studio addresses to copy',
      };
    };
    if (!eos) return patchReview();
    const domains: NonNullable<Review['domains']> = [];
    const warnings: string[] = [];
    const error = (cause: unknown) => (cause instanceof Error ? cause.message : 'Check the original CSV.');
    const attempt = <T>(label: string, read: () => T) => {
      try {
        return read();
      } catch (e) {
        warnings.push(label + ' unavailable. ' + error(e));
      }
    };
    const targets = attempt('Cue lists', () => scanEosTargets(bytes, s));
    const levels = attempt('Intensity looks', () => scanEosLevels(bytes));
    if (!targets && !levels?.looks.length) {
      try {
        const review = patchReview();
        review.warnings.unshift(...warnings);
        return review;
      } catch (e) {
        throw warnings.length ? Error(warnings.join(' ')) : e;
      }
    }
    if (targets)
      domains.push({
        name: 'Cue lists',
        review: () => ({
          title: 'ETC Eos · Cue lists',
          info: `${targets.count} parent cues · ${s.cues.length} Studio cues`,
          warnings: [...warnings, ...targets.warnings],
          tracks: targets.tracks.filter((t) => !t.byOrder || t.count === s.cues.length),
          trackLabel: 'Cue list & matching',
          requireMatch: true,
          compare: (name) => reviewEosTargets(s, bytes, name),
          copy: (name) => saveEosTargets(s, bytes, name),
          copyLabel: 'Save Studio cue fields to copy',
        }),
      });
    if (targets?.hasPatch || levels?.hasPatch) {
      const patch = attempt('Patch', patchReview);
      if (patch)
        domains.push({
          name: 'Patch',
          review: () => ({ ...patch, warnings: [...warnings, ...patch.warnings] }),
        });
    }
    if (levels?.looks.length)
      domains.push({
        name: 'Intensity looks',
        review: () => ({
          title: 'ETC Eos · Intensity looks',
          info: `${levels.looks.length} looks`,
          warnings: [...warnings, ...levels.warnings],
          levels: { data: levels, bytes },
        }),
      });
    return { ...domains[0].review(), domains };
  }
  if (ext === 'mid' || ext === 'midi') {
    const data = scanMidi(bytes);
    return {
      title: 'Standard MIDI file',
      info: `Type ${data.format} · ${data.division} · ${data.count} markers`,
      warnings: data.warnings,
      tracks: data.tracks,
      timing: true,
      compare: (name) => reviewMidi(s, bytes, name),
      copy: (name, source = s) => saveMidi(source, bytes, name),
      copyLabel: 'Write cue markers to copy',
    };
  }
  if (ext === 'xsq') {
    const tracks = scanXlights(bytes);
    return {
      title: 'xLights sequence',
      info: tracks.length + ' timing tracks · ' + s.cues.length + ' Studio cues',
      warnings: [
        'Save adds a named timing track rounded to the sequence frame grid. Effects remain in the sequence.',
      ],
      tracks,
      compare: (name) => reviewXlights(s, bytes, name ?? ''),
      timing: true,
      copy: (_, source = s) => saveXlights(source, bytes),
      copyLabel: 'Add cue track to copy',
    };
  }
  if (ext === 'tsv') return inspectTable(s, bytes);
  if (ext === 'table') {
    const review = inspectTable(s, decodeTouchDat(bytes));
    return {
      ...review,
      title: 'TouchDesigner · Expanded Table DAT',
      copyLabel: 'Write names and times to .table',
      copy: (track, source) => encodeTouchDat(review.copy!(track, source)),
    };
  }
  if (ext === 'rpp') {
    const d = scanReaper(bytes);
    return {
      title: 'REAPER project',
      info: `${d.count} point markers · ${d.regions} regions · ${s.cues.length} Studio cues · ${d.tracks} tracks · ${d.receives} receives`,
      reaperWaves: d.waves,
      warnings: [
        ...d.warnings,
        'Times start at project zero. Regions and tracks stay in the copy. WAV references change only if you edit them.',
      ],
      compare: () => reviewReaper(s, bytes),
      timing: true,
      copy: (_, source = s) => saveReaper(source, bytes),
      copyLabel: 'Write markers to copy',
    };
  }
  if (ext === 'als') {
    const d = scanAbleton(bytes);
    return {
      title: 'Ableton Live Set',
      info: d.count + ' locators · ' + s.cues.length + ' Studio cues',
      warnings: [
        ...d.warnings,
        'Only cue starts and matching arrangement locators transfer. Keep the original project and media.',
      ],
      compare: () => reviewAbleton(s, bytes),
      timing: true,
      copy: (_, source = s) => saveAbleton(source, bytes),
      copyLabel: 'Write locators to copy',
    };
  }
  const ma2 = ext === 'xml';
  if (ma2) {
    const data = scanMaObjects(bytes);
    if (data) {
      const timing = data.kind === 'timecode';
      return {
        title: 'grandMA3 · ' + (timing ? 'Timecode' : 'Sequence'),
        info: data.count + (timing ? ' Goto events' : ' cue labels') + ' · ' + s.cues.length + ' Studio cues',
        tracks: data.tracks,
        trackLabel: timing ? 'Track & clock' : 'Sequence',
        timing,
        requireMatch: true,
        warnings: data.warnings,
        compare: (name) => reviewMaObjects(s, bytes, name),
        copy: (name, source = s) => saveMaObjects(source, bytes, name),
        copyLabel: timing ? 'Write Goto times to copy' : 'Write Studio names to copy',
      };
    }
  }
  if (!ma2 && ext !== 'a3d' && ext !== 'esf3d') throw Error('Unsupported exchange format.');
  const product = ma2 ? 'grandMA2' : 'Augment3d';
  const { fixtures, venue, warnings } = (ma2 ? readMa2 : readAugment)(bytes);
  const base = createShow('blank');
  const reference = validateShow({
    ...base,
    name: product + ' · ' + file.name.replace(/[\x00-\x1f]/g, ' ').slice(0, 180),
    fixtures,
    venue,
    master: 0,
    cues: [
      { ...base.cues[0], name: 'Position reference', layers: [makeLayer({ level: 0, enabled: false })] },
    ],
  });
  const source = new Map(fixtures.map((f) => [f.id, f]));
  const currentById = new Map(s.fixtures.map((f) => [f.id, f]));
  const matching =
    s.fixtures.length === fixtures.length &&
    s.fixtures.every(
      (f) =>
        source.has(f.id) &&
        f.mvr?.sourceId === f.id &&
        (!ma2 || f.mvr.fixtureId === source.get(f.id)!.mvr?.fixtureId) &&
        f.mvr.fixtureIdNumeric === source.get(f.id)!.mvr?.fixtureIdNumeric,
    );
  const xyz = (f: Show['fixtures'][number], v: Show['venue']) => [
    (f.x - 0.5) * v.width,
    (f.depth - 0.5) * v.depth,
    (1 - f.y) * v.height + (v.mvrFloorMm ?? 0) / 1000,
  ];
  const coords = (v: number[]) => v.map((n) => n.toFixed(3)).join(', ');
  const preview = fixtures.map((f) => {
    const current = matching ? currentById.get(f.id) : undefined;
    const address = coords(xyz(f, venue));
    return {
      number: f.mvr!.fixtureIdNumeric!,
      name: f.name,
      type: 'XYZ · m',
      width: undefined,
      address,
      before: current ? coords(xyz(current, s.venue)) : address,
      after: address,
    };
  });
  return {
    title: product + ' positions · experimental',
    info: fixtures.length + ' mounts · world XYZ in metres',
    warnings: [
      ...warnings,
      matching
        ? 'Saving a copy transfers Studio positions into the original scene. All other edits stay here.'
        : 'Opening a reference replaces the current project. Export it first. To return moves, reopen this same source file after editing.',
    ],
    reference: matching ? undefined : reference,
    inventory: matching ? undefined : preview,
    compare: matching
      ? () => {
          const units = s.fixtures.map((f) => {
            const p = xyz(source.get(f.id)!, venue);
            return {
              ...f,
              x: 0.5 + p[0] / s.venue.width,
              depth: 0.5 + p[1] / s.venue.depth,
              y: 1 - (p[2] - (s.venue.mvrFloorMm ?? 0) / 1000) / s.venue.height,
            };
          });
          return {
            show: validateShow({ ...s, fixtures: units }),
            rows: units.length,
            changed: preview.filter((r) => r.before !== r.after).length,
            preview,
            warnings: [],
          };
        }
      : undefined,
    copy: matching ? () => (ma2 ? saveMa2 : saveAugment)(s, bytes) : undefined,
    copyLabel: 'Save Studio XYZ to copy',
  };
}
