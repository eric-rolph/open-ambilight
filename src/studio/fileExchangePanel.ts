import './fileExchange.css';
import { finderMarkup, exchangeFinder } from './exchangeFinder';
import { projectKindFor, type ProjectKind } from './nativeFormats';
import { exportTable } from './touchTable';
import { encodeTouchDat } from './touchDat';
import { inspectPair } from './maPairReview';
import { createEosStudy } from './eosStudy';
import { practiceLevels } from './intensityLook';
import { levelReview } from './levelReview';
import { timingReview } from './conformPanel';
import { exportMidi } from './midiExchange';
import { btn, dialog, download, esc, icon, open, type Icon } from './ui';
import {
  extension,
  fileTypes,
  inspectExchange,
  type Review,
  type Destination,
  type Changes,
} from './fileExchange';
import { plotProfiles, exportPortablePlot } from './portablePlot';
import { exportFixturePlot } from './fixturePlot3d';
import { positionReview } from './positionReview';
import { exportSvgPlot } from './svgPlot';
import { saveUsitt } from './usittExchange';
import { inspectBodies, type PoseDesk } from './bodyInspector';
import { bodyInventory } from './bodyLibrary';
import { exportReaper } from './reaperExchange';
import { reaperLinks } from './reaperLinks';
import { newQlc } from './qlcExchange';
import { productionZip } from './bundle';
import { exportGLB, exportDXF, exportOBJ } from './scenicCad';
import { exportOtio } from './otio';
import { planningDeck } from './resolume';
import { videoReview } from './resolumePanel';
import { buildPatch } from './patch';
import { importCsv } from './exchange';
import { mergeRig, validateShow, type Show } from './model';

const guides = 'https://github.com/eric-rolph/open-ambilight/blob/main/docs/';
const message = (e: unknown) => (e instanceof Error ? e.message : 'Unable to process this file.');
const choice = (id: string, i: Icon, label: string, primary = false) =>
  `<button type="button" id="fe-${id}" class="${primary ? 'primary' : 'box'}">${icon(i, 15)}${label}</button>`;
const notes = (list: string[]) => [...new Set(list)].map((s) => `<p>${esc(s)}</p>`).join('');
const guide = (slug: string, label: string) =>
  `<a href="${guides}${slug}.md" target="_blank" rel="noopener">${esc(label)} ↗</a>`;
type OpenNext = (to: Destination, f: File) => void;
const targets = [
  ['Rig & patch', 'Grid3x3'],
  ['Consoles', 'SlidersHorizontal'],
  ['Design & video', 'Clapperboard'],
  ['Music & timing', 'AudioWaveform'],
] as const;

export function openFileExchange(
  s: Show,
  apply: (next: Show, whole?: 'reference' | 'stack', holdCue?: number) => void,
  next: OpenNext,
  initial?: File | 'video' | 'bodies' | 'timing' | 'levels' | 'frames' | 'design' | 'native' | { search: string } | { native: string } | { wallAt: number },
  desk?: Omit<PoseDesk, 'show'> & {
    unlink: () => void;
    music?: import('./outputPanel').TraceMusic;
    at?: number;
  },
) {
  const patch = buildPatch(s.fixtures);
  const poseDesk = desk && { ...desk, show: s };
  open(
    'File exchange',
    `<div class="fe" id="fe">
  <div class="fe-summary"><div><strong>${esc(s.name)}</strong><small>${s.fixtures.length} fixtures · ${patch.universes.length} universes · ${s.set?.length ?? 0} set pieces · ${s.cues.length} cues</small></div>
  ${finderMarkup}${choice('pick', 'FolderOpen', 'Open file', true)}<input type="file" id="fe-file" multiple accept="${fileTypes}" hidden>
  </div>
  <div class="fe-tabs" role="group" aria-label="Exchange formats">${targets.map(([t, i], n) => `<button type="button" data-fe-tab="${n}">${icon(i, 15)}${t}</button>`).join('')}
  <button type="button" id="fe-native">${icon('Repeat2', 15)}Native projects</button></div>
  <div id="fe-body"></div><div id="fe-note" role="status" hidden></div>
  <div class="fe-foot"><span>${icon('LockKeyhole', 13)} Local files · originals stay intact</span>${guide('file-exchange', 'Formats & limits')}${choice('zip', 'Download', 'Production ZIP')}</div>
 </div>`,
    true,
  );
  dialog.classList.add('file-exchange');
  const root = dialog.querySelector<HTMLElement>('#fe')!;
  const get = <T extends HTMLElement = HTMLElement>(k: string) => root.querySelector<T>('#fe-' + k)!;
  const body = get('body'),
    file = get<HTMLInputElement>('file'),
    status = get('note');
  const active = () => root.isConnected && dialog.open;
  const find = exchangeFinder(root, render, kind => void openProjects([], kind));
  let generation = 0;
  // Keep the native project private to this dialog while browsing the other formats.
  let native: ReturnType<typeof import('./nativePanel').nativePanel> | undefined;
  let nativeGeneration = -1;
  let lastFormat = 0;
  let closeFrames: (() => void) | undefined;
  function advance() {
    find(false);
    closeFrames?.();
    closeFrames = undefined;
    return ++generation;
  }
  dialog.addEventListener('close', () => {
    advance();
    native = undefined;
  }, { once: true });
  async function openFrames(input?: File,wallAt?:number) {
    const id = advance();
    selectTab(3);
    notify();
    body.innerHTML = '<p>Preparing sequence review…</p>';
    try {
      const { fseqPanel } = await import('./fseqPanel');
      if (id !== generation || !active()) return;
      closeFrames = fseqPanel(body, s, input, {
        wallAt,
        back: () => render(3),
        reset: () => void openFrames(),
        pick: () => pick('.fseq'),
        apply: (nextShow, index) => {
          apply(nextShow, undefined, index);
          dialog.close();
        },
        send: desk?.send,
        music: desk?.music,
        at: desk?.at ?? 0,
        cue: desk?.cue ?? 0,
      });
    } catch (error) {
      if (id === generation && active()) {
        render(3);
        notify(message(error), true);
      }
    }
  }
  const notify = (t = '', error = false) => {
    status.hidden = !t;
    status.classList.toggle('fe-error', error);
    status.textContent = t;
    if (t) status.scrollIntoView({ block: 'nearest' });
  };
  const on = (id: string, action: () => void) => {
    get(id).onclick = () => {
      try {
        notify();
        action();
      } catch (e) {
        notify(message(e), true);
      }
    };
  };
  const save = (name: string, data: BlobPart, mime = 'application/octet-stream') => {
    download(name, data, mime);
    notify('Download requested · ' + name);
  };
  const group = (title: string, desc: string, controls: string) =>
    `<div class="fe-format"><div><strong>${title}</strong><p>${desc}</p></div><div class="fe-actions">${controls}</div></div>`;
  const back = () => `<button type="button" id="fe-back">${icon('ArrowLeft', 14)} All formats</button>`;
  const selectTab = (tab: number) => {
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-fe-tab]'))
      b.setAttribute('aria-pressed', String(Number(b.dataset.feTab) === tab));
    get('native').setAttribute('aria-pressed', String(tab === targets.length));
  };
  const saveMvr = () => {
    const scenery = get<HTMLInputElement>('scenery')?.checked ? s.set : [];
    save(s.name + ' · Plot.mvr', exportPortablePlot(s.fixtures, s.venue, scenery), 'application/zip');
  };
  function render(tab: number) {
    lastFormat = tab;
    advance();
    find(true);
    notify();
    selectTab(tab);
    if (tab === 0) {
      body.innerHTML =
        group(
          'MVR · Touring plot',
          'Vectorworks Spotlight, grandMA3, Capture and Eos. For a plot you received, update the original to keep its models and fixture profiles.',
          btn('importMvr', 'Upload', 'Open MVR', 'Open MVR', 'box') +
            btn('compareMvr', 'Grid3x3', 'Compare', 'Compare a returned plot with Studio', 'box') +
            btn('reviseMvr', 'FileText', 'Update original', 'Update original MVR', 'box'),
        ) +
        `<div class="fe-plot"><div class="fe-heading"><div><strong>New MVR with GDTF profiles</strong><small id="fe-summary"></small></div><div class="fe-actions">${choice('inspect', 'Box', 'Inspect models')}${choice('mvr', 'Download', 'Save MVR', true)}</div></div>
    <div id="fe-profiles"></div>
    ${s.set?.length ? `<label><input type="checkbox" id="fe-scenery" checked> Include ${s.set.length} scenic objects as separate GLB meshes</label>` : ''}
    <p id="fe-limit"></p></div>` +
        group(
          'Fixture library',
          'Open GDTF or Open Fixture Library JSON and ZIP. Download an individual planning profile above.',
          choice('gdtf-view', 'Box', 'Inspect GDTF') +
            btn('profiles', 'Settings2', 'Profiles', 'Fixture profiles', 'box') +
            '<input type="file" accept=".gdtf" id="fe-bodyfile" hidden>',
        ) +
        group(
          'Studio patch',
          'Use Studio CSV for fixture details and editable channel maps.',
          btn('importCsv', 'Upload', 'Open CSV', 'Import patch CSV', 'box') +
            btn('exportCsv', 'Download', 'Save CSV', 'Export patch CSV', 'box'),
        );
      const upload = get<HTMLInputElement>('bodyfile');
      on('gdtf-view', () => upload.click());
      upload.onchange = () => {
        const f = upload.files?.[0];
        if (f) {
          inspectBodies(f);
          upload.value = '';
        }
      };
      const attached = bodyInventory(s.fixtures);
      if (attached.length) {
        get('gdtf-view').insertAdjacentHTML('beforebegin', choice('attached', 'Box', 'Source models'));
        on('attached', () => inspectBodies(attached, 0, poseDesk));
        if (desk) {
          get('attached').insertAdjacentHTML('afterend', choice('unlink', 'X', 'Unlink models'));
          on('unlink', () => {
            desk.unlink();
            render(0);
            notify('Source models released · reopen the source MVR to link again.');
          });
        }
      }
      try {
        const { profiles, slots, links } = plotProfiles(s.fixtures);
        const reserved = profiles.reduce((n, p) => n + p.reserved * p.count, 0);
        const partial = profiles.reduce((n, p) => n + p.partial * p.count, 0);
        get('summary').textContent =
          `${profiles.length} profiles · ${slots.toLocaleString('en-US')} occupied DMX slots`;
        get('profiles').innerHTML =
          `<div class="fe-grid"><table><thead><tr><th>Qty</th><th>Planning profile</th><th>Slots</th><th title="Fully reserved slots per unit">Reserved</th><th>GDTF</th></tr></thead><tbody>${profiles.map((p, i) => `<tr><td>${p.count}</td><td>${esc(p.title)}</td><td>${p.slots}</td><td>${p.reserved}</td><td><button type="button" id="fe-p${i}" aria-label="Download ${esc(p.title)} GDTF" title="Download GDTF">${icon('Download', 15)}</button></td></tr>`).join('')}</tbody></table></div>`;
        profiles.forEach((p, i) => on('p' + i, () => save(p.file, p.bytes, 'application/zip')));
        on('inspect', () =>
          inspectBodies(
            profiles.map((p) => ({
              title: p.title,
              source: 'Studio planning model · ' + p.file,
              mode: p.mode,
              count: p.count,
              targets: links.flatMap((l, i) => (l.file === p.file ? [i] : [])),
              file: new File([new Uint8Array(p.bytes)], p.file),
            })),
            0,
            poseDesk,
          ),
        );
        get('limit').textContent =
          (reserved ? reserved.toLocaleString('en-US') + ' slots fully reserved. ' : '') +
          (partial ? partial.toLocaleString('en-US') + ' more have unmapped ranges. ' : '') +
          'Models are schematic. Verify manufacturer functions and clearances separately. Keep the production ZIP for cues and editable scenery.';
        on('mvr', saveMvr);
      } catch (e) {
        get('limit').textContent = message(e);
        get('limit').classList.add('fe-error');
        get<HTMLButtonElement>('mvr').disabled = true;
        get<HTMLButtonElement>('inspect').disabled = true;
      }
    } else if (tab === 1) {
      body.innerHTML =
        group(
          'USITT ASCII · ASC',
          'Import conventional intensity cues and dimmer assignments. Save a compatible cue stack. ' +
            guide('usitt-exchange', 'Timing and limits'),
          choice('asc', 'FolderOpen', 'Open ASC') +
            (s.fixtures.length && s.fixtures.every((f) => !f.personality && f.profile === 'dimmer')
              ? choice('save-asc', 'Download', 'Save ASC')
              : ''),
        ) +
        group(
          'ETC Eos · CSV',
          'Transfer static intensities to a cue, study looks or review patch addresses, cue lists, notes and simple fades. ' +
            guide('desk-exchange', 'Patch') +
            ' · ' +
            guide('eos-targets', 'Cue lists') +
            ' · ' +
            guide('eos-levels', 'Levels'),
          choice('eos', 'FolderOpen', 'Choose CSV') +
            choice('practice-levels', 'Lightbulb', 'Practice levels'),
        ) +
        group(
          'Augment3d · ESF3D / A3D',
          'Experimental XYZ editor for flat scenes. Open disabled reference mounts, move them in Plot, then choose the original again to save a copy. ' +
            guide('augment-exchange', 'Limits'),
          choice('aug', 'FolderOpen', 'Choose scene'),
        ) +
        group(
          'QLC+ · QXW',
          'Match by unique fixture name and slot count. Return addresses to a copy. New files support generic dimmers only. ' +
            guide('qlc-exchange', 'Details'),
          choice('qlc', 'FolderOpen', 'Choose QXW') +
            (s.fixtures.length && s.fixtures.every((f) => !f.personality && f.profile === 'dimmer')
              ? choice('dimmers', 'Download', 'New QXW')
              : ''),
        ) +
        group(
          'grandMA2 · Layer XML',
          'Open position references and return XYZ edits to the original layer. ' +
            guide('ma2-exchange', 'Layer limits'),
          choice('ma2', 'FolderOpen', 'Choose XML'),
        ) +
        group(
          'grandMA3 · Objects & patch',
          'Open one XML or pair a sequence with its timecode. Review labels and Goto times independently. ' +
            guide('ma-objects', 'Object limits'),
          choice('ma3', 'FolderOpen', 'Object XML') +
            choice('ma-pair', 'FolderOpen', 'Pair XML files') +
            '<input type="file" accept=".xml" multiple id="fe-pair-file" hidden>' +
            btn('importMvr', 'Upload', 'Open MVR', 'Open MVR', 'box'),
        );
      const pairInput = get<HTMLInputElement>('pair-file');
      on('ma-pair', () => pairInput.click());
      pairInput.onchange = () => {
        const files = Array.from(pairInput.files ?? []);
        pairInput.value = '';
        if (files.length) void pair(files);
      };
      on(
        'practice-levels',
        () =>
          void read(
            new File([new Uint8Array(practiceLevels(s))], 'Practice looks.csv', { type: 'text/csv' }),
          ),
      );
      on('ma3', () => pick('.xml'));
      on('ma2', () => pick('.xml'));
      on('asc', () => pick('.asc'));
      if (get('save-asc')) on('save-asc', () => save(s.name + '.asc', saveUsitt(s), 'text/plain'));
      on('eos', () => pick('.csv'));
      on('aug', () => pick('.esf3d,.a3d'));
      on('qlc', () => pick('.qxw'));
      if (get('dimmers')) on('dimmers', () => save(s.name + '.qxw', newQlc(s)));
    } else if (tab === 2) {
      body.innerHTML =
        group(
          '3D fixture plot · GLB',
          'Move individual mounts in Blender. Keep Custom Properties on export to bring back XYZ by fixture. ' +
            guide('fixture-plot-3d', 'Blender guide'),
          choice('mounts-open', 'Upload', 'Review GLB') + choice('mounts', 'Download', 'Save 3D plot'),
        ) +
        group(
          'Editable lighting plan · SVG',
          'Move complete fixture groups in a vector editor. Bring back X and depth by ID. ' +
            guide('svg-plot', 'Editing rules'),
          choice('svg-open', 'Upload', 'Open SVG') + choice('svg', 'Download', 'Save SVG'),
        ) +
        group(
          'CAD & 3D scenery',
          'Import meshes and DXF plans in Set designer. Save the whole set as geometry in metres.',
          btn('buildSet', 'Box', 'Set designer', 'Set designer', 'box') +
            (s.set?.length
              ? choice('glb', 'Download', 'GLB') +
                choice('obj', 'Download', 'OBJ') +
                choice('dxf', 'Download', 'DXF')
              : ''),
        ) +
        group(
          'Resolume · Arena, Avenue & Wire',
          'Link video columns to cues or edit a Wire patch in a copy. ' +
            guide('resolume', 'Deck workflow') + ' · ' + guide('wire-project', 'Wire patches'),
          choice('avc', 'Clapperboard', 'Choose AVC') +
            choice('wire', 'FolderOpen', 'Open Wire patch') +
            choice('vj-demo', 'Clapperboard', 'Plan without a file') +
            choice('vj-csv', 'FolderOpen', 'Open call sheet'),
        ) +
        group(
          'Video wall · OTIO / CMX 3600',
          'Save the cut list with the show. Relink source slots in Wall Studio. ' +
            guide('wall-interchange', 'Timeline guide'),
          btn('wallTrack','Clapperboard','Video wall','Edit the video wall track','box') +
          '<a class="box" href="./walls.html?panel=direct" target="_blank" rel="noopener">Wall Studio ↗</a>',
        ) +
        group(
          'Visual effects · OTIO',
          'Exchange simulated FX edits with an editor that preserves Studio metadata.',
          btn('packages', 'FolderOpen', 'Import edits', 'Import edits', 'box') +
            choice('otio', 'Download', 'Save OTIO'),
        );
      on('avc', () => pick('.avc'));
      on('wire', () => pick('.wire'));
      on('vj-demo', openPlanner);
      on('vj-csv', () => pick('.csv'));
      on('mounts-open', () => pick('.glb', true));
      on('mounts', () => save(s.name + ' · Fixture plot.glb', exportFixturePlot(s), 'model/gltf-binary'));
      on('svg-open', () => pick('.svg'));
      on('svg', () => save(s.name + '.svg', exportSvgPlot(s), 'image/svg+xml'));
      if (s.set?.length) {
        on('glb', () => save(s.name + '.glb', exportGLB(s), 'model/gltf-binary'));
        on('obj', () => save(s.name + '.obj', exportOBJ(s), 'text/plain'));
        on('dxf', () => save(s.name + '.dxf', exportDXF(s), 'application/dxf'));
      }
      on('otio', () => save(s.name + '.fx.otio', exportOtio(s), 'application/json'));
    } else {
      body.innerHTML =
        group(
          'Rendered lighting · FSEQ',
          'Render a show, play channel data on this rig or capture an editable look. ' +
            guide('fseq-rehearsal', 'Sequence guide'),
          choice('frames', 'Play', 'Render show') + choice('fseq', 'FolderOpen', 'Open FSEQ'),
        ) +
        group(
          'Standard MIDI · MID / MIDI',
          'Exchange cue markers with a sequencer. Rehearse a timing change on this show. ' +
            guide('timing-review', 'Timing guide'),
          choice('midi-practice', 'AudioWaveform', 'Practice edit') +
            choice('midi', 'FolderOpen', 'Open MIDI') +
            choice('midi-save', 'Download', 'Save MIDI'),
        ) +
        group(
          'Ableton Live · ALS',
          'Match arrangement locators by cue name or number. Return cue markers to a constant-tempo Live Set. ' +
            guide('ableton-exchange', 'Locator rules'),
          choice('als', 'FolderOpen', 'Choose Live Set'),
        ) +
        group(
          'REAPER · RPP',
          'Exchange cue starts with project markers or build a marker project for the audio team. ' +
            guide('reaper-exchange', 'Marker rules'),
          choice('rpp', 'FolderOpen', 'Open RPP') + choice('rpp-save', 'Download', 'Save RPP'),
        ) +
        group(
          'xLights · XSQ',
          'Use a timing track to move cue starts, or add a new timing track to a sequence. ' +
            guide('xlights-exchange', 'Frame timing'),
          choice('xsq', 'FolderOpen', 'Choose sequence'),
        ) +
        group(
          'Effects & markers',
          'Export preview timing as MIDI markers, CSV, WebVTT or OpenTimelineIO.',
          btn('packages', 'FolderOpen', 'Production exchange', 'Production exchange', 'box'),
        ) +
        group(
          'Max · MAXPAT',
          'Edit saved numbers and patch layout, or exchange routing through Signals. ' +
            guide('max-exchange', 'Patch guide'),
          choice('maxpat', 'FolderOpen', 'Open Max patch') +
            btn('signals', 'AudioWaveform', 'Signals', 'Signals', 'box'),
        ) +
        group(
          'TouchDesigner · Table DAT',
          'Send cue starts, fades and video calls to a visualist. Review returned names and timing. ' +
            guide('touch-native', 'Project guide') +
            ' · ' +
            guide('signals', 'Live signals'),
          choice('td', 'FolderOpen', 'Open TSV or .table') + choice('td-save', 'Download', 'Save cue TSV') +
            choice('td-dat', 'Download', 'Save .table'),
        );
      on('td', () => pick('.tsv,.table'));
      on('td-dat', () => save('oa_cues.table', encodeTouchDat(exportTable(s)).slice(), 'application/octet-stream'));
      on('td-save', () =>
        save(
          s.name + ' - Cues.tsv',
          new Uint8Array(exportTable(s)),
          'text/tab-separated-values;charset=utf-8',
        ),
      );
      on('maxpat', () => pick('.maxpat'));
      on('frames', () => void openFrames());
      on('fseq', () => pick('.fseq'));
      on('midi-practice', practice);
      on('midi', () => pick('.mid,.midi'));
      on('midi-save', () => save(s.name + ' - Cue markers.mid', new Uint8Array(exportMidi(s)), 'audio/midi'));
      on('rpp', () => pick('.rpp'));
      on('rpp-save', () =>
        save(s.name + ' - Cue markers.rpp', new Uint8Array(exportReaper(s)), 'application/octet-stream'),
      );
      on('als', () => pick('.als'));
      on('xsq', () => pick('.xsq'));
    }
  }
  function openPlanner() {
    advance();
    selectTab(2);
    openVideo(planningDeck(s), '');
  }
  function openVideo(video: NonNullable<Review['video']>, filename: string, resume?: () => void, saveCopy = save) {
    videoReview(
      body,
      s,
      video,
      filename,
      resume ?? (() => render(2)),
      (show) => {
        apply(show);
        dialog.close();
      },
      saveCopy,
      notify,
    );
    if (resume) body.querySelector('#vj-back')!.innerHTML = icon('ArrowLeft', 14) + ' Native project';
  }
  function practice() {
    if (s.cues.length < 2) throw Error('Use a show with at least two cues to practice a timing change.');
    const cues = s.cues.map((c, i) => {
      if (!i) return c;
      const room = Math.min(c.time - s.cues[i - 1].time, (s.cues[i + 1]?.time ?? s.duration) - c.time);
      const offset = [0.065, 0.147, -0.084, -0.132, 0.096, -0.043][Math.floor((i - 1) / 3) % 6];
      return { ...c, time: c.time + Math.sign(offset) * Math.min(room / 4, Math.abs(offset)) };
    });
    void read(
      new File([new Uint8Array(exportMidi({ ...s, cues }))], 'Practice timing.mid', { type: 'audio/midi' }),
      true,
    );
  }
  function present(r: Review, f: File, practiceFile = false, domain = 0, resume?:()=>void, saveCopy = save) {
    const ext = extension(f.name);
    if (r.frames) return void openFrames(r.frames);
    if (r.video) {
      selectTab(2);
      return openVideo(r.video, f.name, resume, saveCopy);
    }
    if (r.max) {
      const { surface, tracks } = r.max;
      body.innerHTML = `<div class="fe-review">${back()}<div class="fe-heading"><strong>${esc(r.title)}</strong><small>${esc(f.name)}</small></div><div class="fe-status">${esc(r.info)}</div>
      <div class="fe-notes">${notes(r.warnings)}</div>
      <div class="fe-grid"><table><thead><tr><th>Object category</th><th>Count</th></tr></thead><tbody>${tracks.map((t) => `<tr><td>${esc(t.name)}</td><td>${t.count}</td></tr>`).join('')}</tbody></table></div>
      <div class="fe-actions">${choice('patch-edit','FolderOpen','Edit patch and compare revisions')}</div>
      ${surface === 'stage' ? `<p>Replace the current signal routes in bypass. The patch itself will not run.</p><div class="fe-actions">${choice('signals', 'AudioWaveform', 'Load routes in Signals', true)}</div>` : surface === 'wall' ? '<p>Use Open in Wall Studio Signals to load these wall routes.</p><a href="./walls.html" target="_blank" rel="noopener">Wall Studio ↗</a>' : ''}</div>`;
      on('back', () => render(3));
      on('patch-edit', () => void openProjects([f]));
      if (surface === 'stage')
        on('signals', () => {
          dialog.addEventListener('close', () => next('signals', f), { once: true });
          dialog.close();
        });
      return;
    }
    const index = r.requireMatch ? 0 : (r.tracks?.findIndex((t) => t.count === s.cues.length) ?? -1);
    const tab = r.positions
      ? 2
      : r.timing && !r.paired && ext !== 'xml'
        ? 3
        : r.timing ||
            r.requireMatch ||
            r.domains ||
            ext === 'xml' ||
            ext === 'csv' ||
            ext === 'asc' ||
            ext === 'qxw'
          ? 1
          : 0;
    if (r.positions || r.timing || r.domains || r.requireMatch) selectTab(tab);
    const sections = r.domains;
    const modes = sections
      ? `<div class="fe-domain" role="group" aria-label="Eos data">${sections.map((v, i) => `<button class="box" type="button" id="fe-domain-${i}" aria-pressed="${i === domain}">${v.name}</button>`).join('')}</div>`
      : '';
    const select = r.tracks?.length
      ? `<label class="fe-domain">${r.trackLabel ?? 'Timing track'} <select id="fe-track">${r.tracks.map(({ name, count }, i) => `<option value="${i}" ${i === index ? 'selected' : ''}>${esc(name)} · ${count}</option>`).join('')}</select></label>`
      : '';
    body.innerHTML = `<div class="fe-review">
    <div class="fe-headline">${back()}${modes}${select}${practiceFile ? choice('sample', 'Download', 'Practice MIDI') : ''}</div>
    <div class="fe-heading"><strong>${esc(r.title)}</strong><small>${esc(f.name)}</small><span class="fe-status">${esc(r.info)}</span></div>
  <div id="fe-diff"></div><div class="fe-actions">${r.copy ? choice('copy', 'Download', r.copyLabel!) : ''}${r.timing ? choice('proposed', 'Download', 'Save proposed copy') + choice('assistant', 'Sparkles', 'Edit in Assistant') : ''}${choice('apply', 'Check', r.usitt ? 'Replace with rehearsal show' : r.reference ? 'Open reference rig' : 'Apply to Studio', true)}</div></div>`;
    if(resume) get('back').innerHTML=icon('ArrowLeft',14)+' Native project';
    on('back', resume ?? (() => render(tab)));
    if (practiceFile) on('sample', () => save(f.name, f, 'audio/midi'));
    sections?.forEach((item, i) =>
      on('domain-' + i, () => present({ ...item.review(), domains: sections }, f, false, i, resume, saveCopy)),
    );
    if (r.levels) {
      const { bytes } = r.levels;
      get('apply').parentElement!.remove();
      levelReview(get('diff'), s, r.levels, desk?.cue ?? 0, r.warnings, {
        apply: (next, index) => {
          apply(next, undefined, index);
          dialog.close();
        },
        save: (data) => saveCopy(f.name.slice(0, -4) + ' - Levels.csv', new Uint8Array(data), 'text/csv'),
        send: desk?.send,
        study: () => {
          const study = createEosStudy(bytes);
          present(
            {
              title: 'Eos intensity study',
              info: study.show.fixtures.length + ' disabled dimmers · ' + study.preview.length + ' snapshots',
              reference: study.show,
              warnings: study.warnings,
              usitt: study.preview.map((c) => ({ ...c, fade: 0 })),
              domains: sections,
            },
            f,
            false,
            domain,
            resume,
            saveCopy,
          );
        },
        notify,
      });
      return;
    }
    const track = get<HTMLSelectElement>('track');
    const media = r.reaperWaves?.length ? reaperLinks(get('diff'), r.reaperWaves) : undefined;
    const write = (proposal?: Show) => {
      const bytes = r.copy!(track ? r.tracks![+track.value].name : undefined, proposal);
      saveCopy(
        r.paired
          ? 'Studio pair' + (proposal ? ' - Proposed.zip' : ' - Current.zip')
          : f.name.slice(0, -ext.length - 1) + (proposal ? ' - Proposed.' : ' - Studio copy.') + ext,
        new Uint8Array(media ? media(bytes) : bytes),
      );
    };
    if (r.copy) on('copy', () => write());
    const paint = () => {
      let comparison: Changes | undefined,
        reason = '';
      if (r.compare)
        try {
          comparison = r.compare(track ? r.tracks![+track.value].name : undefined);
        } catch (e) {
          reason = message(e);
        }
      if (r.copy && r.requireMatch) get<HTMLButtonElement>('copy').disabled = !comparison;
      const ok = get<HTMLButtonElement>('apply');
      if (r.positions && comparison) {
        positionReview(get('diff'), s, comparison, ok, {
          apply: (next) => {
            apply(next);
            dialog.close();
          },
          send: desk?.send,
          notify,
          save: (next) => save(s.name + ' · Proposed.zip', productionZip(next), 'application/zip'),
        });
        return;
      }
      if (r.timing) {
        const proposed = get<HTMLButtonElement>('proposed'),
          assistant = get<HTMLButtonElement>('assistant');
        proposed.hidden = assistant.hidden = true;
        if (comparison) {
          ok.hidden = false;
          get('diff').innerHTML =
            `<div class="fe-notes">${notes([...r.warnings, ...comparison.warnings])}</div>`;
          const extra = s.cues.length - comparison.rows;
          const scope = r.table
            ? 'Copies keep all custom columns.'
            : r.paired
              ? 'Both XML copies use the chosen names and times.'
              : ext === 'xml'
                ? 'Only matched Goto events transfer.'
                : ext === 'xsq'
                  ? 'Copies add a full timing track.'
                  : `Copies use all ${s.cues.length} cues.` +
                    (extra ? ` Adds ${extra} missing ${ext === 'als' ? 'locators' : 'markers'}.` : '');
          const hint = document.createElement('small');
          hint.textContent = scope + ' Unchecked cues keep Studio times.';
          get('copy').textContent = r.paired
            ? 'Save current pair'
            : r.table
              ? 'Save current cue table'
              : 'Save current Studio times';
          get('copy').title = r.copyLabel + ' · ignores unapplied edits';
          timingReview(
            get('diff'),
            s,
            comparison,
            (edited, steps) => {
              ok.disabled = !edited;
              proposed.hidden = !edited;
              assistant.hidden = !desk || !edited || !steps;
              on('apply', () => {
                if (edited) {
                  apply(edited);
                  dialog.close();
                }
              });
              on('proposed', () => {
                if (edited) write(edited);
              });
              on('assistant', () => {
                if (steps) desk?.send(steps);
              });
            },
            r.table ? 'table' : r.paired,
          );
          get('diff').append(hint);
          return;
        }
        get('copy').textContent = r.copyLabel!;
      }
      const data =
        comparison?.preview.map((row) => [
          row.number,
          row.name,
          row.before,
          row.after,
          row.profile ?? '',
          row.type ?? '',
        ]) ??
        r.usitt?.map((row) => [row.number, row.name, +row.fade.toFixed(3), row.lit]) ??
        r.inventory?.map((row) => [row.number, row.name, row.address, row.type, row.width ?? '']) ??
        [];
      const columns = comparison
        ? [
            '#',
            'Name',
            'Studio',
            'File',
            ...(comparison.preview[0]?.profile ? ['Studio profile', 'File profile'] : []),
          ]
        : r.usitt
          ? ['Cue', 'Name', 'Fade + delay · s', 'Lit channels']
          : ['#', 'Name', 'File', 'Type', 'Slots'];
      const label = comparison ? `${comparison.rows} matched · ${comparison.changed} changed` : reason;
      get('diff').innerHTML =
        `<div class="fe-notes">${notes([...r.warnings, ...(comparison?.warnings ?? [])])}</div>
   ${label ? `<strong class="${reason ? 'fe-error' : 'fe-status'}">${esc(label)}</strong>` : ''}
   ${data.length ? `<div class="fe-grid"><table><thead><tr>${columns.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody id="fe-page"></tbody></table></div><div class="fe-pages"><button type="button" id="fe-prev">Previous</button><small id="fe-range"></small><button type="button" id="fe-next">Next</button></div>` : ''}`;
      if (data.length) {
        let page = 0;
        if (comparison) data.sort((a, b) => Number(b[2] !== b[3]) - Number(a[2] !== a[3]));
        const display = () => {
          const end = Math.min(page + 50, data.length);
          get('page').innerHTML = data
            .slice(page, end)
            .map(
              (row) =>
                `<tr class="${comparison && row[2] !== row[3] ? 'fe-change' : ''}">${row
                  .slice(0, columns.length)
                  .map((v) => `<td>${esc(v)}</td>`)
                  .join('')}</tr>`,
            )
            .join('');
          get('range').textContent = `${page + 1}–${end} of ${data.length}`;
          get<HTMLButtonElement>('prev').disabled = !page;
          get<HTMLButtonElement>('next').disabled = end >= data.length;
          get('page').closest('.fe-grid')!.scrollTop = 0;
        };
        on('prev', () => {
          page -= 50;
          display();
        });
        on('next', () => {
          page += 50;
          display();
        });
        display();
      }
      ok.disabled = !r.reference && !comparison?.changed;
      ok.hidden = !comparison && !r.reference;
      if (r.copy && r.inventory && r.compare) get<HTMLButtonElement>('copy').disabled = !comparison;
      on('apply', () => {
        if (r.reference) apply(r.reference, r.usitt ? 'stack' : 'reference');
        else if (comparison?.changed) apply(comparison.show);
        dialog.close();
      });
    };
    if (track)
      track.onchange = () => {
        notify();
        paint();
      };
    paint();
  }
  async function pair(files: File[]) {
    const number = advance();
    selectTab(1);
    notify();
    body.innerHTML = '<p>Reading sequence and timecode…</p>';
    try {
      const review = await inspectPair(s, files);
      if (!active() || number !== generation) return;
      present(review, new File([], files.map((f) => f.name).join(' + ')));
    } catch (e) {
      if (active() && number === generation) {
        render(1);
        notify(message(e), true);
      }
    }
  }
  async function openProjects(files: File[], preferred?: ProjectKind | null, revision?: File) {
    const number = advance();
    find(true);
    nativeGeneration = number;
    const current = () => active() && number === generation;
    selectTab(targets.length);
    notify();
    if (native) return native(files, preferred, revision);
    body.textContent = 'Opening native projects…';
    try {
      const { nativePanel } = await import('./nativePanel');
      if (!current()) return;
      native = nativePanel(body, s, files, {
        preferred: preferred ?? undefined, revision,
        active: () => active() && nativeGeneration === generation,
        back: () => {
          render(lastFormat);
          get('native').focus();
        },
        review: (file, resume) => {
          if (extension(file.name) === 'mvr') return void read(file);
          const reviewGeneration = generation;
          const reviewing = () => active() && reviewGeneration === generation;
          find(false);
          body.textContent = 'Reviewing export…';
          void inspectExchange(s, file).then(r => {
            if (!reviewing()) return;
            if (typeof r === 'string') throw Error('Select a supported export.');
            let lastCopy: File | undefined;
            const capture: typeof save = (name, data, mime) => {
              save(name, data, mime);
              // A call sheet or production ZIP is never a revised composition.
              if (extension(name) === extension(file.name))
                lastCopy = new File([data], name, { type: mime });
            };
            present(r, file, false, 0, () => {
              find(true);
              selectTab(targets.length);
              notify();
              resume(lastCopy);
            }, capture);
          }).catch(e => {
            if (!reviewing()) return;
            find(true);
            resume();
            notify(message(e), true);
          });
        },
      });
    } catch (e) {
      if (current()) {
        render(lastFormat);
        notify(message(e), true);
      }
    }
  }
  function acceptFiles(files: File[], plot = false) {
    if (!plot && files.some(f=>/\.(show|vwx|esf|toe|wire|native\.zip)$/i.test(f.name) ||
        (files.length>1 && /\.esf3d$/i.test(f.name)))) void openProjects(files);
    else if (files.length === 1) void read(files[0], false, plot);
    else if (files.length === 2 && files.every((f) => extension(f.name) === 'xml')) void pair(files);
    else if (files.length) notify('Choose one file or a grandMA3 sequence and timecode XML pair.', true);
  }
  async function read(f: File, practiceFile = false, plot = false) {
    const number = advance();
    selectTab(-1);
    notify();
    body.innerHTML = '<p>Reading file…</p>';
    try {
      const r = await inspectExchange(s, f);
      if (!active() || number !== generation) return;
      if (plot && (extension(f.name) !== 'glb' || typeof r === 'string' || !r.positions))
        throw Error(
          'Choose a Studio fixture GLB. Keep the stage reference and enable Custom Properties when exporting in Blender.',
        );
      if (typeof r !== 'string') {
        // Keep the exact bytes of the last saved copy, including custom timing,
        // WAV relinks and clip edits. Preparing again would discard those edits.
        const kind = projectKindFor(f.name);
        if (!kind || !['als', 'xsq', 'qxw', 'rpp', 'esf3d', 'avc'].includes(kind))
          return present(r, f, practiceFile);
        let copy: File | undefined;
        const capture: typeof save = (name, data, mime) => {
          save(name, data, mime);
          if (extension(name) === kind) {
            copy = new File([data], name, { type: mime });
            const link = get('handoff');
            if (link) link.textContent = 'Check saved copy';
          }
        };
        present(r, f, practiceFile, 0, undefined, capture);
        const head = body.querySelector('.fe-headline, .vj-head');
        if (head) {
          head.insertAdjacentHTML('beforeend', choice('handoff','Repeat2','Native review'));
          on('handoff', () => void openProjects([f], kind, copy));
        }
        return;
      }
      if (r === 'csv') {
        const fixtures = importCsv(await f.text());
        if (!active() || number !== generation) return;
        const draft = validateShow(mergeRig(s, fixtures));
        body.innerHTML = group(
          'Studio patch CSV',
          `Replace the current rig with ${fixtures.length} fixtures. Cue references to missing fixtures will be removed.`,
          choice('apply', 'Check', 'Replace rig', true),
        );
        on('apply', () => {
          apply(draft);
          dialog.close();
        });
        return;
      }
      dialog.addEventListener('close', () => next(r, f), { once: true });
      dialog.close();
    } catch (e) {
      if (!active() || number !== generation) return;
      if (!plot && extension(f.name) === 'maxpat') return openProjects([f]);
      body.innerHTML = `<div class="fe-review">${back()}<strong>${esc(f.name)}</strong><p class="fe-error" role="alert">${esc(message(e))}</p></div>`;
      on('back', () => render(plot ? 2 : 0));
    }
  }
  let requirePlot = false;
  const pick = (accept = fileTypes, plot = false) => {
    requirePlot = plot;
    file.accept = accept;
    file.click();
  };
  file.onchange = () => {
    const files = Array.from(file.files ?? []);
    file.value = '';
    acceptFiles(files, requirePlot);
    requirePlot = false;
  };
  on('pick', () => pick());
  on('native', () => void openProjects([]));
  on('zip', () => save(s.name + '.production.zip', productionZip(s), 'application/zip'));
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-fe-tab]'))
    b.onclick = () => render(+b.dataset.feTab!);
  root.ondragover = (e) => {
    e.preventDefault();
    root.classList.add('fe-drag');
  };
  root.ondragleave = (e) => {
    if (!root.contains(e.relatedTarget as Node)) root.classList.remove('fe-drag');
  };
  root.ondrop = (e) => {
    e.preventDefault();
    root.classList.remove('fe-drag');
    acceptFiles(Array.from(e.dataTransfer?.files ?? []));
  };
  if (initial === 'native') void openProjects([]);
  else if (initial && typeof initial === 'object' && 'wallAt' in initial) void openFrames(undefined,initial.wallAt);
  else if (initial && typeof initial === 'object' && 'native' in initial)
    void openProjects([], projectKindFor(initial.native));
  else if (initial && typeof initial === 'object' && 'search' in initial) {
    render(0);
    find(true, initial.search);
  } else if (initial === 'design') render(2);
  else if (initial === 'bodies') {
    render(0);
    get('inspect').click();
  } else if (initial === 'video') openPlanner();
  else if (initial === 'timing') {
    render(3);
    get('midi-practice').click();
  } else if (initial === 'levels') {
    render(1);
    get('practice-levels').click();
  } else if (initial === 'frames') void openFrames();
  else if (initial) acceptFiles([initial]);
  else render(0);
}
