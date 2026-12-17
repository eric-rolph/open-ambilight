import { Display } from '../walls/display';
import { projectWallFrame } from '../walls/demo';
import { cmx, endOf, saveList } from '../walls/edl';
import { writeTimeline } from '../walls/interchange';
import { explain, type Brief } from '../walls/director';
import { looks, nightMap, sceneAt, type Scene, type Score } from '../walls/score';
import { cameraAngles } from './gpu/camera';
import { isLauncher } from './audio';
import { connectionLabel } from './modelConnection';
import { fileProbe } from './fileProbe';
import { cueAt, clamp, type Show } from './model';
import { recordingAnalysis } from './nightfallRecording';
import { projectWall, bindWall } from './projectWall';
import {
  changedShots,
  directWall,
  editShot,
  guardWall,
  initialWall,
  readWallFile,
  removeShot,
  splitShot,
  wallMusic,
} from './wallEdit';
import { wallCommand, wallMoment, wallPhrase } from './wallCommands';
import { suggestWallTrack, wallRequestCount } from './wallDirection';
import { snapBeat, songGrid } from './songTiming';
import { rates, type Rate } from './timecode';
import { TourMonitor, canMonitor } from './tourMonitor';
import { gradientOf } from './arcGraph';
import { hasMatrix } from './pixelLook';
import { clock, dialog, download, esc, icon, open, opts, pad, btn, type Icon } from './ui';
import './wallDesk.css';

type Options = {
  render?: (at:number)=>void;
  at: number;
  shot?: number;
  incoming?: File;
  temporary?: Score;
  muted: boolean;
  attach: boolean;
  peaks?: Float32Array;
  buffer: () => AudioBuffer | undefined;
  sensitivity: number;
  verify: () => void;
  save: (next: Show, at?: number) => void;
};
const dropWall = (show: Show) => {
  const next = { ...show };
  delete next.wallScore;
  return next;
};
const command = (key: string, glyph: Icon, name: string, extra = '', text = true) =>
  '<button type="button" id="wd-' +
  key +
  '" title="' +
  esc(name) +
  '" aria-label="' +
  esc(name) +
  '" ' +
  extra +
  '>' +
  icon(glyph, 15) +
  (text ? esc(name) : '') +
  '</button>';
const time = (t: number) => clock(t, true);
const byIndex = (list: string[]) => Object.fromEntries(list.map((x, i) => [i, x]));
const message = (e: unknown) => (e instanceof Error ? e.message : 'The wall could not be updated.');
export function offlineWall(show: Show, save: Options['save']) {
  const w = show.wallScore;
  if (!w)
    return open(
      'Video wall',
      `<p>Choose a song first. The wall follows the recording and its exact duration.</p>
    ${btn('loadAudio', 'FileMusic', 'Choose music', 'Choose music', 'primary')}
    <p>For live feeds or an image mapped to LEDs, use Pixel mapping.</p>${btn('media', 'Clapperboard', 'Pixel mapping', 'Pixel mapping', 'box')}`,
    );
  open(
    'Wall track offline',
    `<p>The ${w.score.scenes.length} shots belong to a different recording or duration. The saved edit stays in this project, with playback suspended.</p>
    <p>Original length ${w.duration.toFixed(3)} s · Song ID ${w.music.slice(0, 12)}…</p>
    ${btn('loadAudio', 'FileMusic', 'Relink original music', 'Relink original music', 'primary')}
    ${command('backup', 'Download', 'Save original edit', 'class="box"')}
    ${command('forget', 'Trash2', 'Remove offline track')}<small role="status"></small>`,
  );
  dialog.querySelector<HTMLButtonElement>('#wd-backup')!.onclick = () =>
    download(show.name + '.walls.json', saveList(w.score, w.music, w.duration));
  dialog.querySelector<HTMLButtonElement>('#wd-forget')!.onclick = () => {
    if (!confirm(w.mapping?.length ? 'Remove the offline track, pinned shots and cabinet crops?' : 'Remove the offline track and any pinned shots from this show?')) return;
    try {
      save(dropWall(show));
      dialog.close();
    } catch (e) {
      dialog.querySelector('small')!.textContent = message(e);
    }
  };
}

function controls(launcher: boolean) {
  const sliders = (
    [
      ['gain', 'Brightness', 100],
      ['speed', 'Motion', 200],
      ['detail', 'Detail', 100],
      ['amount', 'Music response', 100],
    ] as const
  )
    .map(
      ([key, title, max]) =>
        `<label class="wd-slider">${title}<input type="range" id="wd-${key}" min="0" max="${max}" step="1" aria-label="${title}"><output id="wd-${key}-val"></output></label>`,
    )
    .join('');
  return `<div class="wd-stage">
  <div class="wd-top"><h2 autofocus tabindex="-1">${icon('Clapperboard', 18)} Video wall</h2>
   <div class="wd-toggle">${command('original', 'History', 'Original')}${command('draft', 'PencilRuler', 'Draft')}</div>
   <select id="wd-view" aria-label="Viewing angle">${opts({ ...byIndex(cameraAngles.map((a) => a.name)), wall: 'Wall only' }, 0)}</select></div>
  <div class="wd-screen"><canvas id="wd-feed" width="1024" height="480" hidden aria-label="Generator output"></canvas><span id="wd-priority" hidden></span></div>
  <div class="wd-dock"><div class="wd-transport">
    ${command('play', 'Play', 'Play preview', 'class="primary"', false)}
    ${command('listen', 'VolumeX', 'Monitor audio', '', false)}
    ${command('loop', 'Repeat2', 'Loop this shot', '', false)}
    <b id="wd-time"></b>
    <span id="wd-reading"></span>
    ${command('split', 'Columns2', 'Split here')}
  </div>
  <div class="wd-lanes">
    <div id="wd-cues" aria-label="Lighting cues"></div>
    <div id="wd-cuts" aria-label="Wall shots"></div>
    <canvas id="wd-peaks" height="64" width="1600"></canvas>
    <input type="range" aria-label="Scrub song" id="wd-seek" min="0" step=".001">
    <i id="wd-head"></i>
  </div></div>
  </div>
  <div class="wd-desk">
  <div class="wd-heading"><strong id="wd-show"></strong>
    ${command('undo', 'Undo2', 'Undo wall edit', '', false)}${command('redo', 'Redo2', 'Redo wall edit', '', false)}
    ${command('exit', 'X', 'Close wall editor', '', false)}</div>
  <div class="wd-scroll">
    <div class="wd-row wd-select">${command('prev', 'ArrowLeft', 'Previous shot', '', false)}
      <select id="wd-pick" aria-label="Wall shot"></select>
      ${command('next', 'ArrowRight', 'Next shot', '', false)}${command('pin', 'Pin', 'Pin shot')}</div>
    <div id="wd-music"></div>
    <div class="wd-row wd-look"><label>Generator<select id="wd-look" aria-label="Generator">${opts(byIndex(looks), 0)}</select></label>
    <label>Ink<input id="wd-ink" type="color" aria-label="Ink"></label>
    <label>Flare<input id="wd-flare" type="color" aria-label="Flare"></label>
    ${command('reverse', 'Repeat2', 'Reverse motion', '', false)}</div>
    <div class="wd-values">${sliders}</div>
    <div class="wd-row wd-timing">
    <label>Starts at (s)<input type="number" id="wd-in" min="0" step="any"></label>
    <label>Source in (s)<input type="number" id="wd-source" min="0" max="86400" step="any"></label>
    <label>Transition<select id="wd-transition">${opts({ auto: 'Auto', cut: 'Cut', dip: 'Dip', hit: 'Fade to hit' }, 'auto')}</select></label></div>
    <div class="wd-row"><input aria-label="Shot name" id="wd-name" maxlength="80">${command('snap', 'Music2', 'Snap to beat')}${command('join', 'Trash2', 'Delete shot', '', false)}</div>
    <p class="wd-help" id="wd-help"></p>
    <div class="wd-direct">
     <h3>${icon('Sparkles')} Direct the wall</h3>
     <div class="wd-row"><input type="text" id="wd-request" aria-label="Wall direction" placeholder="Crown, teal and amber, gain 75" maxlength="1600">
     ${command('try', 'ArrowRight', 'Try direction', 'class="box"', false)}</div>
     ${launcher ? `<div class="wd-row">${command('ai', 'Sparkles', 'Draft with AI', 'class="box"')}<small>${esc(connectionLabel())}</small></div>` : ''}
     <div class="wd-row"><select id="wd-brief" aria-label="Direction style">${opts({ concert: 'Concert', cinema: 'Cinematic', club: 'Club' }, 'concert')}</select>
     ${command('one', 'RotateCcw', 'Retry shot', 'class="box"')}${command('all', 'ListVideo', 'Redraft all', 'class="box"')}</div>
     <label class="wd-check"><input id="wd-match" type="checkbox" checked> Match the lighting palette on redraft</label>
     <p>Local variations follow the music and learn from pins. Slots, flash settings and simulated effects stay in place.</p>
    </div>
    <details id="wd-files"><summary>Import &amp; export</summary>
      ${command('fseq','Download','Render LED channels…','class="box" hidden')}
      <div class="wd-row"><select id="wd-rate" aria-label="Exchange frame rate">${opts(Object.fromEntries(rates.map((r) => [r, r + ' fps'])), '30')}</select>
       ${command('open', 'FolderOpen', 'Open edit', 'class="box"')}<input type="file" id="wd-file" accept=".json,.otio,.edl" hidden></div>
      <div class="wd-row">${command('json', 'Download', 'Wall JSON', 'class="box"')}${command('otio', 'Download', 'OTIO', 'class="box"')}${command('edl', 'Download', 'EDL', 'class="box"')}</div>
      <p>JSON and native OTIO retain the edit. CMX 3600 rounds cuts to frames and omits look settings. Relink media in <a href="./walls.html?panel=direct" target="_blank" rel="noopener">Wall Studio ↗</a>.</p>
      ${command('remove', 'Trash2', 'Remove saved track')}
    </details>
    </div>
  <div class="wd-bottom"><p id="wd-import"></p><div role="status" id="wd-status"></div>
    <div class="wd-row"><small id="wd-count"></small>
    ${command('save', 'Check', 'Apply track', 'class="primary"')}</div></div>
  </div>`;
}
export function openWallDesk(show: Show, config: Options) {
  const { duration } = show,
    digest = show.beatSha256!;
  const map = wallMusic(show),
    saved = projectWall(show),
    baseline = saved ?? initialWall(map);
  const launch = isLauncher();
  const provisional = !saved && map !== nightMap;
  const noWall =
    !show.fixtures.some((f) => f.kind === 'matrix' && f.enabled) && show.fixtures[0]?.id !== 'night-arena-1';
  const initial = clamp(config.at, 0, duration - 0.001);
  let at =
    config.shot !== undefined && baseline.scenes[config.shot]
      ? wallMoment(show, baseline, config.shot).previewTime
      : initial;
  let score = baseline,
    proposed = show,
    pick = sceneAt(score.scenes, at);
  let running = false,
    audible = false,
    looping = false,
    original = false,
    pass = 0,
    stamp = 0,
    reading = false,
    validImport = false,
    ticket = 0;
  let loopAt = 0,
    loopEnd = duration,
    epoch = 0,
    task: AbortController | undefined;
  let display: Display | undefined,
    monitor: TourMonitor | undefined,
    probe: ReturnType<typeof fileProbe> | undefined;
  let frameTime = -1,
    frameSource: Score | undefined;
  let group = '',
    note = '';
  type State = { score: Score; at: number; note: string };
  const past: State[] = [],
    future: State[] = [];
  dialog.className = 'show-assistant wall-desk';
  dialog.setAttribute('aria-label', 'Video wall editor');
  dialog.innerHTML = controls(launch);
  const el = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>('#wd-' + key)!;
  const input = (key: string) => el<HTMLInputElement>(key);
  const button = (key: string) => el<HTMLButtonElement>(key);
  const select = (key: string) => el<HTMLSelectElement>(key);
  const val = (key: string) => input(key).value;
  const pressed = (key: string, on: boolean) => el(key).setAttribute('aria-pressed', String(on));
  const active = () => dialog.open && dialog.classList.contains('wall-desk') && !cancel.signal.aborted;
  const cancel = new AbortController();
  const feed = el<HTMLCanvasElement>('feed');
  const camera = select('view');
  const defaultView = noWall || config.muted ? 'wall' : '0';
  camera.value = defaultView;
  el('show').textContent = show.name;
  input('seek').max = String(duration - 0.001);
  select('rate').value = show.timecode?.rate ?? '30';
  const rate = () => select('rate').value as Rate;
  button('remove').hidden = !show.wallScore;
  button('original').disabled = provisional;
  const status = (msg: string, failed = false) => {
    el('status').textContent = msg;
    el('status').classList.toggle('wd-error', failed);
  };
  function safe(fn: () => unknown) {
    try {
      fn();
    } catch (e) {
      status(message(e), true);
    }
  }
  const click = (key: string, fn: () => unknown) => (button(key).onclick = () => safe(fn));
  function pause() {
    monitor?.cancel();
    running = false;
    stamp = 0;
    button('play').innerHTML = icon('Play');
    button('play').setAttribute('aria-label', 'Play preview');
    button('play').title = 'Play preview';
  }
  function start() {
    if (task) throw Error('Wait for the current suggestion or stop drafting.');
    if (!looping && at >= duration - 0.001) seek(0);
    const s = score.scenes;
    loopAt = looping ? s[pick].time : 0;
    loopEnd = looping ? endOf(s, pick, duration) : duration;
    const ready = () => {
      if (!active()) return;
      if (audible) monitor!.loop(loopAt, loopEnd - loopAt, at - loopAt);
      epoch = at;
      stamp = performance.now();
      running = true;
      button('play').innerHTML = icon('Pause');
      button('play').title = 'Pause preview';
      button('play').setAttribute('aria-label', 'Pause preview');
    };
    if (!audible) return ready();
    const buffer = config.buffer();
    if (!buffer || !canMonitor(duration, buffer))
      throw Error('Relink the matching recording to hear this preview.');
    monitor ??= new TourMonitor(show.bpm, duration, buffer);
    monitor.prepare(ready, () => {
      pause();
      status('The monitor could not play the recording.', true);
    });
  }
  function songFrame() {
    if (map === nightMap) return recordingAnalysis(at, config.sensitivity);
    const buffer = config.buffer();
    if (buffer) probe ??= fileProbe(buffer, show.bpm, show.beatOffset ?? 0, config.sensitivity);
    return probe?.(at);
  }
  function updatePlayhead() {
    el('head').style.left = (at * 100) / duration + '%';
    input('seek').value = String(at);
    input('seek').setAttribute('aria-valuetext', time(at));
    const t = time(at);
    if (el('time').textContent !== t) el('time').textContent = t;
    const target = show.cues[cueAt(show.cues, at)];
    const viewed = original ? baseline : score;
    const id = sceneAt(viewed.scenes, at),
      cut = viewed.scenes[id];
    const info = pad(id + 1) + ' · ' + looks[cut.look] + '   /   ' + target.name;
    if (el('reading').textContent !== info) el('reading').textContent = info;
    const source = camera.value === 'wall';
    feed.hidden = !source;
    const notice = source
      ? cut.slot
        ? 'Offline slot ' + cut.slot + ' · Fallback generator'
        : 'Generator · Flashes muted'
      : config.muted
        ? 'Stage preview disabled · Choose Wall only'
        : noWall
          ? 'Add a matrix to see this on stage'
          : hasMatrix(target)
            ? 'Programmed pixels take priority here'
            : cut.slot
              ? 'Offline slot ' + cut.slot + ' · Fallback generator'
              : '';
    const tag = el('priority');
    if (tag.textContent !== notice) {
      tag.textContent = notice;
      tag.hidden = !notice;
    }
    if (source && (frameSource !== viewed || frameTime !== at)) {
      frameTime = at;
      frameSource = viewed;
      try {
        const gl = feed.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
        if (!gl) throw Error('WebGL 2 is unavailable. You can still edit and save shots.');
        display ??= new Display(gl);
        display.draw({
          ...projectWallFrame(show, viewed, at, songFrame()),
          mix: 0,
          mask: viewed.mask,
          mesh: viewed.mesh,
          photo: undefined,
        });
      } catch (e) {
        status(message(e), true);
      }
    }
  }
  const fields = ['speed', 'gain', 'detail', 'amount'] as const;
  function readout() {
    const shot = score.scenes[pick],
      i = pick;
    select('pick').value = String(i);
    button('prev').disabled = !i;
    button('next').disabled = i === score.scenes.length - 1;
    const previousPinned = !!score.scenes[i - 1]?.pinned;
    button('snap').disabled = !i || previousPinned;
    button('join').disabled = !i || !!shot.pinned || previousPinned;
    button('split').disabled = !!shot.pinned;
    button('one').disabled = !!shot.pinned;
    pressed('pin', !!shot.pinned);
    button('pin').innerHTML = icon('Pin', 14) + (shot.pinned ? 'Pinned' : 'Pin shot');
    button('pin').setAttribute('aria-label', shot.pinned ? 'Unpin shot' : 'Pin shot');
    button('pin').title = shot.pinned
      ? 'Allow the Director to revise this shot'
      : 'Preserve this shot across redrafts';
    pressed('reverse', shot.reverse ?? shot.name === 'Firebreak');
    select('look').value = String(shot.look);
    input('name').value = shot.name;
    input('in').value = String(+shot.time.toFixed(6));
    input('in').disabled = !i || previousPinned;
    input('source').value = String(shot.inPoint ?? 0);
    select('transition').value = shot.transition ?? 'auto';
    for (const key of ['ink', 'flare'] as const) input(key).value = shot[key];
    for (const key of fields) {
      input(key).value = String(shot[key]);
      input(key).style.setProperty('--pct', (shot[key] * 100) / Number(input(key).max) + '%');
      el(key + '-val').textContent = shot[key] + '%';
    }
    el('music').textContent =
      time(shot.time) +
      ' – ' +
      time(endOf(score.scenes, i, duration)) +
      '  ·  ' +
      (map === nightMap ? 'Four stems' : 'Cue estimate') +
      ' · ' +
      explain(map, shot, endOf(score.scenes, i, duration));
    el('help').textContent =
      (shot.pinned
        ? 'Pinned through redrafts. You can still adjust it here.'
        : 'Changing a setting by hand pins this shot.') +
      (previousPinned ? ' The previous pin holds this start time.' : '') +
      (shot.slot ? ' Slot ' + shot.slot + ' is offline.' : '') +
      (map !== nightMap && !config.buffer() ? ' Relink audio to preview music response.' : '');
    el('cuts')
      .querySelectorAll('button')
      .forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
  }
  function refresh() {
    const scenes = score.scenes;
    const diff = changedShots(baseline, score, duration);
    const pinned = scenes.filter((s) => s.pinned).length;
    el('count').textContent =
      scenes.length +
      ' shots · ' +
      pinned +
      ' pinned' +
      (diff.changed.size ? ' · ' + diff.changed.size + ' vs original' : '') +
      (diff.removed ? ' · ' + diff.removed + ' removed' : '');
    el('import').textContent = note;
    button('save').disabled =
      (!!saved || (!!config.incoming && !validImport)) && JSON.stringify(score) === JSON.stringify(baseline);
    const render = button('fseq');
    render.hidden = !config.render || !show.fixtures.some((f) => f.enabled && f.kind === 'matrix');
    const label = dirty() || config.attach || provisional ? 'Apply & review LED channels…' : 'Review LED channels…';
    render.setAttribute('aria-label', label);
    render.textContent = render.title = label;
    button('undo').disabled = !past.length;
    button('redo').disabled = !future.length;
    pressed('original', original);
    pressed('draft', !original);
    select('pick').innerHTML = opts(
      byIndex(scenes.map((s, i) => pad(i + 1) + '   ' + s.name + (s.pinned ? '  ◆' : ''))),
      pick,
    );
    el('cuts').innerHTML = scenes
      .map(
        (s, i) =>
          `<button type="button" data-shot="${i}" title="${esc(time(s.time) + ' · ' + s.name + ' · ' + looks[s.look])}" aria-label="Shot ${i + 1} · ${esc(s.name)}" style="width:${((endOf(scenes, i, duration) - s.time) * 100) / duration}%;--a:${s.ink};--b:${s.flare}" class="${diff.changed.has(i) ? 'changed' : ''}"><span>${s.pinned ? '◆ ' : ''}${esc(s.name)}</span><b>${s.pinned ? '◆' : pad(i + 1)}</b></button>`,
      )
      .join('');
    readout();
    updatePlayhead();
  }
  function seek(t: number) {
    pause();
    at = clamp(t, 0, duration - 0.000001);
    const index = sceneAt(score.scenes, at);
    if (index !== pick && task) {
      invalidate();
      status('Selection changed. Request a fresh draft.');
    }
    if (index !== pick) {
      pick = index;
      readout();
    }
    updatePlayhead();
  }
  function go(i: number) {
    if (score.scenes[i]) seek(wallMoment(show, score, i).previewTime);
  }
  const snapshot = (): State => ({ score, at, note });
  function invalidate() {
    ticket++;
    reading = false;
    task?.abort();
    task = undefined;
    if (launch) button('ai').textContent = 'Draft with AI';
  }
  function adopt(state: State) {
    pause();
    invalidate();
    ({ score, at, note } = state);
    proposed = { ...show, wallScore: bindWall(show, score) };
    pick = sceneAt(score.scenes, at);
    original = false;
    refresh();
  }
  function update(next: Score, msg: string, t = at, gesture = '', newNote = note) {
    if (JSON.stringify(next) === JSON.stringify(score)) {
      if (reading) {
        note = newNote;
        refresh();
      }
      return status('The draft is unchanged.');
    }
    if (!gesture || gesture !== group) past.push(snapshot());
    if (past.length > 50) past.shift();
    group = gesture;
    future.length = 0;
    adopt({ score: next, at: t, note: newNote });
    status(msg);
  }
  function undo(redo = false) {
    const stack = redo ? future : past;
    if (!stack.length) return;
    (redo ? past : future).push(snapshot());
    group = '';
    adopt(stack.pop()!);
    status(redo ? 'Edit restored.' : 'Wall edit undone.');
  }
  function manual(patch: Partial<Scene>, gesture = '') {
    const prev = score.scenes[pick];
    const next = editShot(score, pick, patch, duration);
    const t = patch.time === undefined ? at : wallMoment(show, next, pick).previewTime;
    update(
      next,
      patch.pinned === false ? 'Shot released.' : prev.pinned ? 'Pinned shot updated.' : 'Hand edit pinned.',
      t,
      gesture,
    );
  }
  const split = () => update(splitShot(score, at, duration), 'New shot pinned at ' + time(at) + '.');
  function redraw(one: boolean) {
    const next = directWall(
      show,
      score,
      map,
      val('brief') as Brief,
      ++pass,
      input('match').checked,
      one ? pick : undefined,
    );
    const count = changedShots(score, next, duration).changed.size;
    const pinned = score.scenes.filter((s) => s.pinned).length;
    update(
      next,
      count +
        ' ' +
        (count === 1 ? 'shot' : 'shots') +
        ' revised' +
        (pinned ? ' · ' + pinned + ' pinned and kept' : '') +
        ' · Media slots retained.',
    );
  }
  async function direct(ai: boolean) {
    if (reading) return status('Wait for the file to load.');
    if (task) {
      invalidate();
      return status('Direction cancelled.');
    }
    const request = val('request').trim();
    if (!request) return input('request').focus();
    const n = ++ticket,
      i = pick;
    pause();
    const cue = cueAt(show.cues, at);
    const local = new AbortController();
    try {
      const temp = { ...show, wallScore: bindWall(show, score) };
      if (ai) {
        const count = wallRequestCount(temp, cue, request, i);
        if (
          count > 1 &&
          !confirm(
            'Ask ' +
              connectionLabel() +
              ' for ' +
              count +
              ' successive drafts? Review them together before applying.',
          )
        )
          return;
        task = local;
        button('ai').textContent = 'Stop drafting';
        status('Waiting for the selected model…');
      }
      const steps = ai
        ? await suggestWallTrack(temp, cue, request, local.signal, i, (done, total) => {
            if (active() && n === ticket && done < total)
              status('Drafting the wall · Request ' + (done + 1) + ' of ' + total + '…');
          })
        : wallPhrase(temp, cue, request, i);
      if (!active() || n !== ticket || !steps) return;
      config.verify();
      let first: number | undefined;
      for (const line of steps.split('\n')) {
        const step = wallCommand(temp, cue, line);
        if (!step) throw Error('Only wall suggestions can enter this draft.');
        first ??= step.previewTime;
      }
      const after = projectWall(temp)!;
      guardWall(score, after, duration);
      const stay = first === undefined || sceneAt(after.scenes, first) === i;
      update(
        after,
        (ai ? 'Model' : 'Local') + ' · ' + steps.split('\n')[0] + (steps.includes('\n') ? ' …' : ''),
        stay ? at : first,
      );
      input('request').value = '';
    } catch (e) {
      if (active() && n === ticket) status(message(e), true);
    } finally {
      if (task === local) invalidate();
    }
  }
  function review(next: Score, info: string) {
    guardWall(score, next, duration);
    const slots = new Set(next.scenes.filter((c) => c.slot).map((c) => c.slot));
    const count = next.scenes.filter((c) => c.laser && c.laser !== 'score').length;
    update(
      next,
      'Inspect this draft before applying.',
      at,
      '',
      info +
        (slots.size ? ' ' + slots.size + ' offline slots use generators.' : '') +
        (count ? ' ' + count + ' simulated laser decisions.' : ''),
    );
  }
  async function read(file: File) {
    invalidate();
    pause();
    const n = ticket;
    const disabledBefore = (!!saved || (!!config.incoming && !validImport)) && !dirty();
    reading = true;
    button('save').disabled = true;
    status('Reading the wall edit…');
    try {
      const incoming = await readWallFile(file, show, rate());
      if (!active() || n !== ticket) return;
      config.verify();
      review(incoming.score, incoming.note);
      validImport = true;
      if (!saved) button('save').disabled = false;
    } catch (e) {
      if (n === ticket && active()) {
        button('save').disabled = disabledBefore;
        status('Import failed. Draft unchanged. ' + message(e), true);
      }
    } finally {
      if (n === ticket) reading = false;
    }
  }
  function exportEdit(type: 'json' | 'edl' | 'otio') {
    const data =
      type === 'edl'
        ? cmx(score.scenes, duration, rate())
        : type === 'otio'
          ? writeTimeline(score, digest, duration, rate())
          : saveList(score, digest, duration);
    download(show.name + '.walls.' + type, data, type === 'edl' ? 'text/plain' : 'application/json');
  }
  const dirty = () => JSON.stringify(score) !== JSON.stringify(baseline);
  function leave() {
    if (!dirty() || confirm('Discard the wall draft and return to the saved show?')) dialog.close();
  }
  click('exit', leave);
  click('undo', () => undo());
  click('redo', () => undo(true));
  click('play', () => (running || monitor?.loading ? pause() : start()));
  click('listen', () => {
    if (!audible && !config.buffer())
      throw Error('The recording is not ready. Wait for audio to load or relink your song.');
    audible = !audible;
    pressed('listen', audible);
    button('listen').innerHTML = icon(audible ? 'Volume2' : 'VolumeX');
    if (running) {
      pause();
      start();
    } else if (!audible) monitor?.cancel();
    status(audible ? 'Monitor on. Press Play to listen.' : 'Monitor muted.');
  });
  click('loop', () => {
    looping = !looping;
    pressed('loop', looping);
    if (running) {
      pause();
      start();
    }
  });
  for (const key of ['draft', 'original'])
    click(key, () => {
      original = key === 'original';
      pressed('original', original);
      pressed('draft', !original);
      updatePlayhead();
    });
  click('split', split);
  click('prev', () => go(pick - 1));
  click('next', () => go(pick + 1));
  click('pin', () => manual({ pinned: !score.scenes[pick].pinned }));
  click('reverse', () => manual({ reverse: button('reverse').getAttribute('aria-pressed') !== 'true' }));
  click('snap', () => manual({ time: snapBeat(score.scenes[pick].time, songGrid(show)) }));
  click('join', () => update(removeShot(score, pick, duration), 'Joined to the previous shot.'));
  click('one', () => redraw(true));
  click('all', () => redraw(false));
  click('try', () => void direct(false));
  if (launch) click('ai', () => void direct(true));
  click('open', () => input('file').click());
  input('file').onchange = () => {
    const file = input('file').files?.[0];
    input('file').value = '';
    if (file) void read(file);
  };
  for (const type of ['json', 'edl', 'otio'] as const) click(type, () => exportEdit(type));
  click('remove', () => {
    if (!confirm(show.wallScore?.mapping?.length ? 'Remove the track, pinned shots and cabinet crops? Undo restores them.' : 'Remove the saved track including its pins? Undo restores it.')) return;
    config.save(dropWall(show));
    dialog.close();
  });
  click('fseq', () => {
    if (!config.render) return;
    if (reading || task) throw Error('Finish the file or wall suggestion before reviewing LED channels.');
    if (dirty() || config.attach || provisional) config.save({ ...show, wallScore: bindWall(show, score) }, at);
    else config.verify();
    const position = at;
    dialog.addEventListener('close', () => config.render?.(position), { once: true });
    dialog.close();
  });
  click('save', () => {
    if (reading) throw Error('Wait for the file to load.');
    if (task) throw Error('Wait for the current suggestion or stop drafting.');
    config.save({ ...show, wallScore: bindWall(show, score) }, at);
    dialog.close();
  });
  input('request').oninput = () => {
    if (task) {
      invalidate();
      status('Direction changed. Request a fresh draft.');
    }
  };
  input('request').onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void direct(false);
    }
  };
  input('seek').oninput = () => seek(input('seek').valueAsNumber);
  camera.onchange = () => updatePlayhead();
  select('pick').onchange = () => go(+val('pick'));
  el('cuts').onclick = (e) => {
    const i = (e.target as Element).closest<HTMLElement>('[data-shot]')?.dataset.shot;
    if (i !== undefined) go(+i);
  };
  el('cues').onclick = (e) => {
    const i = (e.target as Element).closest<HTMLElement>('[data-clip]')?.dataset.clip;
    if (i !== undefined) seek(show.cues[+i].time);
  };
  for (const key of [...fields, 'ink', 'flare'] as const) {
    const node = input(key);
    node.onpointerdown = () => {
      group = '';
      pause();
    };
    node.oninput = () =>
      safe(() => manual({ [key]: node.type === 'color' ? node.value : +node.value }, key + pick));
    node.onchange = () => {
      group = '';
    };
  }
  for (const key of [
    'pick',
    'look',
    'transition',
    'name',
    'in',
    'source',
    'ink',
    'flare',
    'request',
    ...fields,
  ]) {
    const field = input(key);
    const hold = () => {
      if (running || monitor?.loading) pause();
    };
    field.addEventListener('focus', hold);
    field.addEventListener('pointerdown', hold);
  }
  for (const key of ['look', 'transition', 'name', 'in', 'source']) {
    input(key).onchange = () =>
      safe(() => {
        const text = val(key).trim();
        try {
          if (!text) throw Error('Enter a value.');
          manual(
            key === 'in'
              ? { time: +text }
              : key === 'source'
                ? { inPoint: +text }
                : key === 'name'
                  ? {
                      name: text,
                      reverse: score.scenes[pick].reverse ?? score.scenes[pick].name === 'Firebreak',
                    }
                  : key === 'look'
                    ? { look: +text }
                    : { transition: text === 'auto' ? undefined : (text as Scene['transition']) },
          );
        } catch (e) {
          readout();
          throw e;
        }
      });
  }
  dialog.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      leave();
    },
    { signal: cancel.signal },
  );
  dialog.addEventListener(
    'keydown',
    (e) => {
      if ((e.target as HTMLElement).matches('input,select,textarea')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undo(e.shiftKey);
      } else if (e.code === 'Space' && !(e.target as HTMLElement).closest('button')) {
        e.preventDefault();
        button('play').click();
      }
    },
    { signal: cancel.signal },
  );
  dialog.addEventListener(
    'close',
    () => {
      invalidate();
      cancel.abort();
      monitor?.close();
      display?.destroy();
      if (display) feed.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      document.body.classList.remove('sa-open', 'wd-open');
      dialog.classList.remove('wall-desk', 'show-assistant');
    },
    { once: true },
  );
  el('cues').innerHTML = show.cues
    .map(
      (c, i) =>
        `<button type="button" data-clip="${i}" title="${esc('Cue ' + (i + 1) + ' · ' + c.name)}" aria-label="Cue ${i + 1} · ${esc(c.name)}" style="width:${(100 * ((show.cues[i + 1]?.time ?? duration) - c.time)) / duration}%;--color:${gradientOf(c)}"><span>${esc(c.name)}</span><b>${pad(i + 1)}</b></button>`,
    )
    .join('');
  const wave = el<HTMLCanvasElement>('peaks'),
    ctx = wave.getContext('2d');
  if (ctx && !config.peaks?.length) {
    ctx.fillStyle = '#736494';
    ctx.fillRect(0, 31, wave.width, 2);
  }
  if (ctx && config.peaks?.length) {
    ctx.fillStyle = '#b09aea';
    for (let i = 0; i < wave.width; i += 2) {
      const h = Math.round(
        Math.max(1, Math.min(31, config.peaks[Math.floor((i * config.peaks.length) / wave.width)] * 32)),
      );
      ctx.fillRect(i, 32 - h, 1.5, h * 2);
    }
  }
  adopt(snapshot());
  document.body.classList.add('sa-open', 'wd-open');
  dialog.showModal();
  status(
    config.attach
      ? 'Apply links the recording and saves this track.'
      : provisional
        ? 'Cue-based starting draft. Compare it on stage before applying.'
        : config.muted
          ? 'Stage preview muted. Inspect the generator here.'
          : 'Stage preview only · Wall flashes muted here.',
  );
  if (config.incoming) void read(config.incoming);
  else if (config.temporary)
    safe(() => review(config.temporary!, 'Temporary GPU preview. Apply to save this edit.'));
  let lastTick = 0;
  return (now: number) => {
    if (running) {
      const len = loopEnd - loopAt;
      const elapsed = monitor?.seconds() ?? epoch - loopAt + Math.max(0, now - stamp) / 1000;
      at = loopAt + (elapsed % len);
      if (!looping && elapsed >= len) {
        pause();
        at = Math.max(0, duration - 0.001);
      }
      if (!running || now - lastTick >= 32) {
        lastTick = now;
        const j = sceneAt(score.scenes, at);
        if (pick !== j) {
          pick = j;
          readout();
        }
        updatePlayhead();
      }
    }
    const visible = original ? show : proposed;
    return {
      show: visible,
      at,
      index: cueAt(visible.cues, at),
      camera: camera.value === 'wall' ? '0' : camera.value,
      fixture: -1,
      running,
      demo: false,
      music: songFrame(),
    };
  };
}
