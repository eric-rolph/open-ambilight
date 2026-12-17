import { cmx, saveList } from '../walls/edl';
import { writeTimeline } from '../walls/interchange';
import { projectWall } from './projectWall';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { exportCsv, exportCueCsv, videoCallsCsv, exportMvr } from './exchange';
import { exportPortablePlot } from './portablePlot';
import { exportTable } from './touchTable';
import { exportOBJ, exportDXF, exportGLB } from './scenicCad';
import { balanceRows } from './bundleBalance';
import {
  balanceCsv,
  cuePartsCsv,
  marksCsv,
  focusPathsCsv,
  hangingPositionsCsv,
  individualTimingCsv,
  effectsCsv,
  effectsVtt,
  effectsMidi,
  circuitsCsv,
  powerCsv,
  playbacksCsv,
  libraryCsv,
} from './bundleMarkers';
import {
  bundleSummary,
  exportBundle,
  parseBundle,
  nativeShow,
  usesRecipePool,
  maxJson,
  type ProductionBundle,
} from './bundleData';
import type { Show } from './model';
import { buildPatch } from './patch';
import { exportOtio, importOtio } from './otio';
import { maxCueMonitor } from './maxCueMonitor';
import { exportMidi } from './midiExchange';
import { exportReaper } from './reaperExchange';
import { exportFixturePlot } from './fixturePlot3d';
import { exportSvgPlot } from './svgPlot';
import { lyricLrc } from './lyricImport';

export {
  bundleFormat,
  bundleSummary,
  exportBundle,
  parseBundle,
  type BundleKind,
  type ProductionBundle,
  type CueRange,
} from './bundleData';
export {
  balanceCsv,
  cuePartsCsv,
  marksCsv,
  focusPathsCsv,
  hangingPositionsCsv,
  individualTimingCsv,
  effectsCsv,
  effectsVtt,
  effectsMidi,
  circuitsCsv,
  powerCsv,
  playbacksCsv,
  libraryCsv,
} from './bundleMarkers';
export { importBundle, type BundleOptions } from './bundleMerge';

const archiveLimit = 64 * 1024 * 1024;
const main = 'production.json';

/** Read only the versioned root. Never extract files or load linked assets. */
export async function readBundle(file: Blob): Promise<ProductionBundle> {
  if (file.size > archiveLimit) throw Error('Use a production archive of up to 64 MiB.');
  const editorial = 'name' in file && typeof file.name === 'string' && /\.otio$/i.test(file.name);
  if (editorial && file.size > maxJson) throw Error('Choose an OTIO timeline of up to 32 MiB.');
  let bytes = new Uint8Array(await file.arrayBuffer());
  if (editorial) return importOtio(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (bytes[0] === 80 && bytes[1] === 75) {
    let count = 0,
      size = 0;
    const files = unzipSync(bytes, {
      filter: (entry) => {
        if (++count > 256) throw Error('Too many entries in the production archive.');
        if (entry.name !== main) return false;
        if (size) throw Error('Duplicate production.json in this archive.');
        if (!entry.originalSize || entry.originalSize > maxJson || entry.size > maxJson + 65536)
          throw Error('Check the size of production.json. Maximum 32 MiB.');
        size = entry.originalSize;
        return true;
      },
    });
    if (!files[main] || files[main].length !== size)
      throw Error('Choose a production ZIP containing production.json at its root.');
    bytes = files[main];
  }
  if (bytes.length > maxJson) throw Error('The production JSON exceeds 32 MiB.');
  return parseBundle(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

/** Every path is constant and local. All secondary files derive from the same authoring state. */
export function productionZip(show: Show): Uint8Array<ArrayBuffer> {
  const entries: Record<string, Uint8Array> = {};
  let expanded = 0;
  function add(path: string, data: string | Uint8Array) {
    const bytes = typeof data === 'string' ? strToU8(data) : data;
    expanded += bytes.length;
    if (expanded > 128 * 1024 * 1024)
      throw Error('The handoff exceeds 128 MiB uncompressed. Export individual modules instead.');
    entries[path] = bytes;
  }
  const root = exportBundle(show, 'show');
  add(main, root);
  const recovery = parseBundle(root);
  if (recovery.kind !== 'show') throw Error('Expected a whole production.');
  const summary = bundleSummary(recovery);
  const separate: string[] = [];
  const linked: string[] = [];
  for (const kind of ['rig', 'power', 'cues', 'set', 'effects', 'playbacks', 'library'] as const) {
    if (usesRecipePool(kind, recovery)) {
      linked.push(kind);
      continue;
    }
    add('modules/' + kind + '.json', exportBundle(show, kind));
    separate.push(kind);
  }
  const notes = [
    'Open Ambilight • Production handoff v1',
    '',
    summary,
    '',
    'Open the entire ZIP or production.json in Studio to restore this production.',
    'The modules/ folder contains separate JSON files for ' + separate.join(', ') + '.',
    ...(linked.length ? [
      'Restore ' + linked.join(' and ') + ' from production.json to keep the shared recipe groups and presets.',
    ] : []),
    'The palette sheet shows saved values and links. Cue and playback modules include their linked palettes.',
    'The playback sheet lists slots, steps and fixture targets. Recorded takes stay idle until replay is enabled manually in Preview.',
    'Keep this folder intact when sharing. Media and application preferences are not included.',
    'Before sharing, confirm rights to the plot, models, profiles, text and show content. Keep required third-party credits and notices with the handoff.',
    'Fixture numbers match lighting/patch.csv and the power schedule. Check patch assignments before use.',
    'MVR transfers fixture layout and patch. Use the rig module for full Studio channel capabilities.',
    'Electrical totals are author-entered fixture estimates. Cable lengths are in metres.',
    'Effects are visual planning references. No machine control, firing data or device commands.',
    'Times are elapsed from zero. CSV and OTIO include muted clips. WebVTT and MIDI track active previews.',
    'Edit effects/previews.otio in an OTIO editor that retains Studio metadata. Import that file alone to update visual effects.',
    'MIDI contains tempo, text markers and track end only. It uses the project BPM and a 480-tick quarter note.',
    '',
  ];
  const native = JSON.stringify(nativeShow(recovery, show.fixtures));
  if (native.length <= maxJson && strToU8(native).length <= maxJson) add('show.json', native);
  else notes.push('The expanded native show is too large for a second copy. Use production.json.');
  if (recovery.lyrics?.length) {
    notes.push('The full show includes lyric text, including untimed lines, and all saved lighting accents.');
    if (recovery.lyrics.some((line) => line.time !== undefined)) {
      add('music/lyrics.lrc', lyricLrc(recovery.lyrics));
      notes.push('music/lyrics.lrc contains only timed text. Restore production.json to recover the accents.');
    }
  }
  if (show.fixtures.length) {
    const patch = buildPatch(show.fixtures);
    if (!patch.valid) notes.push('Patch needs reconciliation before use. ' + patch.errors[0]);
    // Studio's patch CSV and MVR each have their own size limit. A large
    // authoring package must remain recoverable without these convenience copies.
    for (const [name, generate] of [
      ['lighting/patch.csv', () => exportCsv(show.fixtures)],
      ['lighting/rig.mvr', () => {
        try {
          const plot = exportPortablePlot(show.fixtures, show.venue, show.set);
          notes.push('MVR includes planning profiles with reserved slots for unsupported functions and separate meshes for set pieces. Check manufacturer modes before use.');
          return plot;
        } catch (error) {
          notes.push('Basic fixture-only MVR without profiles or scenery. Portable export unavailable. ' + (error instanceof Error ? error.message : 'Check the patch.'));
          return exportMvr(show.fixtures, show.venue);
        }
      }],
    ] as const) {
      let data: string | Uint8Array;
      try {
        data = generate();
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        notes.push('Omitted ' + name + '. ' + e.message);
        continue;
      }
      add(name, data);
    }
  }
  add('lighting/cues.csv', exportCueCsv(show));
  if (show.cues.some(c=>c.videoCall)) {
    add('video/calls.csv',videoCallsCsv(show));
    notes.push('Video calls are operator instructions. Verify the active Resolume deck, all media and column positions before rehearsal.','');
  }
  add('lighting/playbacks.csv', playbacksCsv(show));
  if (!balanceRows(show).next().done) {
    add('lighting/balance.csv', balanceCsv(show));
    notes.push(
      'The balance sheet lists saved cue and playback step adjustments. Zones follow the destination rig independently of layer selections.',
      '',
    );
  }
  add('lighting/library.csv', libraryCsv(show));
  add('power/fixtures.csv', powerCsv(show));
  add('power/circuits.csv', circuitsCsv(show));
  add('effects/timeline.csv', effectsCsv(show));
  add('effects/previews.vtt', effectsVtt(show));
  add('effects/markers.mid', effectsMidi(show));
  add('effects/previews.otio', exportOtio(show));
  if (show.set?.length) {
    add('scenery/set.obj', exportOBJ(show));
    add('scenery/set.dxf', exportDXF(show));
    add('scenery/set.glb', new Uint8Array(exportGLB(show)));
  }
  // Optional worksheets can repeat long names for every parameter. Leave
  // space for the README without displacing the recoverable JSON modules.
  function worksheet(path: string, generate: typeof cuePartsCsv, ...description: string[]) {
    const room = Math.max(0, Math.min(maxJson, 128 * 1024 * 1024 - expanded - 8192));
    const timing = generate(show, room);
    const sheet = timing && strToU8(timing);
    if (sheet === undefined || sheet.length > room) {
      notes.push('Omitted oversized ' + path + '. Use the original data in production.json.', '');
    } else if (sheet) {
      add(path, sheet);
      notes.push(...description, '');
    }
  }
  worksheet(
    'lighting/hanging-positions.csv',
    hangingPositionsCsv,
    'Hanging positions are in metres. Across, height and upstage use the front left as seen from the audience. Local XYZ uses the center and axes of the piece.',
    'Hang order follows assignment order. Cable lengths and watts come from fixture records. Check these estimates after a move.',
  );
  worksheet(
    'lighting/focus-paths.csv',
    focusPathsCsv,
    'Focus paths use metres from the front left as viewed from the audience. Time is seconds after GO. Fixture numbers list assigned heads after individual focus and higher path overrides.',
    'Unreachable at key checks the mark itself. Rehearse all intervening moves, any early GO and the actual fixture response.',
  );
  worksheet(
    'lighting/marks.csv',
    marksCsv,
    'Mark times follow the timeline, in seconds. Only ready marks run. Short windows show the requested move. Blocked windows have no move times.',
    'Auto stack margin assumes sequential triggers at project tempo. Negative values mean an early GO. Blank cells leave timing to the operator or audio.',
  );
  worksheet(
    'lighting/cue-parts.csv',
    cuePartsCsv,
    'Parts share a GO. Stored times are in seconds. Window and transition times include chase compression at project BPM.',
    'Follow waits for the base fade and all parts. Hold snaps at the window end. An initial GO with no prior step has no incoming fade.',
  );
  worksheet(
    'lighting/individual-timing.csv',
    individualTimingCsv,
    'Individual timing bypasses group delays and stagger. Start and end percentages use the assigned part window or the base fade. A family can affect multiple windows.',
    'Delay is measured from GO and includes the part offset. Hold snaps at the end. Chase times use project BPM. An initial GO with no prior step has no incoming fade.',
  );
  // Keep optional exchange copies last so an oversized worksheet or
  // incompatible marker title cannot prevent recovery of the master.
  function optional(path: string, build: () => Uint8Array, note: string) {
    try {
      const bytes = build();
      if (expanded + bytes.length > 127 * 1024 * 1024) throw Error('Insufficient package space.');
      add(path,bytes);
      notes.push(path + ' · ' + note);
    } catch(e) {
      notes.push('Omitted ' + path + '. ' + (e instanceof Error ? e.message : 'Export separately.'));
    }
  }
  if (show.fixtures.length) optional('lighting/plan.svg', () => strToU8(exportSvgPlot(show)),
    'Editable ground plan. Keep the frame and fixture groups intact when moving fixtures.');
  optional('music/cues.mid', () => exportMidi(show),
    'Standard MIDI file with cue markers at the Studio tempo. No audio or instrument tracks.');
  if (entries['music/cues.mid'])
    optional('music/Cue monitor.maxpat', () => strToU8(maxCueMonitor(show.cues.length)),
      'Open in Max 9 beside cues.mid to check incoming text and marker count. No hardware output.');
  if (recovery.wallScore) {
    const { score, music, duration, mapping } = recovery.wallScore;
    notes.push(
      'Wall Studio · ' + duration + ' s · ' + music,
      projectWall(recovery)
        ? 'The wall uses the same recording and duration as the show.'
        : 'Offline wall. These cuts refer to a different recording or duration. Restore the original track before editing.',
      'Media is not included. Relink numbered slots in Wall Studio. Laser choices are simulations only.',
    );
    if (mapping?.length) notes.push(
      'Cabinet locks follow fixture IDs in production.json. The editorial files omit cabinet placement.',
      'Restore the entire production to retain image coordinates, including those for absent fixtures.',
    );
    optional('video/wall.json', () => {
      const bytes = strToU8(saveList(score, music, duration));
      if (bytes.length > 1024 * 1024) throw Error('Exceeds the 1 MiB import limit. Use production.json.');
      return bytes;
    }, 'Load the matching recording in Wall Studio and open this editable score.');
    optional('video/wall.otio', () => strToU8(writeTimeline(score, music, duration)),
      'Single video track, 30 fps. Preserve clip and timeline metadata to retain the wall looks and exact times.');
    optional('video/wall.edl', () => strToU8(cmx(score.scenes, duration)),
      'CMX cuts at 30 fps. Includes logical reels and source trims only. Use the native score for exact playback.');
  }
  optional('video/cues.tsv', () => exportTable(show),
    'TouchDesigner Table DAT. Review the cue IDs, nominal seconds and video references. Only names and starts return to Studio.');
  optional('music/cues.rpp', () => exportReaper(show),
    'REAPER cue markers from zero at project tempo. This copy has no tracks or audio.');
  if (show.fixtures.length) optional('lighting/mounts.glb', () => new Uint8Array(exportFixturePlot(show)),
    '3D mount plot. In Blender move objects only, keep the stage reference and export GLB with Custom Properties. Import against this exact Studio layout.');
  notes.push('Files', '', ...Object.keys(entries).sort(), '');
  add('README.txt', notes.join('\r\n'));
  const archive = zipSync(entries, { level: 3 });
  if (archive.length > archiveLimit)
    throw Error('The ZIP exceeds 64 MiB. Export individual modules instead.');
  return archive;
}
