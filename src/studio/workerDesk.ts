import './assistant.css';
import './workerDesk.css';
import { dialog, esc, clock, icon, toast, download } from './ui';
import { buildPatch, type Patch } from './patch';
import { callLabel } from './callNumbers';
import type { Show } from './model';
import type { Frame } from './engine';
import type { StudioAudio } from './audio';
import { channelName, slotAddress } from './outputReview';
import { patchReview } from './profileDesk';
import type { RoutePlan } from './dmxRoutes';
import { recordingLength, recordingHash } from './nightfallRecording';
import { matchesRecording } from './songTiming';
import { preparePlayerAudio } from './playerAudio';
import {
  unpackPreview,
  type ClockSetup,
  type PlaybackRequest,
  type PlaybackResponse,
  type PreviewPacket,
  type TimingHistory,
} from './playbackClock';

function slotLabels(patch: Patch, u: number) {
  const labels: string[] = Array(512).fill('Unpatched');
  for (const row of patch.rows) {
    const width = row.channels / (row.custom ? 1 : row.fixture.ledCount);
    let start = 0;
    for (const span of row.spans) {
      const slots = span.count * width;
      if (span.universe === u)
        for (let i = 0; i < slots; i++)
          labels[span.channel - 1 + i] = row.fixture.name + ' · ' + channelName(row.fixture, start + i);
      start += slots;
    }
  }
  return labels;
}

type Status = PreviewPacket['status'];
const get = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#wd' + id)!;
const input = (id: string) => get<HTMLInputElement>(id);
const button = (id: string) => get<HTMLButtonElement>(id);
const select = (id: string) => get<HTMLSelectElement>(id);
const text = (id: string, v: string) => {
  const el = get(id);
  if (el.textContent !== v) el.textContent = v;
};
const now = () => performance.timeOrigin + performance.now();
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function openWorkerDesk(
  show: Show,
  audio: StudioAudio,
  address: string,
  routes: { plan: RoutePlan; layout: string } | undefined,
  render: (frame: Frame, status: Status, now: number) => void,
  finish: () => void,
  rehearsal?: { time: number; universe: number },
) {
  const patch = buildPatch(show.fixtures);
  if (!patch.valid || !patch.universes.length)
    throw Error(patch.errors[0] || 'Patch a fixture to monitor output.');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const track = audio.playerTrack,
    file = audio.fileBuffer;
  const measured = show.beatSha256 === recordingHash && Math.abs(show.duration - recordingLength) < 0.001;
  const recording =
    (file
      ? !show.beatSha256 || matchesRecording(show, audio)
      : !!track?.bins && track.beatSha256 === show.beatSha256) &&
    Math.abs(audio.duration - show.duration) <= 0.1;
  const demo = audio.source === 'demo' && !audio.silentClock && !show.beatSha256;
  const source = measured
    ? 'Nightfall · measured'
    : recording
      ? 'Recorded spectrum'
      : demo
        ? 'Nightfall · score'
        : 'Beat grid';
  const canListen =
    !audio.silentClock &&
    (demo || (recording && !!file) || (measured && audio.recordingHash === recordingHash));
  const before = { time: audio.time, loop: audio.loop, muted: audio.muted };
  const savedMaster = show.master;
  const executors = show.executors ?? [];
  const options = show.cues
    .map((c, i) => `<option value="${i + 1}">${callLabel(c, i)} · ${esc(c.name)}</option>`)
    .join('');
  dialog.className = 'wd-desk';
  dialog.setAttribute('aria-label', 'Playback monitor');
  dialog.innerHTML = `
 <div class="wd-house">
 <div class="wd-bar"><strong>${icon('Activity')} Playback monitor</strong><span class="wd-name">${esc(show.name)}</span><b id="wdBadge">Preview only</b></div>
 <div class="wd-overlay"><span id="wdState">Loading</span><strong id="wdLook"></strong><span id="wdNext"></span></div>
 <div id="wdTransport">
 <div class="wd-line"><strong id="wdPosition">00:00.00</strong><input type="range" id="wdTime" aria-label="Show position" min="0" max="${show.duration}" value="0" step=".01"><span id="wdEnd">${clock(show.duration)}</span><select aria-label="Locate cue" id="wdCue">${options}</select></div>
 <div class="wd-line"><button id="wdGo" disabled>GO</button><button id="wdPause" hidden>Pause</button><button id="wdBack" hidden>Back</button>
 <button id="wdReset">Reset</button><button id="wdListen" ${canListen ? '' : 'hidden'} aria-pressed="false">Listen</button><button id="wdBlackout" title="Blackout (B)" disabled>Blackout</button></div>
 <div id="wdMessage" role="status" hidden></div>
 </div>
 </div>
 <div class="wd-rail">
 <div class="wd-banner"><strong>Output inspector</strong><button id="wdClose" aria-label="Close playback monitor">${icon('X')}</button></div>
 <div class="wd-scroll">
 <div class="wd-line wd-source"><select id="wdMode" aria-label="Playback mode"><option value="timeline">Timeline</option><option value="stack">Cue stack</option></select>
 <select id="wdClock" aria-label="Worker frequency"><option value="44">44 Hz</option><option value="40">40 Hz</option></select>
 <span>${source}</span></div>
 <div class="wd-stats"><span>Worker<b id="wdRate">—</b></span><span>Compute<b id="wdCost">—</b></span><span>Max gap<b id="wdGap">—</b></span><span>Skipped<b id="wdMissed">0</b></span></div>
 <details id="wdHistory">
 <summary>Timing history <span id="wdCount"></span></summary>
 <label for="wdEvent">First frame after the gap</label>
 <select id="wdEvent"></select>
 <p id="wdDetail"></p>
 <div class="wd-line"><button id="wdLocate" disabled>Locate in preview</button><button id="wdSaveTiming" disabled>Save JSON</button></div>
 <p id="wdHint"></p>
 <p>Worker clock since reset, including pauses. Skipped ticks are deadlines the worker missed. Previous work includes rendering and sending the preceding frame. Network delivery is unmeasured.</p>
 </details>
 <div class="wd-line wd-universe"><select id="wdUniverse" aria-label="Monitor universe">${patch.universes.map((u, i) => `<option value="${i}">Universe ${u}</option>`).join('')}</select>
 <span>${patch.rows.length} fixtures · ${patch.universes.length} U</span></div>
 <canvas id="wdGrid" width="1024" height="512" tabindex="0" aria-label="512 DMX slots. Use arrow keys to select."></canvas>
 <div class="wd-line wd-read"><b id="wdAddress"></b><span id="wdLabel"></span><strong id="wdValue"></strong></div>
 <div class="wd-line wd-tips"><span>32 slots per row · Click to pin</span><button id="wdPeak">Clear peaks</button></div>
 <div class="wd-group">
 <div class="wd-line"><label for="wdMaster">Grand master</label><input type="range" id="wdMaster" aria-label="Grand master" min="0" max="100" value="${Math.round(savedMaster * 100)}"><b id="wdLevel"></b></div>
 <div class="wd-line"><select aria-label="Speed master" id="wdSpeed">${Array.from({ length: 8 }, (_, i) => `<option value="${i + 1}">Speed master ${i + 1}</option>`).join('')}</select>
 <input type="number" id="wdBpm" aria-label="Linked phaser BPM" placeholder="BPM" min="1" max="1200" step="any"><button id="wdTempo">Apply</button></div>
 <div id="wdBank" ${executors.length ? '' : 'hidden'}>
 <div class="wd-line"><select aria-label="Executor" id="wdExecutor">${executors.map((x) => `<option value="${x.slot}">${x.slot} · ${esc(x.name)}</option>`).join('')}</select><span id="wdActive"></span></div>
 <div class="wd-line"><button id="wdFire">GO</button><button id="wdAssert">Assert</button><button id="wdOff">Off</button><input type="range" aria-label="Executor level" id="wdFader" min="0" max="100"></div></div>
 <div id="wdTake" hidden>Recorded take controls the playbacks.</div>
 </div>
 <div class="wd-group"><div class="wd-line"><strong>Local bridge</strong><span id="wdAck"></span></div>
 <p id="wdNote"></p><button id="wdReview" hidden>Review output</button><button id="wdDisconnect" hidden>Disconnect & reset</button></div>
 <p>Snapshot only · Reset clears performance overrides. Editing resumes on close.</p>
 </div>
 <div id="wdRoute" hidden></div>
 </div>`;
  document.body.classList.add('sa-open', 'wd-open');
  dialog.showModal();
  const abort = new AbortController();
  const { signal } = abort;
  const grid = get<HTMLCanvasElement>('Grid'),
    ctx = grid.getContext('2d')!;
  const slots = new Uint8Array(512),
    peaks = new Uint8Array(512);
  if (rehearsal) {
    select('Clock').value = '40';
    select('Universe').value = String(Math.max(0, patch.universes.indexOf(rehearsal.universe)));
  }
  let selected = 0,
    pinned = false,
    labels = slotLabels(patch, patch.universes[+select('Universe').value]);
  function gridView() {
    ctx.fillStyle = '#0e1018';
    ctx.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 512; i++) {
      const x = (i % 32) * 32,
        y = (i >> 5) * 32;
      const value = slots[i];
      ctx.fillStyle = value
        ? `hsl(${253 - value * 0.31} 70% ${24 + value * 0.155}%)`
        : labels[i] === 'Unpatched'
          ? '#171922'
          : '#282939';
      ctx.fillRect(x + 3, y + 3, 26, 26);
      if (peaks[i] > value + 18) {
        ctx.fillStyle = '#9282c7';
        ctx.fillRect(x + 3, y + 3, 26, 3);
      }
    }
    ctx.lineWidth = 4;
    ctx.strokeStyle = pinned ? '#ffce76' : 'white';
    ctx.strokeRect((selected % 32) * 32 + 2, (selected >> 5) * 32 + 2, 28, 28);
    text('Address', slotAddress(patch.universes[+select('Universe').value], selected + 1));
    text('Label', labels[selected]);
    get('Label').title = labels[selected];
    text('Value', slots[selected] + ' / ' + peaks[selected] + ' pk');
  }
  function pick(e: MouseEvent) {
    const r = grid.getBoundingClientRect();
    selected = Math.min(
      511,
      Math.max(
        0,
        Math.floor(((e.clientY - r.top) * 16) / r.height) * 32 +
          Math.floor(((e.clientX - r.left) * 32) / r.width),
      ),
    );
    gridView();
  }
  grid.onpointermove = (e) => {
    if (!pinned) pick(e);
  };
  grid.onclick = (e) => {
    const old = selected;
    pick(e);
    pinned = !pinned || old !== selected;
    gridView();
  };
  grid.onkeydown = (e) => {
    const delta = ({ ArrowLeft: -1, ArrowRight: 1, ArrowDown: 32, ArrowUp: -32 } as Record<string, number>)[
      e.key
    ];
    if (delta) {
      e.preventDefault();
      selected = Math.min(511, Math.max(0, selected + delta));
      pinned = true;
      gridView();
    }
  };
  button('Peak').onclick = () => {
    peaks.set(slots);
    gridView();
  };
  select('Universe').onchange = () => {
    const index = +select('Universe').value;
    labels = slotLabels(patch, patch.universes[index]);
    peaks.fill(0);
    slots.fill(0);
    send({ kind: 'universe', index });
    gridView();
  };
  let worker: Worker | undefined,
    status: Status | undefined,
    request = 0,
    closing = false,
    ended = false;
  let output: 'preview' | 'opening' | 'connected' | 'stopping' = 'preview',
    timer = 0,
    closingForExit = false;
  let seeking = false,
    listen = false,
    playing = false,
    armedLabel = '',
    lastPaint = -Infinity;
  const speeds = new Map<number, number>(),
    levels = new Map<number, number>();
  let bins = measured ? undefined : recording ? track?.bins : undefined;
  const stack = () => select('Mode').value === 'stack';
  const rate = () => +select('Clock').value as 40 | 44;
  function send(m: PlaybackRequest) {
    worker?.postMessage(m, m.kind === 'credit' ? [m.buffer] : []);
  }
  function notice(s = '') {
    text('Message', s);
    get('Message').hidden = !s;
  }
  function setOutput(state: typeof output) {
    output = state;
    dialog.dataset.output = state;
    select('Clock').disabled = select('Mode').disabled = state !== 'preview' || !get('Route').hidden;
    const live = state === 'connected';
    text(
      'Badge',
      live
        ? 'Sending · ' + armedLabel
        : state === 'preview'
          ? 'Preview only'
          : state === 'opening'
            ? 'Connecting…'
            : 'Stopping…',
    );
    button('Review').hidden = !(
      state === 'preview' &&
      local &&
      rate() === 40 &&
      status?.state === 'ready' &&
      !status.manualBlackout
    );
    button('Disconnect').hidden = state === 'preview' || state === 'stopping';
    text(
      'Note',
      live
        ? 'Keep this window visible. Loss of supervision ends the session.'
        : !local
          ? 'Open Studio locally for supervised output. Preview stays on this device.'
          : rate() !== 40
            ? 'Choose 40 Hz to review network output.'
            : state === 'preview' && status?.state !== 'ready'
              ? 'Reset to review the bridge.'
              : address,
    );
    if (!live) text('Ack', '');
  }
  function quiet() {
    if (playing) {
      audio.pause();
      playing = false;
    }
  }
  function syncAudio() {
    if (!listen || !status || status.state !== 'playing' || status.blackout || stack() || closing)
      return quiet();
    if (!playing || Math.abs(audio.time - status.time) > 0.16) audio.seek(status.time);
    if (playing) return;
    playing = true;
    void audio
      .play()
      .then(() => {
        if (!playing) audio.pause();
      })
      .catch((error) => {
        playing = false;
        listen = false;
        notice(message(error));
      });
  }
  button('Listen').onclick = () => {
    listen = !listen;
    if (listen) {
      audio.loop = false;
      audio.setMuted(false);
    }
    button('Listen').setAttribute('aria-pressed', String(listen));
    text('Listen', listen ? 'Mute' : 'Listen');
    syncAudio();
  };
  let history: TimingHistory = { events: [], omitted: 0 };
  let timing: Pick<PreviewPacket, 'ticks' | 'missed' | 'peakGap'> | undefined;
  const events = select('Event');
  const chosenEvent = () => events.value === 'peak'
    ? history.peak
    : history.events.find(e => e.tick === +events.value);
  function historyView() {
    const choice = events.value;
    const options: HTMLOptionElement[] = [];
    const add = (e: NonNullable<TimingHistory['peak']>, peak: boolean) => {
      const ms = Math.round(e.time * 1000);
      const t = clock(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0');
      const label = callLabel(show.cues[e.cue - 1], e.cue - 1);
      const option = new Option(
        (peak ? 'Longest gap' : e.skipped + ' skipped') + ' · ' + t + ' · Cue ' + label,
        peak ? 'peak' : String(e.tick),
      );
      option.dataset.time = String(e.time);
      options.push(option);
    };
    if (history.peak) add(history.peak, true);
    for (const event of history.events.slice().reverse()) add(event, false);
    events.replaceChildren(...options);
    if (options.some(o => o.value === choice)) events.value = choice;
    events.disabled = !options.length;
    const count = history.events.length + history.omitted;
    text('Count', count ? count + (count === 1 ? ' interruption' : ' interruptions') : 'No skips');
    get('Count').classList.toggle('wd-warn', count > 0);
    eventDetail();
  }
  function eventDetail() {
    const e = chosenEvent();
    text('Detail', e ? show.cues[e.cue - 1].name + ' · ' + e.state +
      (e.blackout ? ' · dark' : '') + ' · ' + e.gapMs.toFixed(1) + ' ms gap · ' + e.skipped +
      ' skipped' + (e.previousWorkMs === null ? '' : ' · ' + e.previousWorkMs.toFixed(1) + ' ms previous work') +
      (history.omitted ? '. Showing the last 64 interruptions and the longest gap.' : '') : 'Waiting for the next frame.');
  }
  events.onchange = eventDetail;
  button('SaveTiming').onclick = () => {
    if (!timing || closing) return;
    download(show.name + '-playback-timing.json', JSON.stringify({
      format: 'open-ambilight.playback-timing.v1', show: show.name, mode: stack() ? 'stack' : 'timeline',
      rate: rate(), ...timing, ...history,
      cues: show.cues.map((c, i) => ({ cue: i + 1, call: callLabel(c, i), name: c.name })),
    }, null, 2));
  };
  button('Locate').onclick = () => {
    const event = chosenEvent();
    if (!event || output !== 'preview' || stack() || closing || button('Locate').disabled) return;
    cmd('seek', event.time);
  };
  function refresh() {
    const busy = closing || output === 'opening' || !status || !get('Route').hidden;
    const blackout = status?.manualBlackout,
      run = status?.state === 'playing',
      paused = status?.state === 'paused';
    const hold = busy || blackout;
    button('SaveTiming').disabled = !timing || closing;
    button('Locate').disabled = !!hold || output !== 'preview' || stack() || run || !events.value;
    text('Hint', output !== 'preview' || stack()
      ? 'Locate is available in Timeline preview only.'
      : run ? 'Pause to locate a gap without moving playback.'
      : 'Locate moves the preview clock. Playback stays stopped until GO or Resume.');
    button('Go').disabled = !!hold || status?.state === 'ended';
    text('Go', stack() ? 'GO' : paused ? 'Resume' : run ? 'Pause' : 'GO');
    button('Pause').hidden = button('Back').hidden = !stack();
    button('Pause').disabled = !!hold || (!run && !paused);
    text('Pause', paused ? 'Resume' : 'Pause');
    button('Back').disabled = !!hold || status?.state === 'ready';
    button('Blackout').disabled = busy;
    text('Blackout', blackout ? 'Restore' : 'Blackout');
    button('Blackout').setAttribute('aria-pressed', String(!!blackout));
    button('Reset').disabled = closing;
    input('Time').hidden = get('End').hidden = stack();
    button('Listen').hidden = !canListen || stack();
    input('Time').disabled = select('Cue').disabled = !!hold;
    input('Master').disabled = button('Tempo').disabled = busy;
    const take = !stack() && !!show.take?.length;
    get('Bank').hidden = take || !executors.length;
    get('Take').hidden = !take;
    for (const id of ['Fire', 'Off', 'Assert', 'Fader']) input(id).disabled = !!hold || !run;
    setOutput(output);
  }
  function paint(m: PreviewPacket, at: number) {
    status = m.status;
    const s = status;
    Object.assign(dialog.dataset, {
      state: s.state,
      ticks: m.ticks,
      blackout: s.blackout,
      skipped: m.missed,
      time: s.time,
      cue: s.cue,
    });
    if (!seeking) {
      input('Time').value = String(s.time);
      fill('Time');
      text('Position', clock(s.time, true));
    }
    if (document.activeElement !== select('Cue')) select('Cue').value = String((stack() && s.next) || s.cue);
    text('State', s.manualBlackout ? 'Blackout' : s.state);
    text('Look', callLabel(show.cues[s.cue - 1], s.cue - 1) + ' · ' + s.name);
    text(
      'Next',
      s.next
        ? 'Next  ' + callLabel(show.cues[s.next - 1], s.next - 1) + '  ' + show.cues[s.next - 1].name
        : '',
    );
    timing = { ticks: m.ticks, missed: m.missed, peakGap: m.peakGap };
    if (m.history) {
      history = m.history;
      historyView();
    }
    if (at - lastPaint >= 200 || m.history) {
      lastPaint = at;
      text('Rate', m.hz ? m.hz.toFixed(1) + ' Hz' : '—');
      text('Cost', m.cost.toFixed(1) + ' ms');
      text('Gap', Math.round(m.peakGap) + ' ms');
      text('Missed', String(m.missed));
      if (output === 'connected') text('Ack', m.fps + ' ack/s');
    }
    if (m.index === +select('Universe').value) {
      slots.set(m.data.subarray(0, 512));
      for (let i = 0; i < 512; i++) peaks[i] = Math.max(peaks[i], slots[i]);
      gridView();
    }
    text('Active', m.handles.includes(+select('Executor').value) ? 'Active' : 'Idle');
    refresh();
    syncAudio();
    render(unpackPreview(patch, m), s, at);
  }
  function fill(id: string) {
    const el = input(id);
    el.style.setProperty('--pct', (el.valueAsNumber / Number(el.max)) * 100 + '%');
  }
  function resetValues() {
    get('Route').hidden = true;
    get('Route').replaceChildren();
    quiet();
    seeking = false;
    status = undefined;
    history = { events: [], omitted: 0 };
    timing = undefined;
    historyView();
    speeds.clear();
    levels.clear();
    input('Bpm').value = '';
    show.master = savedMaster;
    lastPaint = -Infinity;
    input('Master').value = String(Math.round(100 * savedMaster));
    text('Level', input('Master').value + '%');
    fill('Master');
    loadFader();
    Object.assign(dialog.dataset, {
      state: 'loading',
      ticks: 0,
      blackout: true,
      skipped: 0,
      time: 0,
      cue: 0,
      universes: patch.universes.length,
    });
    slots.fill(0);
    peaks.fill(0);
    gridView();
    refresh();
  }
  function start() {
    if (ended) return;
    closing = false;
    setOutput('preview');
    resetValues();
    let w: Worker;
    try {
      w = worker = new Worker(new URL('./playbackClock.worker.ts', import.meta.url), { type: 'module' });
    } catch (e) {
      done(message(e), true);
      return;
    }
    w.onerror = (e) => {
      if (worker === w) done(e.message || 'Worker stopped unexpectedly. Check output independently.', true);
    };
    w.onmessage = ({ data: m }: MessageEvent<PlaybackResponse>) => {
      if (w !== worker) return;
      if (m.kind === 'closed' || m.kind === 'fatal') return done(m.message, m.kind === 'fatal' && !status);
      if (m.kind === 'stopping') {
        if (m.message) notice(m.message);
        closing = true;
        if (!timer) startStopTimeout();
        setOutput('stopping');
        quiet();
        refresh();
        return;
      }
      if (closing) return;
      if (m.kind === 'error') return notice(m.message);
      if (m.kind === 'connected') {
        armedLabel = m.message;
        setOutput('connected');
        refresh();
        return;
      }
      if (m.kind !== 'frame') return;
      request = requestAnimationFrame((at) => {
        if (closing || worker !== w) return;
        try {
          paint(m, at);
          send({ kind: 'credit', buffer: m.data.buffer });
        } catch (e) {
          notice(message(e));
          stop(true);
        }
      });
    };
    const setup: ClockSetup = {
      show,
      mode: stack() ? 'stack' : 'timeline',
      rate: rate(),
      audio: measured ? 'clock' : recording ? 'recording' : demo ? 'nightfall' : 'clock',
      bins,
      sensitivity: audio.sensitivity,
    };
    const locate = rehearsal ? { time: rehearsal.time, index: +select('Universe').value } : undefined;
    rehearsal = undefined;
    send({ kind: 'init', setup, locate });
    send({ kind: 'universe', index: +select('Universe').value });
  }
  function done(problem = '', failed = false) {
    clearTimeout(timer);
    timer = 0;
    cancelAnimationFrame(request);
    worker?.terminate();
    worker = undefined;
    if (problem) notice(problem);
    if (closingForExit) {
      if (ended) return;
      ended = true;
      abort.abort();
      quiet();
      if (problem) toast(problem, 7000);
      audio.loop = before.loop;
      audio.setMuted(before.muted);
      audio.seek(before.time);
      if (dialog.open) dialog.close();
      for (const key of ['output', 'state', 'ticks', 'blackout', 'skipped', 'time', 'cue', 'universes'])
        delete dialog.dataset[key];
      document.body.classList.remove('sa-open', 'wd-open');
      dialog.className = '';
      dialog.replaceChildren();
      finish();
      return;
    }
    if (failed) {
      closing = false;
      setOutput('preview');
      resetValues();
      text('State', 'Stopped');
      dialog.dataset.state = 'stopped';
      return;
    }
    start();
  }
  function stop(exit = false) {
    if (ended) return;
    closingForExit ||= exit;
    if (closing) return;
    quiet();
    if (!worker || output === 'preview') return done();
    closing = true;
    setOutput('stopping');
    refresh();
    send({ kind: 'close' });
    startStopTimeout();
  }
  function startStopTimeout() {
    timer = window.setTimeout(() => done('Stop unconfirmed. Check the bridge independently.', true), 5000);
  }
  function cmd(action: string, value?: number) {
    notice();
    send({ kind: 'command', action, value });
  }
  button('Close').onclick = () => stop(true);
  button('Reset').onclick = button('Disconnect').onclick = () => {
    notice();
    stop();
  };
  button('Go').onclick = () =>
    cmd(
      stack() ? 'go' : status?.state === 'playing' ? 'pause' : status?.state === 'paused' ? 'resume' : 'go',
    );
  button('Pause').onclick = () => cmd(status?.state === 'playing' ? 'pause' : 'resume');
  button('Blackout').onclick = () => cmd(status?.manualBlackout ? 'restore' : 'blackout');
  button('Back').onclick = () => cmd('back');
  input('Time').oninput = () => {
    seeking = true;
    fill('Time');
    text('Position', clock(+input('Time').value, true));
  };
  input('Time').onchange = () => {
    seeking = false;
    cmd('seek', +input('Time').value);
  };
  input('Time').onblur = () => {
    seeking = false;
  };
  select('Cue').onchange = () => {
    const n = +select('Cue').value;
    if (stack()) cmd('load', n);
    else cmd('seek', show.cues[n - 1].time);
    select('Cue').blur();
  };
  select('Mode').onchange = select('Clock').onchange = () => {
    notice();
    stop();
  };
  input('Master').oninput = () => {
    text('Level', input('Master').value + '%');
    show.master = +input('Master').value / 100;
    fill('Master');
    send({ kind: 'master', value: show.master });
  };
  select('Speed').onchange = () => {
    input('Bpm').value = String(speeds.get(+select('Speed').value) ?? '');
  };
  button('Tempo').onclick = () => {
    const master = +select('Speed').value,
      bpm = +input('Bpm').value;
    if (!(bpm >= 1 && bpm <= 1200)) return notice('Enter 1 to 1200 BPM.');
    notice('Applied to phasers linked to speed master ' + master + '.');
    speeds.set(master, bpm);
    send({ kind: 'tempo', master, bpm });
  };
  function loadFader() {
    const slot = +select('Executor').value;
    input('Fader').value = String(
      Math.round(100 * (levels.get(slot) ?? executors.find((x) => x.slot === slot)?.level ?? 1)),
    );
    fill('Fader');
    button('Assert').hidden = executors.find((x) => x.slot === slot)?.trackingPriority === undefined;
  }
  select('Executor').onchange = loadFader;
  for (const [name, action] of [
    ['Fire', 'go'],
    ['Off', 'off'],
    ['Assert', 'assert'],
  ] as const)
    button(name).onclick = () => send({ kind: 'executor', slot: +select('Executor').value, action });
  input('Fader').oninput = () => {
    const slot = +select('Executor').value,
      value = +input('Fader').value / 100;
    levels.set(slot, value);
    fill('Fader');
    send({ kind: 'executor', slot, action: 'level', value });
  };
  button('Review').onclick = () => {
    if (!local || !worker || status?.state !== 'ready' || rate() !== 40 || output !== 'preview') return;
    if (routes && routes.layout !== patch.layoutKey)
      return notice('Review the current patch in Routes first.');
    const { content, blocked } = patchReview(show);
    const pane = get('Route');
    pane.innerHTML = `<h3>Review network output</h3><p>${esc(address)} · ${routes ? routes.plan.routes.length + ' reviewed routes' : 'Bridge routing'} · 40 Hz</p>${content}
   <label class="check"><input type="checkbox" id="wdConfirm">I have exclusive control of this lighting bridge. A hidden window or stalled interface ends output.</label>
   <div class="wd-line"><button id="wdCancel">Cancel</button><button id="wdConnect" disabled>Connect in blackout</button></div>`;
    pane.hidden = false;
    refresh();
    const mode = dialog.querySelector<HTMLInputElement>('#verifiedModes')!;
    const ok = () =>
      !blocked && mode.checked && input('Confirm').checked && document.visibilityState === 'visible';
    mode.onchange = input('Confirm').onchange = () => {
      button('Connect').disabled = !ok();
    };
    button('Cancel').onclick = () => {
      pane.hidden = true;
      refresh();
    };
    button('Connect').onclick = () => {
      if (!ok() || closing || output !== 'preview' || status?.state !== 'ready') return;
      pane.hidden = true;
      pane.replaceChildren();
      notice();
      setOutput('opening');
      refresh();
      send({ kind: 'arm', address, layout: patch.layoutKey, routes: routes?.plan, pulse: now() });
    };
  };
  dialog.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      stop(true);
    },
    { signal },
  );
  dialog.addEventListener('close', () => stop(true), { signal });
  dialog.addEventListener(
    'keydown',
    (e) => {
      if (e.key.toLowerCase() === 'b' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        button('Blackout').click();
      }
    },
    { signal },
  );
  const hide = () => {
    if (!get('Route').hidden) button('Cancel').click();
    if (output !== 'preview') {
      notice('Output stopped when Studio lost visibility.');
      stop();
    }
  };
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) hide();
    },
    { signal },
  );
  window.addEventListener('pagehide', hide, { signal });
  const heartbeat = window.setInterval(() => {
    if (!document.hidden && (output === 'opening' || output === 'connected'))
      send({ kind: 'pulse', pulse: now() });
  }, 180);
  signal.addEventListener('abort', () => clearInterval(heartbeat));
  resetValues();
  if (recording && !measured && file && !bins) {
    select('Clock').disabled = select('Mode').disabled = button('Reset').disabled = true;
    notice('Preparing the recording…');
    void preparePlayerAudio(file, signal)
      .then((data) => {
        if (!ended) {
          bins = data;
          notice();
          start();
        }
      })
      .catch((e) => {
        if (!ended) {
          closingForExit = true;
          done(message(e));
        }
      });
  } else start();
}
