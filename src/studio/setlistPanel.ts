import { SYNTH_STUDY } from './nightfall';
import { cueDuration } from './transition';
import { connectionLabel } from './modelConnection';
import { openArc } from './arcPanel';
import { visibleColors } from './arcColor';
import { equalTreatment } from './arcPlan';
import { arcStyles, type ArcStyle } from './arcDesign';
import { buildArcBatch } from './arcBatch';
import { isLauncher, StudioAudio } from './audio';
import { cameraAngles } from './gpu/camera';
import { clock, dialog, download, esc, icon, opts, pad, type Icon } from './ui';
import { clamp, cueAt, validateShow, type Show } from './model';
import { buildPatch } from './patch';
import { openPatchStudio } from './patchPanel';
import { checkPatchSource, sharePatch } from './patchSync';
import { preflight } from './preflight';
import { readBundle, importBundle } from './bundle';
import { styles, type Style } from './score';
import { lead } from './paletteDesk';
import { cancellable, scoreFile } from './setlistScore';
import { buildSetPlan, suggestSetPlan, reviewSetChanges } from './setlistPlan';
import { alignSetRig } from './setRig';
import { reviewSetTour, type SetTourReview } from './tourSet';
import { stories, storySteps } from './setStories';
import { writeSet } from './setlistStore';
import {
  createSetItem,
  serializeSet,
  setCsv,
  parseSet,
  validateSet,
  maxSetBytes,
  type SetItem,
  type SetList,
} from './setlist';
import {
  attached,
  filesForSet,
  fileKey,
  reference,
  retainSetFiles,
  setCompatibility,
  prepareItem,
} from './setRun';
import { planRelink } from './audioIdentity';
import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { checkSet, checkText, type SetCheck } from './setlistCheck';
import './setlist.css';

export type ListHost = {
  key?: string;
  base: Show;
  current: () => SetItem;
  save: (list: SetList, index: number) => void;
  start: (list: SetList, index: number, player: StudioAudio, run: boolean, replayTakes: boolean) => void;
};
const button = (key: string, label: string, sym?: Icon, cls = '', hint = label) =>
  `<button type="button" class="${cls}" data-sl="${esc(key)}" title="${esc(hint)}" aria-label="${esc(hint)}">${sym ? icon(sym, 15) : ''}${esc(label)}</button>`;
const lookup = (k: string) => dialog.querySelector<HTMLInputElement>('#sl-' + k)!;
const cmd = (k: string) => dialog.querySelector<HTMLButtonElement>('[data-sl="' + k + '"]')!;
const parts = (s: Show) => s.cues.map((c) => visibleColors(c, c.layers[lead(c)]));
const source = (it: SetItem) =>
  it.audio === 'demo'
    ? SYNTH_STUDY
    : it.audio === 'clock'
      ? 'Show clock'
      : attached(it)
        ? 'Music file'
        : 'Relink audio';
const runningTime = (s: SetList) => s.items.reduce((n, x) => n + (x.skip ? 0 : x.show.duration), 0);
const times = (seconds: number) =>
  seconds < 3600 ? clock(seconds) : Math.floor(seconds / 3600) + ':' + clock(seconds % 3600);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
function drops(s: Show) {
  return s.cues.flatMap((c, i) => (/^(Drop|Climax)\b/.test(c.notes) ? [i] : []));
}

export function openSetlist(h: ListHost, original: SetList, start = 0) {
  let list = original,
    index = clamp(start, 0, Math.max(0, list.items.length - 1));
  let plan:
      | (ReturnType<typeof buildSetPlan> & {
          transfer?: SetTourReview;
          refined?: boolean;
          unchanged?: boolean;
        })
      | undefined,
    proposed = true;
  let reviewing = 0;
  let arcStyle: ArcStyle = 'festival';
  let report: SetCheck | undefined;
  let rigSource = -1;
  const scoreBase = () => list.items[rigSource]?.show ?? h.base;
  let tab: 'song' | 'score' | 'ai' | 'checks' = list.items.length ? 'song' : 'score';
  let style: Style | 'varied' = 'prism',
    fx = true,
    desk = false;
  let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let age = 0,
    stamp = 0,
    paint = 0,
    camera = '5',
    prior = -1;
  let audio: StudioAudio | undefined;
  let job: AbortController | undefined;
  let steps = '',
    brief = '',
    saveVersion = 0;
  let dragging = -1;
  const undo: { list: SetList; index: number }[] = [],
    redo: typeof undo = [];
  const visible = () => (proposed && plan ? plan.list : list);
  const selected = () => visible().items[index];
  // Approval belongs to these exact shows in this dialog. Neither a file
  // nor a history entry can opt into playing a newly introduced take.
  let replayTakes = false;
  function replaceList(next: SetList) {
    if (replayTakes) {
      const approved = new Set(list.items.map((it) => it.show));
      const recorded = next.items.filter((it) => it.show.take?.length);
      replayTakes = recorded.length > 0 && recorded.every((it) => approved.has(it.show));
    }
    list = next;
  }
  const previewTake = () => replayTakes && !plan && !!selected()?.show.take?.length;
  const show = () => selected()?.show ?? h.base;
  const total = () => show().duration;
  function savedIndex() {
    if (!plan) return index;
    const id = selected()?.id;
    const saved = list.items.findIndex((item) => item.id === id);
    return saved >= 0 ? saved : clamp(index, 0, Math.max(0, list.items.length - 1));
  }
  const state = () => ({ list, index: savedIndex() });
  const q = lookup;
  const launch = isLauncher();
  const stopDeck = () => {
    audio?.dispose();
    audio = undefined;
  };
  function reset(focusDrop = true) {
    stopDeck();
    const s = show();
    const peak = focusDrop ? drops(s)[0] : undefined;
    age = peak === undefined ? 0 : Math.min(s.duration - 0.01, s.cues[peak].time + 0.85);
    stamp = paint = 0;
    prior = -1;
  }
  reset();
  dialog.className = 'sl-dialog';
  dialog.setAttribute('aria-label', 'Set list');
  document.body.classList.add('sl-open');
  dialog.innerHTML = `
 <div class="sl-title"><h2>${icon('ListMusic', 19)}Set list</h2><input id="sl-title" maxlength="256" aria-label="Set name">
 <span id="sl-saved">Local set</span>
 <div class="sl-buttons">${button('undo', '', 'Undo2', '', 'Undo set list edit')}${button('redo', '', 'Redo2', '', 'Redo set list edit')}</div>
 <div class="sl-buttons sl-right">${button('import', 'Open', 'FolderOpen', 'sl-label', 'Open a set list file')}${button('export', 'Save', 'Download', 'sl-label', 'Download set list JSON')}${button('csv', 'Run sheet', 'FileText', 'sl-label', 'Download crew run sheet CSV')}${button('close', '', 'X', '', 'Close set list')}</div></div>
 <div class="sl-bank">
  <div class="sl-heading"><div><h3>Running order</h3><small id="sl-total"></small></div>${button('add', 'Current', 'Plus', 'box', 'Add a copy of the current Studio show')}</div>
  <div id="sl-songs"></div>
  <div class="sl-add">${button('score', 'Score music', 'Sparkles', 'box')}${button('addShows', 'Add shows', 'Upload', 'box', 'Add Studio shows or production ZIPs')}
  ${button('transfer', 'Rig map', 'Layers', 'box', 'Rig map · Review a saved Tour-map.json across enabled songs')}</div>
 </div>
 <div class="sl-view"><span id="sl-title-song"></span>${button('arc', 'Song arc', 'ChartSpline', 'box', 'Edit this song’s arc')}<select id="sl-camera" aria-label="Preview camera">${opts({ ...Object.fromEntries(cameraAngles.map((x, i) => [i, x.name])), pixels: 'Pixels', plan: 'Plan' }, camera)}</select></div>
 <div class="sl-stage"><div class="sl-chip" id="sl-caption"></div><div id="sl-view-tag"></div></div>
 <div class="sl-time">
  <div class="sl-play">${button('play', '', 'Play', '', 'Play or pause preview')}<b id="sl-now"></b><input type="range" step=".001" min="0" max="1" id="sl-seek" aria-label="Preview position"><span id="sl-duration"></span>${button('listen', '', 'Volume2', 'box', 'Listen to this track')}</div>
  <div id="sl-ribbon"></div><div id="sl-drops"></div>
 </div>
 <div class="sl-mobile">${button('bank', 'Order')}${button('details', 'Song')}${button('score', 'Music')}${button('ai', 'Assistant')}${button('checks', 'Check')}</div>
 <div class="sl-side"><div class="sl-tabs">${button('details', 'Song')}${button('score', 'Music')}${button('ai', 'Assistant', 'Sparkles')}${button('checks', 'Check')}</div><div id="sl-inspect"></div></div>
 <div class="sl-foot"><span id="sl-note" role="status"></span>${button('cancel', 'Cancel', 'X', 'box')}${button('studio', 'Edit in Studio', 'PencilRuler', 'box', 'Open this song in the project, paused')}${button('run', 'Load in Live', 'Radio', 'primary', 'Load the set paused, starting from the selected song')}</div>
 <input type="file" id="sl-picker" hidden>
 `;
  const active = () => dialog.open && dialog.classList.contains('sl-dialog') && q('title') === titleInput;
  const titleInput = q('title');
  const note = (value: string, err = false) => {
    if (!active()) return;
    q('note').textContent = value;
    q('note').classList.toggle('sl-warning', err);
    q('note').title = value;
  };
  const warn = (e: unknown) => note(message(e), true);
  function pane(bank = false) {
    dialog.dataset.sl = bank ? 'bank' : 'editor';
  }
  function buttons() {
    const it = selected();
    for (const key of [
      'export',
      'csv',
      'undo',
      'redo',
      'studio',
      'run',
      'add',
      'addShows',
      'score',
      'import',
    ]) {
      cmd(key).disabled =
        !!job ||
        !!plan ||
        (key === 'undo' && !undo.length) ||
        (key === 'redo' && !redo.length) ||
        (['studio', 'run', 'csv'].includes(key) && !it) ||
        (key === 'run' && !!it?.skip);
    }
    q('title').disabled = !!plan || !!job;
    cmd('transfer').disabled = !!plan || !!job || !list.items.some((item) => !item.skip);
    cmd('cancel').hidden = !job;
    cmd('arc').disabled = !!job || !!plan?.transfer || !it || (!!plan && !proposed);
    cmd('arc').title =
      plan && !proposed
        ? 'Switch to Proposed to edit this song'
        : plan
          ? 'Refine this song in the draft'
          : 'Edit this song in the set';
    cmd('listen').disabled =
      !!job || !!plan?.transfer || !it || it.audio === 'clock' || (it.audio === 'file' && !attached(it));
    cmd('listen').innerHTML = icon(audio && !audio.muted ? 'VolumeX' : 'Volume2', 16);
    cmd('listen').title = audio && !audio.muted ? 'Mute preview' : 'Listen to this track';
    cmd('play').innerHTML = icon(playing ? 'Pause' : 'Play', 15);
    for (const b of dialog.querySelectorAll<HTMLButtonElement>('.sl-tabs button,.sl-mobile button')) {
      b.setAttribute(
        'aria-pressed',
        String(
          b.dataset.sl ===
            (dialog.dataset.sl === 'bank' && b.closest('.sl-mobile')
              ? 'bank'
              : tab === 'song'
                ? 'details'
                : tab),
        ),
      );
      b.disabled =
        !!job ||
        (!!plan && ['score', 'details', 'checks'].includes(b.dataset.sl!)) ||
        (!!plan?.transfer && b.dataset.sl === 'ai');
    }
    if (plan && cmd('apply')) {
      cmd('apply').disabled = !!plan.unchanged;
      if (plan.refined) {
        cmd('revisePlan').disabled = !proposed;
        if (launch) cmd('reviseAI').disabled = !proposed;
      }
    }
    const toggle = cmd('takes');
    if (toggle) {
      toggle.disabled = !!job || !!plan;
      toggle.setAttribute('aria-pressed', String(replayTakes));
      toggle.textContent = replayTakes ? 'Replay takes · On' : 'Replay takes · Off';
      toggle.classList.toggle('primary', replayTakes);
    }
    q('view-tag').textContent = plan
      ? proposed
        ? 'Proposed'
        : 'Original'
      : replayTakes
        ? previewTake()
          ? 'Preview · Take replay'
          : 'Preview · No take'
        : audio
          ? 'Monitor'
          : selected()?.audio === 'file'
            ? 'Timing preview · use speaker for audio'
            : 'Preview';
  }
  function songs(reveal = false) {
    const v = visible();
    q('title').value = v.name;
    const enabled = v.items.filter((i) => !i.skip);
    q('total').textContent = enabled.length + ' of ' + v.items.length + ' songs · ' + times(runningTime(v));
    let elapsed = 0;
    const box = q('songs'),
      scroll = box.scrollTop;
    box.innerHTML =
      v.items
        .map((it, i) => {
          const start = elapsed;
          if (!it.skip) elapsed += it.show.duration;
          const colors = parts(it.show);
          const palette = colors[drops(it.show)[0] ?? 0];
          return `<button type="button" data-sl="song:${i}" data-song="${i}" draggable="${!job && !plan}" aria-pressed="${i === index}" class="${it.skip ? 'skipped' : ''}">
     <span class="sl-index">${pad(i + 1)}</span>
     <i style="background:linear-gradient(150deg,${palette.join(',')})"></i>
     <div><b>${esc(it.name)}</b><small class="${it.audio === 'file' && !attached(it) ? 'sl-warning' : ''}">${it.skip ? 'Skipped' : times(start) + ' · ' + source(it)}</small></div>
     <div class="sl-length"><b>${times(it.show.duration)}</b><small>${it.skip ? '' : it.end === 'next' ? 'Next ↗' : 'Hold'}</small></div>
   </button>`;
        })
        .join('') ||
      `<div class="sl-blank">${icon('ListMusic', 30)}<strong>Build a set</strong><p>Add your current show, bring in saved shows or score several music files.</p>${button('add', 'Add current show', 'Plus', 'box')}</div>`;
    box.scrollTop = scroll;
    if (reveal) box.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }
  function timeline() {
    const s = show(),
      it = selected(),
      colors = parts(s);
    q('title-song').textContent = it ? pad(index + 1) + '   /   ' + it.name : 'Studio rig';
    q('duration').textContent = times(total());
    q('ribbon').innerHTML = s.cues
      .map(
        (c, i) =>
          `<button type="button" data-sl="cue:${i}" style="flex:${(s.cues[i + 1]?.time ?? s.duration) - c.time};--song:${colors[i][1]};--edge:${colors[i][0]}" title="${clock(c.time, true)} · ${esc(c.name)}" aria-label="Cue ${i + 1} ${esc(c.name)}">${esc(c.name)}</button>`,
      )
      .join('');
    const peaks = drops(s);
    q('drops').innerHTML =
      `<small>${s.cues.length} cues · ${Number(s.bpm.toFixed(1))} BPM</small>${peaks.map((n, i) => button('cue:' + n, (s.cues[n].notes.startsWith('Climax') ? 'Climax' : 'Drop ' + (i + 1)) + ' · ' + clock(s.cues[n].time), 'Zap', 'box')).join('')}`;
    prior = -1;
  }
  let checkList: SetList | undefined,
    issue = '';
  function inspect() {
    // The inspector is replaced even for a simple cue comparison. Preserve
    // unsubmitted work across navigation in the same combined proposal.
    const pending = q('additions')?.value ?? '';
    const question = q('revise-brief')?.value ?? '';
    const revising = dialog.querySelector<HTMLDetailsElement>('.sl-revisions')?.open;

    const it = selected(),
      s = show();
    if (plan?.transfer) {
      const t = plan.transfer;
      q('inspect').innerHTML = `<div id="sl-transfer" class="sl-group">
        <h3>Review rig map</h3>
        <strong>${esc(t.destination)}</strong>
        <small>${t.enabled} enabled · ${t.skipped} skipped · ${t.cues} cues · ${t.playbacks} playbacks</small>
        <div class="sl-row">${button('before', 'Original', undefined, !proposed ? 'box' : '')}${button('after', 'Proposed', undefined, proposed ? 'box' : '')}</div>
        <small>${it?.skip ? 'Skipped song · original rig retained.' : 'Song ' + pad(index + 1) + ' · ' + s.fixtures.length + ' fixtures in preview.'} Select another song to compare.</small>
        <div class="sl-map-counts"><b>${t.matched} / ${t.sources}</b> source fixtures matched
        <b>${t.assigned} / ${t.fixtures}</b> destination fixtures assigned
        <b>${t.emptyLayers}</b> layers without targets
        <b>${t.lostFocus}</b> recorded positions removed</div>
        <small>${t.selection === 'fixtures' ? 'Layer selections are locked to mapped fixtures.' : 'Dynamic groups can include fixtures outside the map.'}
        ${t.aim === 'clear' ? 'Recorded angles will be cleared.' : 'Only unchanged fixtures and mounts keep recorded angles.'}</small>
        ${
          t.warnings.length
            ? `<details open><summary class="sl-warning">${t.warnings.length} to review</summary>
        <ul id="sl-review">${t.warnings.map((w) => '<li>' + esc(w) + '</li>').join('')}</ul></details>`
            : '<small class="sl-ready">Enabled songs share a valid patch.</small>'
        }
        <small>Skipped songs keep their original rigs. Music, timing and order stay unchanged. Check focus and routing before connecting.</small>
        <div class="sl-row sl-apply">${button('apply', 'Apply rig map', 'Check', 'primary')}${button('discard', 'Discard')}</div>
      </div>`;
      return;
    }
    if (checkList !== list) {
      checkList = list;
      issue = setCompatibility(list);
    }
    if (tab === 'song') {
      if (!it) {
        q('inspect').innerHTML = '<p>Choose an item on the left, or add a song.</p>';
        return;
      }
      const flags = preflight(s, buildPatch(s.fixtures)).filter((c) => c.severity !== 'info');
      q('inspect').innerHTML = `<div class="sl-group">
     <div class="sl-row"><h3>Song ${pad(index + 1)}</h3><div class="sl-right sl-buttons">
     ${button('up', '', 'ArrowUp', '', 'Move earlier')}${button('down', '', 'ArrowDown', '', 'Move later')}${button('duplicate', '', 'Copy', '', 'Duplicate song')}${button('remove', '', 'Trash2', '', 'Remove song')}</div></div>
     <label>Name<input id="sl-name" maxlength="256" value="${esc(it.name)}"></label>
     <div class="sl-pair"><label>At the end<select id="sl-end">${opts({ hold: 'Hold last cue', next: 'Auto next' }, it.end)}</select></label>
     <label>In set<select id="sl-skip">${opts({ yes: 'Play', no: 'Skip' }, it.skip ? 'no' : 'yes')}</select></label></div>
     ${
       list.items.some((song) => song.show.take?.length)
         ? `${button('takes', 'Replay takes', undefined, 'box', 'Replay recorded playback takes in preview and Live for this set')}
     <small>${s.take?.length ? s.take.length + ' recorded actions' : 'No take on this song'} · Preview and Live, this session only. Stop or Esc returns to manual playbacks.</small>`
         : ''
     }
     <label>Operator notes<textarea id="sl-notes" rows="3" maxlength="4000" placeholder="Call, pickup or changeover…">${esc(it.notes)}</textarea></label></div>
     <div class="sl-group"><h3>Audio</h3>
     <label>Source<select id="sl-source">${opts({ demo: SYNTH_STUDY + ' · 2:00', clock: 'Show clock · silent', file: 'Local music file' }, it.audio)}</select></label>
     ${
       it.audio === 'file'
         ? `<small class="${attached(it) ? '' : 'sl-warning'}">${esc(it.file?.name ?? 'No file')} · ${attached(it) ? 'Ready' : 'Missing'}</small><div class="sl-row">${button('link', 'Link file', 'Music2', 'box')}${button('relink', 'Relink all', 'FolderOpen', 'box')}</div>
      <label>Beat offset (s)<input id="sl-offset" type="number" min="0" max="1.5" step="any" value="${it.offset}"></label>`
         : '<small>File audio stays on this device. Relink after a reload.</small>'
     }
     </div><div class="sl-group"><h3>Show checks</h3>
     <small>${s.fixtures.length} fixtures · ${s.executors?.length ?? 0} playbacks · ${s.effects?.length ?? 0} FX</small>
     <small class="${issue ? 'sl-warning' : 'sl-ready'}">${issue ? esc(issue) + ' Set runs in preview only.' : 'Set shares one patch.'}</small>
     ${flags.length ? `<details><summary>${flags.length} checks to review</summary>${flags.map((f) => `<p><strong>${esc(f.title)}</strong><br>${esc(f.detail)}</p>`).join('')}</details>` : ''}
     ${button('update', 'Replace with Studio show', 'Repeat2', 'box', 'Update this entry from the current project, including audio choice')}</div>`;
      cmd('up').disabled = index === 0;
      cmd('down').disabled = index === list.items.length - 1;
    } else if (tab === 'checks') {
      const enabled = list.items.filter((item) => !item.skip);
      const first = enabled[0];
      q('inspect').innerHTML = `<div class="sl-group"><h3>Full set check</h3>
      <small>Check every enabled song’s patch and cues. Load each linked recording silently to check its length.</small>
      ${button('checkAll', report ? 'Check again' : 'Check all songs', 'Check', 'primary')}
      ${
        first
          ? `${button('patchStudio', 'Patch Studio', 'Cable', 'box', 'Patch Studio · Edit the shared rig for enabled songs')}
      <small>Use <b>${esc(first.name)}</b> as the reference for ${enabled.length} enabled ${enabled.length === 1 ? 'song' : 'songs'}. Skipped songs keep their own patch.</small>`
          : ''
      }
      <small id="sl-progress" role="status"></small>
      ${
        report
          ? `<strong id="sl-summary" class="${report.errors ? 'sl-warning' : 'sl-ready'}">${report.errors} ${report.errors === 1 ? 'error' : 'errors'} · ${report.reviews} to review</strong>
      <small>${report.songs.length} checked · ${list.items.length - report.songs.length} skipped</small>
      ${report.issue ? `<small class="sl-warning">${esc(report.issue)} Preview only.</small>` : ''}
      ${report.issue.includes('fixture IDs') ? button('align', 'Match fixture IDs', 'Layers', 'box', 'Match identical fixtures to the first enabled song') : ''}
      ${button('checkSave', 'Save report', 'Download', 'box')}
      ${report.songs
        .map(
          ({
            index: i,
            items,
          }) => `<details class="sl-report" ${items.some((x) => x.severity === 'error') ? 'open' : ''}>
      <summary><b>${pad(i + 1)} · ${esc(list.items[i].name)}</b><small>${items.some((x) => x.severity === 'error') ? 'Error · ' : ''}${items.length ? items.length + ' to check' : 'Clear'}</small></summary>
      ${items.map((x) => `<p><b class="${x.severity === 'error' ? 'sl-warning' : ''}">${esc(x.title)}</b><br>${esc(x.detail)}</p>${x.cueIndex !== undefined ? button('goCheck:' + i + ':' + x.cueIndex, 'Preview cue ' + (x.cueIndex + 1), 'Eye', 'box') : ''}`).join('')}
      ${button('song:' + i, 'Open song', 'ArrowRight', 'box')}</details>`,
        )
        .join('')}`
          : ''
      }
      <small>Verify physical routing separately before connecting output.</small></div>`;
    } else if (tab === 'score') {
      const base = scoreBase();
      const sources = list.items.map((it, i) => [String(i), pad(i + 1) + ' · ' + it.name]);
      q('inspect').innerHTML = `<div class="sl-group"><h3>Score music files</h3>
     <small>Analyze each track locally. Studio builds a separate show from its beats, drops and musical sections.</small>
     <label>Rig and playbacks<select id="sl-base"><option value="-1">Studio · ${esc(h.base.name)}</option>${opts(Object.fromEntries(sources), rigSource)}</select></label>
     <small>${base.fixtures.length} fixtures · ${base.library?.length ?? 0} stored palettes · ${base.executors?.length ?? 0} playbacks</small>
     <label>Lighting direction<select id="sl-style">${opts({ varied: 'Rotate styles', ...styles }, style)}</select></label>
     <label class="sl-choice"><input type="checkbox" id="sl-fx" ${fx ? 'checked' : ''}>Score visual effects</label>
     <label class="sl-choice"><input type="checkbox" id="sl-desk" ${desk ? 'checked' : ''}>Build a playback page</label>
     ${button('music', 'Choose music files', 'AudioLines', 'primary')}
     <small id="sl-progress" role="status"></small></div>
     <div class="sl-group"><h3>Already programmed?</h3>${button('addShows', 'Add show files', 'Upload', 'box')}${button('relink', 'Relink music files', 'FolderOpen', 'box')}
     <small>Add .show.json or .production.zip files. Music stays local and needs relinking after reopening.</small></div>`;
    } else {
      q('inspect').innerHTML = `<div class="sl-group"><h3>Set assistant</h3>
    ${launch && !plan ? `<label>AI direction · ${esc(connectionLabel())}<textarea rows="3" id="sl-brief" maxlength="1600" placeholder="Score each song. Save rainbow for the biggest climax. Keep the opening dark and still.">${esc(brief)}</textarea></label>${button('ask', 'Draft commands', 'Sparkles', 'box', 'Draft editable set commands with AI')}` : ''}
    ${launch && plan && brief ? `<small>${esc(brief)}</small>` : ''}
    ${
      !plan
        ? `<div class="sl-score-arcs">
    <h3>Score from music</h3><small>Build a Song arc for each enabled recording. Locked cues, skipped songs and silent clocks stay as they are.</small>
    <label>Art direction<select id="sl-arc-style">${opts(arcStyles, arcStyle)}</select></label>
    <div class="sl-row">${button('arcScore', 'Score set', 'Waves', 'box', 'Score enabled songs from music')}${launch ? button('arcAI', 'Score with AI', 'Sparkles', 'box', 'Score enabled songs with AI and the brief above') : ''}</div>
    <small id="sl-progress" role="status"></small></div>`
        : ''
    }
    ${
      plan?.refined
        ? `<small>${plan.unchanged ? 'This draft matches the saved set. Add changes or discard it.' : !proposed ? 'Viewing the original set. Switch to Proposed to make edits.' : 'Reviewing a combined draft. Open Song arc above the stage to adjust any track.'}</small>`
        : `
    <label>Editable commands<textarea rows="5" id="sl-steps" spellcheck="false" placeholder="song 1 name Opening&#10;song all end hold">${esc(steps)}</textarea></label>
    <div class="sl-row">${button('clear', 'Clear')}${button('review', 'Preview steps', 'Eye', 'box')}</div>`
    }
    ${
      plan
        ? `<div class="sl-row">${button('before', 'Original', undefined, !proposed ? 'box' : '')}${button('after', 'Proposed', undefined, proposed ? 'box' : '')}</div>
    ${
      plan.moments.length
        ? `<div class="sl-review-nav">
    ${button('prevMoment', '‹', undefined, 'box', 'Previous edited cue')}<span>Edited cue ${reviewing + 1} of ${plan.moments.length}</span>${button('nextMoment', '›', undefined, 'box', 'Next edited cue')}</div>`
        : ''
    }
    <div class="sl-row sl-apply">${button('apply', 'Apply to set', 'Check', 'primary')}${button('discard', 'Discard preview')}</div>
    ${
      plan.refined
        ? `<details class="sl-revisions" ${revising ? 'open' : ''}><summary>Revise draft</summary><small>Use song numbers from the proposed order.</small>
      ${launch ? `<label>Ask AI<textarea id="sl-revise-brief" rows="2" maxlength="1600" placeholder="Keep the lead layer colors in the first drop of song 2.">${esc(question)}</textarea></label>${button('reviseAI', 'Suggest changes', 'Sparkles', 'box')}` : ''}
      <label>Additional commands<textarea id="sl-additions" rows="3" spellcheck="false" placeholder="song 2 cue first-drop layer lead keep color">${esc(pending)}</textarea></label>
      ${button('revisePlan', 'Add to draft', 'Plus', 'box')}</details>`
        : ''
    }
    <ol id="sl-review">${plan.steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>`
        : `<small>Song numbers follow each edit. Shared colors and direct layer edits are reviewed before applying.</small>
    <h3>Musical stories</h3>
    <small>Preview across matching sections in all songs, including skipped entries.</small>
    ${stories.map((story, i) => `<button type="button" data-sl="story:${i}" class="box sl-story"><b>${esc(story.name)}</b><small>${esc(story.detail)}</small></button>`).join('')}
    <h3>Quick commands</h3>
    ${['song last move 1', 'song 1 duplicate as Encore', 'song 1 end next', 'song all cue 1 layer lead teal and amber', 'song all cue first-drop arc glacier strike level 96 motion 85 width 72', 'song all cue last-drop arc rainbow', 'song 1 cue 1 layer lead keep color'].map((t, i) => button('recipe:' + i, t, undefined, 'box sl-recipe')).join('')}`
    }
    </div>`;
    }
  }
  function draw(reveal = false) {
    songs(reveal);
    timeline();
    inspect();
    buttons();
  }
  function persist() {
    report = undefined;
    rigSource = -1;
    retainSetFiles(list, ...undo.map((s) => s.list), ...redo.map((s) => s.list));
    h.save(list, index);
    if (!h.key) {
      q('saved').textContent = 'Unsaved';
      warn('Local storage unavailable. Use Save to keep your set.');
      return;
    }
    const version = ++saveVersion;
    q('saved').textContent = 'Saving…';
    void writeSet(h.key, list).then(
      () => {
        if (active() && version === saveVersion) q('saved').textContent = 'Saved locally';
      },
      () => {
        if (active() && version === saveVersion) {
          q('saved').textContent = 'Unsaved';
          warn('Browser storage unavailable. Use Save to download this set.');
        }
      },
    );
  }
  function commit(next: SetList, selectedIndex = index, redraw = true) {
    validateSet(next);
    undo.push(state());
    // Long sets can hold many complete arenas. Bound retained snapshots even
    // when a batch changes every song and no shows are shared between states.
    const weight = next.items.reduce((n, it) => n + it.show.fixtures.length + it.show.cues.length, 0);
    const limit = clamp(Math.floor(64000 / Math.max(1, weight)), 2, 25);
    if (undo.length > limit) undo.splice(0, undo.length - limit);
    redo.length = 0;
    plan = undefined;
    replaceList(next);
    index = clamp(selectedIndex, 0, Math.max(0, list.items.length - 1));
    persist();
    if (redraw) {
      reset();
      draw(true);
    } else {
      songs();
      buttons();
      q('title-song').textContent = selected() ? pad(index + 1) + '   /   ' + selected().name : 'Studio rig';
    }
  }
  function modify(patch: Partial<SetItem>, redraw = false) {
    const items = [...list.items];
    items[index] = { ...items[index], ...patch };
    commit({ ...list, items }, index, redraw);
  }
  function reorder(i: number, j: number) {
    if (i === j || i < 0 || j < 0 || i >= list.items.length || j >= list.items.length) return;
    const items = [...list.items];
    items.splice(j, 0, ...items.splice(i, 1));
    commit({ ...list, items }, j);
  }
  function append(items: SetItem[]) {
    if (!items.length) return;
    tab = 'song';
    pane();
    commit({ ...list, items: [...list.items, ...items] }, list.items.length);
  }
  function choose(key: string) {
    const multi = ['addShows', 'music', 'relink'].includes(key);
    const accept =
      key === 'import' || key === 'transfer'
        ? '.json'
        : key === 'addShows'
          ? '.json,.zip'
          : 'audio/*,.wav,.mp3,.flac,.m4a,.ogg,.opus';
    const p = q('picker');
    p.multiple = multi;
    p.accept = accept;
    p.value = '';
    p.dataset.task = key;
    p.click();
  }
  async function fileRead(key: string, files: File[], signal: AbortSignal) {
    const first = files[0];
    if (!first) return;
    if (key === 'transfer') {
      stopDeck();
      playing = false;
      note('Reading rig map…');
      const transfer = await reviewSetTour(list, first, signal, (n, count) =>
        note('Checking song ' + n + ' of ' + count + '…'),
      );
      signal.throwIfAborted();
      if (!active()) return;
      plan = { list: transfer.list, steps: [], moments: [], transfer };
      proposed = true;
      if (list.items[index].skip) index = list.items.findIndex((item) => !item.skip);
      tab = 'song';
      pane();
      reset();
      draw(true);
      q('inspect').scrollTop = 0;
      note('Review the rig map. Your set has not changed.');
      return;
    }
    if (key === 'import') {
      if (first.size > maxSetBytes) throw Error('Choose a set file up to 64 MiB.');
      const next = parseSet(await first.text());
      signal.throwIfAborted();
      if (
        list.items.length &&
        !confirm('Replace the set list with ' + next.name + '? Your Studio project stays open.')
      )
        return;
      tab = next.items.length ? 'song' : 'score';
      commit(next, 0);
      return;
    }
    if (key === 'link') {
      const it = selected();
      if (!it) return;
      const check = new StudioAudio();
      signal.addEventListener('abort', () => check.dispose(), { once: true });
      try {
        await check.standby('file', it.show.duration, it.show.bpm, it.offset, first);
      } finally {
        check.dispose();
      }
      signal.throwIfAborted();
      const ref = reference(first);
      filesForSet.set(fileKey(ref), first);
      modify({ audio: 'file', file: ref }, true);
      return;
    }
    if (key === 'relink') {
      note('Checking local music files…');
      const result = await planRelink(list.items, files, signal, filesForSet);
      report = undefined;
      signal.throwIfAborted();
      if (result.upgraded) commit({ ...list, items: result.items }, index, false);
      for (const [key, file] of result.staged) filesForSet.set(key, file);
      reset();
      draw();
      note(
        result.matched +
          ' songs matched.' +
          (result.upgraded ? ' ' + result.upgraded + ' by name and size only.' : '') +
          (result.skipped
            ? ' ' + result.skipped + ' uncertain or different. Choose Link file per song.'
            : result.matched
              ? ' Length is checked when loading.'
              : ' Use the original files or Link file to replace a song.'),
        !!result.skipped,
      );
      return;
    }
    const items: SetItem[] = [],
      failures: string[] = [];
    const staged = new Map<string, File>();
    for (const [i, file] of files.entries()) {
      signal.throwIfAborted();
      const progress = (t: string) => {
        if (active() && !signal.aborted) {
          const content = i + 1 + ' / ' + files.length + ' · ' + file.name + ' · ' + t;
          note(content);
          if (q('progress')) q('progress').textContent = content;
        }
      };
      progress('Reading…');
      try {
        if (key === 'music') {
          const stylesList = Object.keys(styles) as Style[];
          const choice = style === 'varied' ? stylesList[i % stylesList.length] : style;
          const { show, offset } = await scoreFile(
            scoreBase(),
            file,
            { style: choice, fx, desk, variation: list.items.length + i },
            signal,
            progress,
          );
          signal.throwIfAborted();
          const it = createSetItem(show, 'file');
          it.file = reference(file);
          it.offset = offset;
          staged.set(fileKey(it.file), file);
          items.push(it);
        } else {
          if (file.size > maxSetBytes) throw Error('File too large.');
          let song: Show;
          if (!file.name.toLowerCase().endsWith('.zip')) {
            const value = JSON.parse(await file.text());
            if (value?.format === 'open-ambilight/6') song = validateShow(value);
            else {
              const b = await readBundle(file);
              if (b.kind !== 'show') throw Error('Choose a whole show.');
              song = importBundle(h.base, b);
            }
          } else {
            const b = await readBundle(file);
            if (b.kind !== 'show') throw Error('Choose a whole show.');
            song = importBundle(h.base, b);
          }
          items.push(createSetItem(song, 'clock'));
        }
      } catch (e) {
        signal.throwIfAborted();
        failures.push(file.name + ': ' + message(e));
      }
    }
    signal.throwIfAborted();
    if (items.length) {
      append(items);
      for (const [key, file] of staged) filesForSet.set(key, file);
      draw(true);
    }
    note(items.length + ' added' + (failures.length ? ' · ' + failures.join(' · ') : ''), !!failures.length);
  }
  let nested: ReturnType<typeof openArc> | undefined;
  function reviseProposal(result: ReturnType<typeof buildSetPlan>) {
    if (!plan || plan.transfer) return;
    const { moments, unchanged } = reviewSetChanges(list, result.list, [...plan.moments, ...result.moments]);
    plan = { list: result.list, steps: [...plan.steps, ...result.steps], moments, refined: true, unchanged };
    proposed = true;
    reviewing = Math.min(reviewing, Math.max(0, moments.length - 1));
  }
  async function openSong(it: SetItem, signal: AbortSignal) {
    if (nested || plan?.transfer || (!proposed && plan)) return;
    const base = visible(),
      entry = index,
      previous = plan;
    playing = false;
    stopDeck();
    const player = new StudioAudio();
    const missing = it.audio === 'file' && !attached(it);
    const stable = () =>
      active() && visible() === base && index === entry && selected() === it && previous === plan;
    try {
      if (it.audio === 'file' && !missing) {
        note('Preparing ' + it.name + '…');
        signal.addEventListener('abort', () => player.dispose(), { once: true });
        await cancellable(prepareItem(it, player), signal);
      }
      signal.throwIfAborted();
      if (!stable()) return;
      const arcWindow = document.createElement('dialog');
      document.body.append(arcWindow);
      const resume = () => {
        nested = undefined;
        arcWindow.remove();
        dialog.style.visibility = '';
        dialog.inert = false;
        if (!active()) return;
        document.body.classList.add('sl-open');
        buttons();
        cmd('arc').focus({ preventScroll: true });
      };
      dialog.style.visibility = 'hidden';
      dialog.inert = true;
      document.body.classList.remove('sl-open');
      note('');
      try {
        nested = openArc(
          it.show,
          cueAt(it.show.cues, age),
          (next, position) => {
            if (!stable() || job) throw Error('This song has changed. Reopen it from the set list.');
            const items = base.items.slice();
            items[entry] = { ...it, show: next };
            const updated = { ...base, items };
            validateSet(updated);
            if (plan) {
              const moments = next.cues.flatMap((c, cue) =>
                equalTreatment(c, it.show.cues[cue]) ? [] : [{ song: it.id, cue }],
              );
              reviseProposal({
                list: updated,
                steps: [
                  it.name +
                    ' · Song arc · ' +
                    moments.length +
                    (moments.length === 1 ? ' cue revised' : ' cues revised'),
                ],
                moments,
              });
            } else commit(updated, entry, false);
            reset(false);
            age = position;
            draw(true);
            note(
              plan
                ? 'Draft updated. Compare against Original before applying.'
                : 'Song arc saved to this set. Undo restores the previous version.',
            );
          },
          {
            buffer: player.fileBuffer,
            peaks: missing || it.audio === 'clock' ? new Float32Array() : player.peaks,
            title: it.name,
            bpm: it.show.bpm,
            offset: it.offset,
            sensitivity: 1,
            demo: it.audio === 'demo',
            example: false,
            director: false,
            brief: '',
            destination: plan ? 'Update draft' : 'Save to set',
            missing,
          },
          arcWindow,
        );
        arcWindow.addEventListener('close', resume, { once: true });
      } catch (error) {
        document.body.classList.remove('cm-open', 'arc-open');
        resume();
        throw error;
      }
    } finally {
      player.dispose();
    }
  }
  async function work(task: (signal: AbortSignal) => Promise<void>) {
    if (job || !active()) return;
    const controller = (job = new AbortController());
    buttons();
    q('inspect').inert = true;
    q('songs').inert = true;
    try {
      await task(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) warn(e);
    } finally {
      if (job === controller && active()) {
        job = undefined;
        q('inspect').inert = false;
        q('songs').inert = false;
        buttons();
        if (q('progress')) q('progress').textContent = '';
      }
    }
  }
  function cancel() {
    job?.abort();
    note('Cancelled.');
  }
  function jumpMoment(n: number) {
    if (!plan?.moments.length) return;
    reviewing = (n + plan.moments.length) % plan.moments.length;
    const moment = plan.moments[reviewing];
    proposed = true;
    index = plan.list.items.findIndex((item) => item.id === moment.song);
    reset(false);
    playing = false;
    const s = show(),
      c = s.cues[moment.cue];
    const end = s.cues[moment.cue + 1]?.time ?? s.duration;
    age = c.time + Math.min((end - c.time) * 0.8, Math.max(0.7, cueDuration(c) + 0.05));
  }
  function review() {
    const result = buildSetPlan(list, steps);
    plan = result;
    proposed = true;
    if (result.moments.length) jumpMoment(0);
    else reset();
    draw(true);
    note(
      'Review ' +
        result.steps.length +
        (result.steps.length === 1 ? ' edit' : ' edits') +
        ' · the saved set is unchanged.',
    );
  }
  function input(ev: Event) {
    const el = ev.target as HTMLInputElement;
    const k = el.id.slice(3),
      v = el.value;
    if (k === 'seek') {
      age = +v * total();
      playing = false;
      if (audio) {
        audio.pause();
        audio.seek(+v * audio.duration);
      }
      stamp = paint = 0;
      buttons();
      return;
    }
    if (job) return;
    if (k === 'steps' || k === 'brief') {
      if (k === 'steps') steps = v;
      else brief = v;
      if (plan) {
        index = savedIndex();
        plan = undefined;
        reset(false);
        songs();
        timeline();
        buttons();
        note('Preview the revised steps.');
        const drawer = q('inspect');
        const start = el.selectionStart;
        inspect();
        q(k).focus();
        q(k).setSelectionRange(start, start);
        drawer.scrollTop = 0;
      }
      return;
    }
    if (ev.type !== 'change') return;
    if (k === 'arc-style') {
      arcStyle = v as ArcStyle;
      return;
    }
    if (k === 'camera') {
      camera = v;
      return;
    }
    if (plan) return;
    if (k === 'picker') {
      const files = Array.from(el.files ?? []);
      el.value = '';
      void work((signal) => fileRead(el.dataset.task!, files, signal));
      return;
    }
    try {
      if (k === 'name') modify({ name: v.trim() });
      if (k === 'notes') modify({ notes: v });
      if (k === 'title') commit({ ...list, name: v.trim() }, index, false);
      if (k === 'end') modify({ end: v as SetItem['end'] });
      if (k === 'skip') modify({ skip: v === 'no' }, true);
      if (k === 'style') style = v as Style | 'varied';
      if (k === 'base') {
        rigSource = Number(v);
        inspect();
      }
      if (k === 'fx') fx = el.checked;
      if (k === 'desk') desk = el.checked;
      if (k === 'offset') modify({ offset: el.valueAsNumber }, true);
      if (k === 'source') {
        if (v === 'file') {
          el.value = selected().audio;
          choose('link');
        } else modify({ audio: v as SetItem['audio'], file: undefined, offset: 0 }, true);
      }
    } catch (e) {
      draw();
      warn(e);
    }
  }
  async function handle(key: string) {
    const [a, b] = key.split(':');
    if (nested) return;
    if (a === 'close') {
      if (
        job
          ? confirm('Cancel the pending task and close the set list?')
          : !plan?.refined || confirm('Discard the proposed changes to this set?')
      )
        dialog.close();
      return;
    }
    if (a === 'cancel') return cancel();
    if (job) return;
    const it = selected();
    note('');
    if (a === 'arc' && it) return work((signal) => openSong(it, signal));
    if (a === 'reviseAI' && plan?.refined && launch) {
      const base = plan.list;
      const additions = q('additions');
      if (additions.value.trim() && !confirm('Replace the pending additional commands?')) return;
      return work(async (signal) => {
        note('Drafting changes…');
        const suggestion = await suggestSetPlan(base, q('revise-brief').value, signal);
        signal.throwIfAborted();
        additions.value = suggestion;
        note('Review the additional commands before adding them to the draft.');
      });
    }
    if (a === 'revisePlan' && plan?.refined) {
      const result = buildSetPlan(plan.list, q('additions').value);
      const keep = it?.id;
      reviseProposal(result);
      q('additions').value = '';
      if (q('revise-brief')) q('revise-brief').value = '';
      const first = result.moments[0];
      const position = first
        ? plan.moments.findIndex((m) => m.song === first.song && m.cue === first.cue)
        : -1;
      if (position >= 0) {
        jumpMoment(position);
      } else {
        index = Math.max(
          0,
          result.list.items.findIndex((x) => x.id === keep),
        );
        reset();
      }
      draw(true);
      note('Revised draft. The saved set is unchanged.');
      return;
    }
    if ((a === 'arcScore' || a === 'arcAI') && !plan && tab === 'ai') {
      const useAI = a === 'arcAI';
      if (useAI && !launch) return;
      if (
        steps.trim() &&
        !confirm('Include the editable commands after scoring? Cancel to review the commands first.')
      )
        return;
      playing = false;
      stopDeck();
      return work(async (signal) => {
        const progress = (text: string) => {
          if (signal.aborted || !active()) return;
          note(text);
          if (q('progress')) q('progress').textContent = text;
        };
        const result = await buildArcBatch(
          list,
          { style: arcStyle, mode: useAI ? 'ai' : 'browser', brief: useAI ? brief : undefined },
          signal,
          progress,
        );
        signal.throwIfAborted();
        const edits = steps.trim() ? buildSetPlan(result.list, steps) : undefined;
        plan = { ...result, refined: true };
        if (edits) reviseProposal(edits);
        proposed = true;
        if (plan.moments.length) jumpMoment(0);
        else reset();
        draw(true);
        q('inspect').scrollTop = 0;
        note('Review the scored set. Open Song arc for detailed edits.');
      });
    }
    if (a === 'song') {
      index = +b;
      reset();
      if (!plan) tab = 'song';
      pane();
      draw();
      return;
    }
    if (a === 'bank') {
      pane(true);
      buttons();
      return;
    }
    if (a === 'play') {
      playing = !playing;
      if (audio) {
        if (playing) {
          await audio.play();
          if (audio) playing = audio.playing;
        } else audio.pause();
      }
      if (active()) buttons();
      return;
    }
    if (a === 'listen' && it) {
      if (audio) {
        audio.setMuted(!audio.muted);
        buttons();
        return;
      }
      return work(async (signal) => {
        const player = new StudioAudio(warn);
        signal.addEventListener('abort', () => player.dispose(), { once: true });
        try {
          await cancellable(prepareItem(it, player), signal);
          signal.throwIfAborted();
          player.seek((age / total()) * player.duration);
          player.loop = true;
          await player.play();
          signal.throwIfAborted();
          if (!player.playing) throw Error('Press the speaker again to allow playback.');
          audio = player;
          playing = true;
          player.setMuted(false);
        } catch (e) {
          player.dispose();
          throw e;
        }
      });
    }
    if (a === 'cue') {
      age = show().cues[+b].time;
      stamp = paint = 0;
      if (audio) audio.seek((age / total()) * audio.duration);
      return;
    }
    if ((a === 'prevMoment' || a === 'nextMoment') && plan) {
      jumpMoment(reviewing + (a === 'nextMoment' ? 1 : -1));
      draw(true);
      return;
    }
    if (a === 'before' || a === 'after') {
      const at = age;
      const after = a === 'after';
      const kept = (after && plan ? plan.list : list).items.findIndex((song) => song.id === it?.id);
      if (kept < 0) {
        note(
          after ? 'This song was removed from the proposal.' : 'New song · there is no original to compare.',
        );
        return;
      }
      proposed = after;
      index = kept;
      reset();
      age = at;
      playing = false;
      draw(true);
      return;
    }
    if (a === 'discard' || a === 'clear') {
      if (a === 'clear') steps = brief = '';
      index = savedIndex();
      plan = undefined;
      reset();
      draw();
      return;
    }
    if (a === 'apply' && plan && !plan.unchanged) {
      if (
        plan.refined &&
        (q('additions').value.trim() || q('revise-brief')?.value.trim()) &&
        !confirm(
          'Apply the current draft without the unfinished revision? The unsubmitted text will be discarded.',
        )
      )
        return;
      const at = age;
      const mapping = plan.transfer;
      const kept = plan.list.items.findIndex((song) => song.id === it?.id);
      commit(plan.list, kept >= 0 ? kept : index);
      if (kept >= 0) age = at;
      if (!mapping) steps = brief = '';
      inspect();
      note(
        mapping
          ? 'Rig map applied to enabled songs. Undo restores the original rigs.'
          : 'Applied to set · Undo restores all songs.',
      );
      return;
    }
    if (plan) return;
    if (a === 'takes') {
      if (!list.items.some((song) => song.show.take?.length)) return;
      replayTakes = !replayTakes;
      buttons();
      note(
        replayTakes
          ? 'Recorded takes follow song time in preview and Live. Stop takes to use manual playbacks or connect output.'
          : 'Take replay off · Manual playbacks available in Live.',
      );
      return;
    }
    if (a === 'patchStudio' && tab === 'checks') {
      const originalList = list;
      const enabled = list.items.filter((item) => !item.skip);
      const first = enabled[0];
      if (!first) throw Error('Enable a song before sharing a patch.');
      checkPatchSource(list, first.show);
      stopDeck();
      playing = false;
      buttons();
      openPatchStudio(
        first.show,
        (next: Show) => {
          if (!active() || list !== originalList || job || plan)
            throw Error('The set list changed. Reopen Patch Studio.');
          const at = age;
          commit(sharePatch(list, first.show, next));
          age = at;
          void handle('checkAll').catch(warn);
        },
        { songs: enabled.length },
      );
      return;
    }
    if (a === 'checkAll')
      return work(async (signal) => {
        stopDeck();
        playing = false;
        buttons();
        report = await checkSet(list, signal, (i) => {
          q('progress').textContent = 'Checking ' + pad(i + 1) + ' · ' + list.items[i].name;
        });
        signal.throwIfAborted();
        inspect();
        note(
          'Checked ' +
            report.songs.length +
            ' songs · ' +
            report.errors +
            (report.errors === 1 ? ' error · ' : ' errors · ') +
            report.reviews +
            ' to review.',
          !!report.errors,
        );
      });
    if (a === 'align' && report) {
      const aligned = alignSetRig(list);
      const first = list.items.find((it) => !it.skip)!;
      if (
        !confirm(
          'Use the fixture IDs of ' +
            first.name +
            ' on identical rigs in this set? This updates fixture references in enabled songs. DMX addresses stay unchanged.',
        )
      )
        return;
      commit(aligned);
      await handle('checkAll');
      return;
    }
    if (a === 'checkSave' && report)
      return download(list.name + '.set-check.txt', checkText(list, report), 'text/plain;charset=utf-8');
    if (a === 'goCheck') {
      index = +b;
      reset(false);
      playing = false;
      age = show().cues[+key.split(':')[2]].time;
      songs(true);
      timeline();
      buttons();
      return;
    }
    if (a === 'details' || a === 'score' || a === 'ai' || a === 'checks') {
      tab = a === 'details' ? 'song' : a;
      q('inspect').scrollTop = 0;
      pane();
      inspect();
      buttons();
      return;
    }
    if (a === 'story') {
      if (steps.trim() && !confirm('Replace the draft commands with this musical story?')) return;
      brief = '';
      steps = storySteps(list, +b);
      q('steps').value = steps;
      q('inspect').scrollTop = 0;
      review();
      return;
    }
    if (a === 'recipe') {
      const line = cmd(key).textContent!;
      steps = steps ? steps.trimEnd() + '\n' + line : line;
      q('steps').value = steps;
      q('steps').focus();
      return;
    }
    if (a === 'review') return review();
    if (a === 'ask') {
      return work(async (signal) => {
        note('Drafting with AI…');
        const result = await suggestSetPlan(list, brief, signal);
        signal.throwIfAborted();
        steps = result;
        q('steps').value = steps;
        review();
      });
    }
    if (a === 'undo' || a === 'redo') {
      const back = a === 'undo',
        prev = (back ? undo : redo).pop();
      if (!prev) return;
      (back ? redo : undo).push(state());
      replaceList(prev.list);
      index = prev.index;
      persist();
      reset();
      draw(true);
      return;
    }
    if (a === 'add') return append([h.current()]);
    if (
      a === 'update' &&
      it &&
      confirm('Replace the score and audio for ' + it.name + ' with the current Studio show?')
    ) {
      const current = h.current();
      modify({ show: current.show, audio: current.audio, file: current.file, offset: current.offset }, true);
      return;
    }
    if (a === 'up' || a === 'down') return reorder(index, index + (a === 'up' ? -1 : 1));
    if (a === 'duplicate') {
      commit(buildSetPlan(list, 'song ' + (index + 1) + ' duplicate').list, index + 1);
      return;
    }
    if (a === 'remove') {
      if (confirm('Remove ' + it.name + ' from the set?'))
        commit({ ...list, items: list.items.filter((x) => x !== it) });
      return;
    }
    if (['music', 'link', 'relink', 'addShows', 'import', 'transfer'].includes(a)) return choose(a);
    if (a === 'csv') return download(list.name + '.csv', setCsv(list), 'text/csv;charset=utf-8');
    if (a === 'export') return download(list.name + '.setlist.json', serializeSet(list));
    if ((a === 'run' || a === 'studio') && it) {
      if (a === 'run' && it.skip) throw Error('Enable this song first.');
      if (
        a === 'studio' &&
        !confirm(
          'Open ' + it.name + ' in Studio? This replaces the working show. Your set is saved separately.',
        )
      )
        return;
      return work(async (signal) => {
        stopDeck();
        note('Preparing ' + it.name + '…');
        const player = new StudioAudio();
        signal.addEventListener('abort', () => player.dispose(), { once: true });
        try {
          await cancellable(prepareItem(it, player), signal);
          signal.throwIfAborted();
          h.start(list, index, player, a === 'run', a === 'run' && replayTakes);
          job = undefined;
          dialog.close();
        } catch (e) {
          player.dispose();
          throw e;
        }
      });
    }
  }
  const onclick = (ev: MouseEvent) => {
    const k = (ev.target as HTMLElement).closest<HTMLElement>('[data-sl]')?.dataset.sl;
    if (k) void handle(k).catch(warn);
  };
  const dragIndex = (e: DragEvent) =>
    Number((e.target as HTMLElement).closest<HTMLElement>('[data-song]')?.dataset.song ?? -1);
  const bank = q('songs');
  bank.ondragstart = (e) => {
    dragging = dragIndex(e);
    e.dataTransfer?.setData('text/plain', String(dragging));
  };
  bank.ondragover = (e) => {
    if (dragging >= 0) {
      e.preventDefault();
      for (const el of bank.querySelectorAll<HTMLElement>('[data-song]'))
        el.classList.toggle('sl-over', +el.dataset.song! === dragIndex(e));
    }
  };
  bank.ondrop = (e) => {
    if (dragging < 0 || job || plan) return;
    e.preventDefault();
    try {
      reorder(dragging, dragIndex(e));
    } catch (error) {
      warn(error);
    }
    dragging = -1;
  };
  bank.ondragend = () => {
    dragging = -1;
    bank.querySelector('.sl-over')?.classList.remove('sl-over');
  };
  const keys = (e: KeyboardEvent) => {
    if (e.target instanceof Element && e.target.closest('dialog') !== dialog) return;
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 's') {
      e.preventDefault();
      if (!e.repeat && !cmd('export').disabled) {
        if (e.target instanceof HTMLElement) e.target.blur();
        cmd('export').click();
      }
    } else if (
      (k === 'z' || k === 'y') &&
      !(e.target instanceof HTMLElement && e.target.matches('input,textarea,select,[contenteditable]'))
    ) {
      e.preventDefault();
      if (!e.repeat) cmd(k === 'y' || e.shiftKey ? 'redo' : 'undo').click();
    }
  };
  const cancelDialog = (e: Event) => {
    e.preventDefault();
    void handle('close');
  };
  dialog.addEventListener('cancel', cancelDialog);
  dialog.addEventListener('keydown', keys);
  dialog.addEventListener('click', onclick);
  dialog.addEventListener('input', input);
  dialog.addEventListener('change', input);
  dialog.addEventListener(
    'close',
    () => {
      job?.abort();
      stopDeck();
      retainSetFiles(list);
      h.save(list, savedIndex());
      dialog.removeEventListener('cancel', cancelDialog);
      dialog.removeEventListener('keydown', keys);
      dialog.removeEventListener('click', onclick);
      dialog.removeEventListener('input', input);
      dialog.removeEventListener('change', input);
      dialog.classList.remove('sl-dialog');
      delete dialog.dataset.sl;
      document.body.classList.remove('sl-open');
    },
    { once: true },
  );
  pane(!list.items.length);
  draw(true);
  dialog.showModal();
  titleInput.blur();
  if (h.key) note('Select a song to preview. Load in Live starts paused.');
  else {
    q('saved').textContent = 'Unsaved';
    warn('Could not open local storage. Download a set with Save before leaving.');
  }
  return (now: number) => {
    if (nested) return nested(now);
    const s = show();
    const music = audio?.tick() ?? (selected()?.audio !== 'demo' ? EMPTY_AUDIO_ANALYSIS : undefined);
    if (audio) age = (audio.time / audio.duration) * s.duration;
    else if (playing && stamp) age = (age + Math.max(0, now - stamp) / 1000) % s.duration;
    stamp = now;
    const pos = cueAt(s.cues, age);
    if (paint === 0 || now - paint > 48) {
      q('now').textContent = clock(age, true);
      q('seek').value = String(age / s.duration);
      q('seek').style.setProperty('--pct', (age / s.duration) * 100 + '%');
      if (prior !== pos) {
        q('caption').textContent = pad(pos + 1) + '  ·  ' + s.cues[pos].name;
        q('ribbon').querySelector('.active')?.classList.remove('active');
        const clip = cmd('cue:' + pos);
        clip.classList.add('active');
        const ribbon = q('ribbon');
        if (ribbon.scrollWidth > ribbon.clientWidth)
          clip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        prior = pos;
      }
      paint = now;
    }
    return {
      show: s,
      at: age,
      index: pos,
      camera,
      fixture: -1,
      running: playing,
      replayTake: previewTake(),
      music,
      demo: !audio && selected()?.audio === 'demo',
    };
  };
}
