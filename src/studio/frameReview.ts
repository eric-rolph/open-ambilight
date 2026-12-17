import { SYNTH_STUDY } from './nightfall';
import { cueAt, type Show } from './model';
import { openFrameChannels } from './frameChannels';
import { FrameMotion } from './frameMotion';
import { cueLoop, markLoop } from './cadLoop';
import { reviewCue, reviewPoint, type ReviewMode } from './frameClock';
import { seatAt, endSeat, houseLabel, type HouseView } from './redBowl';
import { changeSeat } from './cadCamera';
import { loadPlaybackPair, type PlaybackPair } from './playbackPair';
import { rehearsalSignal } from './replayMusic';
import { rehearsalInput } from './rehearsalInput';
import type { TraceMusic } from './outputPanel';
import { frameViews, pairedFrame, readPixels, type PairedFrame } from './pairedFrames';
import type { playerSignal } from './playerRenderer';
import { RehearsalRenderer, type RehearsalCamera, type RehearsalWallMode } from './rehearsalRender';
import { clock, download, esc, icon, opts, type Icon } from './ui';
import './frameReview.css';

type Review = {
  original: Show; draft: Show; at: number; music: TraceMusic; name: string; camera: string;
  versions: { name: string; read(): Show }[];
  seekLabel?: string;
  originalLabel?: string;
  initialLayout?: 'pair' | 'split';
  guidance?: string;
  passage?: { label: string; start: number; end: number; openStudy?: boolean };
  source?: Show;
  initialWall?: RehearsalWallMode;
  inspected?: { music: Awaited<ReturnType<TraceMusic>>; start?: number };
  seek(time: number, playback?: PlaybackPair, originalLeft?: boolean): void;
};

function timecode(t: number) {
  const ms = Math.round(t * 1000);
  return clock(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0');
}

const percent = (n: number) => n > 0 && n < .05 ? '<0.1%' : n.toFixed(1) + '%';
function meter(side: PairedFrame['metrics']['before'], cue: number) {
  return '<span>Cue ' + cue + '</span><span title="Mean screen luma">Luma ' + percent(side.lumaPct) +
    '</span><span class="fr-colors">' + side.colors.map(c => '<i style="background:' + c + '" title="' + c + '"></i>').join('') + '</span>';
}

function difference({ before, after }: PairedFrame) {
  const target = document.createElement('canvas');
  target.width = before.width;
  target.height = before.height;
  const image = readPixels(before), a = image.data, b = readPixels(after).data;
  for (let i = 0; i < a.length; i++) if (i % 4 !== 3) a[i] = Math.abs(a[i] - b[i]) * 3;
  target.getContext('2d')!.putImageData(image, 0, 0);
  return target;
}

function savePair({ before, after, metrics: m }: PairedFrame, left: string, right: string, source: string, seat?: HouseView) {
  const page = document.createElement('canvas');
  page.width = before.width * 2 + 2;
  page.height = before.height + 86;
  const g = page.getContext('2d')!;
  g.fillStyle = '#13151d';
  g.fillRect(0, 0, page.width, page.height);
  g.font = '600 16px sans-serif';
  g.fillStyle = '#76dfd9';
  g.fillText('A    ' + left + '    ·    Cue ' + m.beforeCue, 16, 28, before.width - 32);
  g.fillStyle = '#bda7ff';
  g.fillText('B    ' + right + '    ·    Cue ' + m.afterCue, before.width + 18, 28, before.width - 32);
  g.drawImage(before, 0, 44);
  g.drawImage(after, before.width + 2, 44);
  g.font = '14px sans-serif';
  g.fillStyle = '#ced1df';
  g.fillText(['Open Ambilight', timecode(m.time), seat ? houseLabel(seat) : frameViews[m.camera], source,
    percent(m.delta.changedPct) + ' changed pixels', 'Simulation'].join('    ·    '), 16, page.height - 16, page.width - 32);
  page.toBlob(blob => {
    if (blob) download('Rehearsal-' + m.camera + '-' + Math.round(m.time * 1000) + 'ms.png', blob, 'image/png');
  });
}

const tool = (id: string, symbol: Icon, title: string, label = '') =>
  `<button type="button" id="fr-${id}" title="${title}" aria-label="${title}">${icon(symbol)}${label}</button>`;

/** Two immutable timeline snapshots. Only "Go to frame" moves the Assistant cursor. */
export function openFrameReview({ original, draft, at, music, name, camera, versions, seek, seekLabel, originalLabel = 'Original', initialLayout, guidance, passage, inspected, initialWall, source = original }: Review) {
  const view = document.createElement('dialog');
  view.className = 'frame-review';
  view.setAttribute('aria-labelledby', 'fr-title');
  const initial = Object.hasOwn(frameViews, camera) ? camera : camera === '1' ? 'side' : camera === '6' ? 'audience' : 'front';
  view.innerHTML = `
    <div class="fr-head">
      <h2 id="fr-title">${icon('Columns2', 18)}Compare versions</h2>
      <div class="fr-lens">
        <select id="fr-playback" aria-label="Playback history" title="Include recorded actions and choose how much movement to reconstruct">
          <option value="score">Cue stack</option><option value="take">Take · seek</option>
          <option value="cue">Take · from cue</option><option value="start">Take · from start</option>
        </select>
        <select id="fr-camera" aria-label="Comparison camera">${opts({ ...frameViews, rear: 'Red Rocks seat' }, initial)}</select>
        <select id="fr-wall" aria-label="Video wall source">
          <option value="show">Show wall</option><option value="patch">Patch pixels</option>
        </select>
      </div>
      ${tool('dmx', 'Cable', 'Inspect DMX for this frame', '<span>DMX</span>')}
      ${tool('save', 'Download', 'Save both views as a PNG', '<span>Save pair</span>')}
      ${tool('close', 'X', 'Close comparison')}
    </div>
    <div class="fr-options">
    ${guidance ? `<div class="fr-guidance"><p>${esc(guidance)}</p>
      ${passage ? tool('passage', 'Repeat2', esc(passage.label), esc(passage.label)) : ''}</div>` : ''}
    <div id="fr-seats" hidden>
      <span>Red Rocks · estimated sightline</span>
      <label>Row <input id="fr-row" type="number" step="1" min="1" max="70"></label>
      <label>Seat <input id="fr-seat" type="number" step="1" min="1"></label>
      <select id="fr-eye" aria-label="Eye height"><option value="standing">Standing</option><option value="seated">Seated</option></select>
      <select id="fr-crowd" aria-label="Audience"><option value="seated">Seated crowd</option><option value="standing">Standing crowd</option><option value="empty">Empty venue</option></select>
    </div>
    <div class="fr-tools">
      <label><b>A</b><select id="fr-base" aria-label="Left comparison">
        <option>${esc(originalLabel)}</option>${versions.map(v => '<option>' + esc(v.name) + '</option>').join('')}
      </select></label>
      <div id="fr-modes" role="group" aria-label="Comparison layout">
        <button data-mode="split">Split</button><button data-mode="pair">Pair</button>
        <button data-mode="diff" title="Absolute RGB differences at 3× brightness">Changes</button>
      </div>
      <div class="fr-draft"><span title="${esc(name)}">${esc(name)}</span><b>B</b></div>
    </div>
    </div>
    <div id="fr-stage" data-mode="split">
      <div id="fr-images" role="img" aria-label="Original and proposed lighting"></div>
      <div id="fr-wipe">
        <input id="fr-split" type="range" min="0" max="100" value="50" aria-label="Reveal left image">
        <span aria-hidden="true">‹ ›</span>
      </div>
      <span id="fr-message" role="status">Preparing frames…</span>
    </div>
    <div class="fr-stats">
      <div id="fr-a"></div><div class="fr-reading"><strong id="fr-change" title="Share of pixels differing by at least 8 of 255 in any RGB component"></strong>
        <span id="fr-color" aria-live="polite"></span></div><div id="fr-b"></div>
    </div>
    <div class="fr-transport">
      <div class="fr-motion">
        ${tool('play', 'Play', 'Play comparison')}
        ${tool('listen','VolumeX','Monitor matched recording')}
        <select id="fr-rate" aria-label="Review speed"><option value="1">1×</option><option value="0.5">½×</option><option value="0.25">¼×</option></select>
        <div class="fr-loop" role="group" aria-label="Loop range">
          ${tool('loop', 'Repeat2', 'Loop selection')}
          <button type="button" id="fr-in" title="Mark loop start at this frame (I)">In</button>
          <button type="button" id="fr-out" title="Set exclusive loop end (O)">Out</button>
          <button type="button" id="fr-whole" title="Loop the cue on side B">Cue</button>
          ${tool('reset', 'RotateCcw', 'Clear loop')}
        </div>
        <span id="fr-range"></span>
      </div>
      <div class="fr-track"><div id="fr-ticks"></div><div id="fr-region" hidden></div><div id="fr-marks" aria-hidden="true"></div>
        <input id="fr-scrub" type="range" min="0" step="0.001" aria-label="Comparison time in seconds">
      </div>
      <select id="fr-cue" aria-label="Draft cue"></select>
      <div class="fr-steps">
        ${tool('back-beat', 'SkipBack', 'Back one beat')}${tool('back', 'ArrowLeft', 'Back 25 ms')}
        <output id="fr-time"></output>
        ${tool('next', 'ArrowRight', 'Forward 25 ms')}${tool('next-beat', 'SkipForward', 'Forward one beat')}
      </div>
      <button type="button" id="fr-go">${esc(seekLabel ?? 'Go to frame')} ${icon('ChevronRight')}</button>
    </div>
    <div class="fr-note"><span id="fr-source"></span><span id="fr-history"></span>
      <select id="fr-event" aria-label="Jump to recorded action" hidden></select>
      <span id="fr-limits">Simulation · No live inputs or output</span></div>`;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => view.querySelector<T>('#fr-' + id)!;
  const base = get<HTMLSelectElement>('base'), cues = get<HTMLSelectElement>('cue');
  const lens = get<HTMLSelectElement>('camera'), wall = get<HTMLSelectElement>('wall');
  if (initialWall) wall.value = initialWall;
  if (guidance) {
    base.disabled = !versions.length;
  }
  if (guidance && passage && passage.openStudy) {
    get('go').title = 'Open ' + name + ' at this frame, including any locally saved edits';
    get('close').title = 'Back to guide';
  }
  const scrub = get<HTMLInputElement>('scrub'), split = get<HTMLInputElement>('split');
  const save = get<HTMLButtonElement>('save'), go = get<HTMLButtonElement>('go');
  const dmx = get<HTMLButtonElement>('dmx');
  dmx.onclick = () => {
    if (!pair || !input || dmx.disabled) return;
    openFrameChannels({ before: left, after: draft, source, beforeName: base.value, afterName: name,
      time: pair.metrics.time, music: input, playback: pair.metrics.history });
  };
  const stage = get('stage'), images = get('images'), message = get('message');
  const controller = new AbortController();
  const renderer = new RehearsalRenderer(640, 360);
  let input: Awaited<ReturnType<TraceMusic>> | undefined;
  // Keep recent seeks exact when shuttling across a cut. The two source
  // snapshots and audio stay fixed for this dialog. Four pairs use ~7 MiB.
  const recent = new Map<string, PairedFrame>();
  let left = original, pair: PairedFrame | undefined;
  let until = 0, time = at, timer = 0;
  let audio = '';
  let sample: ReturnType<typeof playerSignal> | undefined;
  const motion = new FrameMotion();
  const excerpt = get<HTMLButtonElement>('passage');
  const play = get<HTMLButtonElement>('play'), listen = get<HTMLButtonElement>('listen');
  const speed = get<HTMLSelectElement>('rate');
  const region = get('region'), range = get('range');
  let loop = cueLoop(0, Math.min(original.duration, draft.duration));
  let audible = false;
  let house: HouseView = { ...seatAt(69), standing: true, crowd: 'seated' };

  function layout(mode: string) {
    stage.dataset.mode = mode;
    for (const button of get('modes').querySelectorAll('button'))
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    get('wipe').hidden = mode !== 'split' || (!pair && !motion.active);
    if (!pair) return;
    const { before, after, metrics: m } = pair;
    if (mode === 'diff') images.replaceChildren(difference(pair));
    else images.replaceChildren(before, after);
    const d = m.delta.color;
    const describe = (label: string) => label === 'uncertain' ? 'Unclear' : label[0].toUpperCase() + label.slice(1);
    const reading = get('color');
    reading.textContent = d.direction === 'uncertain' && d.colorfulnessDirection === 'uncertain' ? 'Color unclear' :
      d.direction === 'similar' && d.colorfulnessDirection === 'similar' ? 'Similar color' :
      [d.direction, d.colorfulnessDirection].filter(s => s !== 'similar' && s !== 'uncertain').map(describe).join(' · ') || 'No clear shift';
    reading.title = 'B vs A · ' + d.reason + ' Warmth ' + d.warmthPoints.toFixed(1) +
      ' pt · Colorfulness ' + d.colorfulnessPoints.toFixed(1) + ' pt';
    get('change').textContent = percent(m.delta.changedPct) + ' changed' + (mode === 'diff' ? ' · 3×' : '');
  }

  function pending(text: string) {
    pair = undefined;
    if (excerpt) excerpt.disabled = true;
    play.disabled = go.disabled = save.disabled = dmx.disabled = true;
    delete images.dataset.time;
    message.textContent = text;
    message.hidden = false;
    get('wipe').hidden = true;
    for (const el of [images, get('a'), get('b'), get('change'), get('color'), get('history'), get('source')]) el.replaceChildren();
  }

  let job: AbortController | undefined;
  let capture: { key: string; frames: PlaybackPair } | undefined;
  let anchor: number | undefined;
  let modeChosen = false;
  const mode = get<HTMLSelectElement>('playback'), actions = get<HTMLSelectElement>('event');
  if (inspected?.start !== undefined) mode.add(new Option('From report', 'report'));

  async function draw() {
    if (!view.open || !input) return;
    const task = job = new AbortController();
    try {
      const moment = [base.selectedIndex, mode.value, anchor, time].join('/');
      const key = [moment, lens.value, wall.value, renderer.seat && JSON.stringify(renderer.seat)].join('/');
      const signal = rehearsalSignal(source, left, draft, input);
      if (mode.value !== 'score' && capture?.key !== moment) {
        const frames = await loadPlaybackPair(left, draft, time, { start: anchor, music: signal },
          task.signal, (done, total) => {
            if (!task.signal.aborted) message.textContent = 'Replaying ' + done.toLocaleString() + ' / ' + total.toLocaleString() + ' frames…';
          });
        if (task.signal.aborted || !view.open) return;
        capture = { key: moment, frames };
      }
      const playback = capture?.key === moment ? capture.frames : undefined;
      pair = recent.get(key) ?? pairedFrame(renderer, left, draft, time, lens.value as RehearsalCamera,
        playback ? undefined : sample?.(time), wall.value as RehearsalWallMode, playback, signal.audio);
      recent.delete(key);
      recent.set(key, pair);
      if (recent.size > 4) recent.delete(recent.keys().next().value!);
      const m = pair.metrics;
      images.setAttribute('aria-label', base.value + ' versus ' + name + ' at ' + timecode(time));
      get('a').innerHTML = meter(m.before, m.beforeCue);
      get('b').innerHTML = meter(m.after, m.afterCue);
      const history = playback?.history;
      const driver = history ? {
        clock: 'Show clock', measured: 'Nightfall analysis', nightfall: SYNTH_STUDY, recording: 'Local recording',
      }[history.audio] + ' · ' + history.sensitivity + '×' : audio;
      get('source').textContent = driver + ' · ' + m.source;
      get('history').textContent = history ? (anchor === undefined ? 'Point seek' :
        'From ' + timecode(history.start) + ' · ' + history.frames.toLocaleString() + (history.frames === 1 ? ' frame at ' : ' frames at ') + history.rate + ' Hz') : '';
      layout(stage.dataset.mode!);
      images.dataset.time = timecode(m.time);
      message.hidden = true;
      if (excerpt) excerpt.disabled = false;
      play.disabled = go.disabled = save.disabled = dmx.disabled = false;
    } catch (error) {
      if (!task.signal.aborted) pending((error as Error).message);
    }
  }

  function updateTime() {
    scrub.value = String(time);
    scrub.style.setProperty('--pct', (100 * time / (until || 1)) + '%');
    scrub.setAttribute('aria-valuetext', timecode(time));
    cues.selectedIndex = cueAt(draft.cues, time);
    get('time').textContent = timecode(time);
  }

  function position(value: number, event = false) {
    stopMotion();
    job?.abort();
    const point = reviewPoint(draft, mode.value as ReviewMode, Math.max(0, Math.min(until, value)),
      until + .001, inspected?.start, event);
    time = point.time;
    mode.value = point.mode;
    anchor = point.anchor;
    if (!event) actions.selectedIndex = 0;
    get('marks').hidden = mode.value === 'score';
    updateTime();
    clearTimeout(timer);
    if (!input || base.selectedIndex < 0) return;
    pending(anchor !== undefined ? 'Replaying…' : 'Rendering…');
    timer = window.setTimeout(draw, 65);
  }

  function updateSeats() {
    wall.disabled = lens.value === 'pixels';
    const canSeat = left.venue.backdrop === 'rock' && draft.venue.backdrop === 'rock';
    lens.querySelector<HTMLOptionElement>('[value=rear]')!.disabled = !canSeat;
    if (!canSeat && lens.value === 'rear') lens.value = 'front';
    const rear = lens.value === 'rear';
    get('seats').hidden = !rear;
    renderer.seat = rear ? house : undefined;
    get<HTMLInputElement>('row').value = String(house.row);
    const seat = get<HTMLInputElement>('seat');
    seat.max = String(endSeat(house.row));
    seat.value = String(house.seat);
  }
  for (const field of ['row','seat'] as const) {
    const el = get<HTMLInputElement>(field);
    el.onchange = () => {
      house = changeSeat(house, field, el.valueAsNumber);
      updateSeats();
      position(time);
    };
  }
  get('eye').onchange = get('crowd').onchange = () => {
    house = { ...house, standing: get<HTMLSelectElement>('eye').value === 'standing',
      crowd: get<HTMLSelectElement>('crowd').value as HouseView['crowd'] };
    updateSeats();
    position(time);
  };

  function monitor() {
    if (!input || !['measured','recording'].includes(input.audio) ||
      [left,draft].some(s => s.beatSha256 !== source.beatSha256 || s.duration !== source.duration)) return;
    const buffer = music.monitor?.();
    return buffer && Math.abs(buffer.duration - source.duration) <= .1 ? buffer : undefined;
  }

  let checkAudio = 0;
  function updateAudio() {
    clearTimeout(checkAudio);
    const available = !!monitor();
    if (!available) audible = false;
    listen.setAttribute('aria-pressed', String(audible));
    listen.innerHTML = icon(audible ? 'Volume2' : 'VolumeX');
    listen.title = audible ? 'Mute comparison' : available ? 'Listen to the matched recording'
      : 'Requires a matching decoded file. Pause any audible desk playback first.';
    listen.setAttribute('aria-label',listen.title);
    listen.setAttribute('aria-disabled', String(!available));
    // A verified track may finish decoding while the comparison is open.
    if (!available && music.monitor && input?.audio === 'measured' && view.open)
      checkAudio = window.setTimeout(() => {
        if (view.open) updateAudio();
      }, 500);
  }

  function updateLoop(note?: string) {
    get('loop').setAttribute('aria-pressed', String(loop.enabled));
    region.hidden = !loop.enabled;
    region.style.left = loop.start / loop.duration * 100 + '%';
    region.style.width = (loop.end - loop.start) / loop.duration * 100 + '%';
    const marked = loop.start || loop.end !== loop.duration;
    range.textContent = note ?? (loop.enabled || marked
      ? (loop.enabled ? 'Loop ' : 'Off · ') + timecode(loop.start) + ' – ' + timecode(loop.end)
      : 'Set In and Out to repeat a passage');
  }
  function stopMotion() {
    motion.stop();
    play.innerHTML = icon('Play');
    play.setAttribute('aria-pressed','false');
    play.title = 'Play comparison (Space)';
    play.setAttribute('aria-label', 'Play comparison');
    delete view.dataset.playing;
  }
  function pause(reason?:string) {
    if (!view.open) return stopMotion();
    // A pause is an exact seek with full metrics. Reuse the confirmed
    // playback pair, even if a newer worker request was still in flight.
    position(time);
    updateLoop(reason);
  }
  function startMotion(start = time) {
    if (!input || !pair || !view.open || motion.active) return;
    updateAudio();
    updateLoop();
    const playbackMode = mode.value as ReviewMode;
    const modeLabel = mode.selectedOptions[0].textContent;
    view.dataset.playing = 'true';
    play.innerHTML = icon('Pause');
    play.setAttribute('aria-pressed','true');
    play.title = 'Pause to inspect this frame';
    play.setAttribute('aria-label','Pause comparison');
    if (excerpt) excerpt.disabled = true;
    go.disabled = save.disabled = dmx.disabled = true;
    pair = undefined;
    actions.selectedIndex = 0;
    get('change').textContent = 'Preparing…';
    get('color').textContent = '';
    get('history').textContent = '';
    get('a').replaceChildren();
    get('b').replaceChildren();
    try {
      motion.play({ left, draft, source, input, sample, renderer, speed: Number(speed.value), time: start, loop,
        camera: lens.value as RehearsalCamera, wall: wall.value as RehearsalWallMode, mode: playbackMode,
        report: inspected?.start, monitor: audible ? monitor() : undefined,
        layout: () => stage.dataset.mode!, pause,
        progress: text => { get('change').textContent = text; },
        paint(a,b,at,signal,playback) {
          if (!view.open) return stopMotion();
          time = at;
          updateTime();
          if (playback) {
            anchor = playbackMode === 'take' ? undefined : playback.history.start;
            capture = { key: [base.selectedIndex, playbackMode, anchor, time].join('/'), frames: playback };
          }
          if (a !== images.firstChild || b !== (images.children[1] ?? undefined))
            images.replaceChildren(...(b ? [a,b] : [a]));
          get('wipe').hidden = stage.dataset.mode !== 'split';
          images.dataset.time = timecode(at);
          images.setAttribute('aria-label', base.value + ' versus ' + name + ' at ' + timecode(at));
          get('a').textContent = 'A · Cue ' + (playback?.beforeCue ?? cueAt(left.cues, at) + 1);
          get('b').textContent = 'B · Cue ' + (playback?.afterCue ?? cueAt(draft.cues, at) + 1);
          get('change').textContent = 'Pause to inspect';
          get('history').textContent = modeLabel;
          get('source').textContent = (audible ? 'Monitor' : 'Muted') + ' · ' + signal;
        },
      });
    } catch (error) {
      pause((error as Error).message);
    }
  }
  stopMotion();
  if (passage && excerpt) excerpt.onclick = () => {
    if (!pair) return;
    loop = { ...loop, start: passage.start, end: passage.end, enabled: true };
    play.focus({ preventScroll: true });
    startMotion(loop.start);
  };
  play.onclick = () => motion.active ? pause() : startMotion();
  listen.onclick = () => {
    if (motion.active) pause();
    audible = !audible;
    updateAudio();
    updateLoop(!monitor() ? listen.title : undefined);
  };
  speed.onchange = () => { if (motion.active) pause(); };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && motion.active) pause();
  }, { signal: controller.signal });

  for (const op of ['in','out','loop','reset','whole'] as const) {
    get(op).onclick = () => {
      if (motion.active) pause();
      try {
        const next = op === 'loop' ? { ...loop, enabled: !loop.enabled }
          : op === 'reset' ? cueLoop(0, loop.duration)
          : op === 'whole' ? reviewCue(draft, time, loop.duration)
          : markLoop(loop, op === 'in' ? 'start' : 'end', time);
        if (next === loop) return updateLoop('Out must be at least 25 ms after In.');
        loop = next;
        updateLoop();
      } catch (error) {
        updateLoop((error as Error).message);
      }
    };
  }

  function events(end: number) {
    const rows = new Map<string, { at: number; label: string; side: string }>();
    for (const [s, side] of [[left, 'A'], [draft, 'B']] as const) {
      const slots = new Map(s.executors?.map(x => [x.id, x.slot]));
      for (const e of s.take ?? []) {
        if (e.at >= end || !slots.has(e.executor)) continue;
        const key = [e.at, slots.get(e.executor), e.action, e.value].join('/');
        const found = rows.get(key);
        if (found) { if (found.side !== side) found.side = 'A+B'; continue; }
        const amount = e.value === undefined ? '' : ' ' + Math.round(e.value * 100) + '%';
        rows.set(key, { at: e.at, side, label: 'Executor ' + slots.get(e.executor) + ' · ' + e.action.toUpperCase() + amount });
      }
    }
    const entries = [...rows.values()].sort((a, b) => a.at - b.at);
    if (!modeChosen) mode.value = inspected?.start !== undefined ? 'report' : inspected || entries.length ? 'take' : 'score';
    actions.hidden = !entries.length;
    get('limits').hidden = !!entries.length;
    actions.replaceChildren(new Option('Jump to action · ' + entries.length, ''));
    const marks = new Set<number>(), options = document.createDocumentFragment();
    for (const e of entries) {
      marks.add(Math.round(1200 * e.at / end));
      options.append(new Option(timecode(e.at) + ' · ' + e.side + ' · ' + e.label, String(e.at)));
    }
    actions.append(options);
    get('marks').innerHTML = Array.from(marks, mark => `<i style="left:${mark / 12}%"></i>`).join('');
  }

  function loadBase() {
    stopMotion();
    job?.abort();
    clearTimeout(timer);
    try {
      left = base.selectedIndex ? versions[base.selectedIndex - 1].read() : original;
      const end = Math.min(left.duration, draft.duration);
      until = Math.max(0, end - .001);
      scrub.max = String(until);
      const shared = draft.cues.filter(c => c.time <= until);
      cues.replaceChildren(...shared.map((c, i) => new Option((i + 1) + ' · ' + c.name, String(c.time))));
      get('ticks').innerHTML = shared.slice(1).map(c => `<i style="left:${100 * c.time / end}%"></i>`).join('');
      events(end);
      if (input) ({ sample, audio } = rehearsalInput(source, left, draft, input));
      if (loop.duration !== end) loop = cueLoop(0, end);
      audible = false;
      updateAudio();
      updateLoop();
      updateSeats();
      position(time);
    } catch (error) {
      base.selectedIndex = -1;
      pending((error as Error).message);
    }
  }

  view.onclose = () => {
    clearTimeout(checkAudio);
    clearTimeout(timer);
    job?.abort();
    controller.abort();
    motion.dispose();
    recent.clear();
    renderer.dispose();
    view.remove();
  };
  get('close').onclick = () => view.close();
  view.onkeydown = event => {
    event.stopPropagation();
    if (event.ctrlKey || event.altKey || event.metaKey || event.repeat ||
      (event.target as Element).matches('select, input, textarea')) return;
    if (event.code === 'Space' && (!(event.target instanceof HTMLButtonElement) || event.target === play)) {
      event.preventDefault();
      play.click();
    } else if (event.code === 'KeyI' || event.code === 'KeyO') {
      event.preventDefault();
      get(event.code === 'KeyI' ? 'in' : 'out').click();
    }
  };
  get('modes').querySelectorAll('button').forEach(b => b.onclick = () => layout(b.dataset.mode!));
  split.oninput = () => {
    get('wipe').style.setProperty('--split', split.value + '%');
    images.style.setProperty('--split', split.value + '%');
    split.setAttribute('aria-valuetext', split.value + '% left');
  };
  mode.onchange = () => { modeChosen = true; position(time); };
  actions.onchange = () => {
    if (!actions.value) return;
    if (mode.value === 'score') mode.value = 'take';
    modeChosen = true;
    position(Number(actions.value), true);
  };
  base.onchange = loadBase;
  lens.onchange = wall.onchange = () => {
    updateSeats();
    position(time);
  };
  cues.onchange = () => position(Number(cues.value));
  scrub.oninput = () => position(scrub.valueAsNumber);
  get('back').onclick = () => position(time - .025);
  get('next').onclick = () => position(time + .025);
  get('back-beat').onclick = () => position(time - 60 / draft.bpm);
  get('next-beat').onclick = () => position(time + 60 / draft.bpm);
  save.onclick = () => { if (pair) savePair(pair, base.value, name, [get('source'), get('history')].map(x => x.textContent).filter(Boolean).join(' · '), renderer.seat); };
  go.onclick = () => {
    if (!pair) return;
    view.close();
    seek(time, pair.metrics.history ? capture?.frames : undefined, base.selectedIndex === 0);
  };
  document.body.append(view);
  view.showModal();
  wall.disabled = lens.value === 'pixels';
  layout(initialLayout ?? (window.matchMedia('(max-aspect-ratio: 3/4)').matches ? 'pair' : 'split'));
  pending('Preparing frames…');
  if (inspected) input = inspected.music;
  loadBase();
  if (inspected) return;
  void music(controller.signal, progress => {
    message.textContent = 'Analysing recording ' + Math.round(progress * 100) + '%';
  }).catch(() => ({ audio: 'clock' as const, sensitivity: 1 })).then(q => {
    if (!view.open) return;
    input = q;
    loadBase();
  });
}
