import { beamPanel, type BeamTransfer } from './cadBeamPanel';
import type { Frame } from './engine';
import type { Show } from './model';
import type { CadCue } from './mvrCadChoreography';
import type { CadRequest, CadResponse } from './cadTimeline.worker';
import type { CadTimeline } from './cadTimeline';
import type { TraceMusic } from './outputPanel';
import type { TraceMusicData } from './outputTrace';
import { sampleCadCue } from './mvrCadPreview';
import { PLAYER_RATE } from './playerPackage';
import { signalLabels, channelName, slotAddress } from './outputReview';
import { clock } from './ui';
import { cadStagePanel } from './cadStagePanel';
import { cadLoop } from './cadLoop';
import { channelPanel, type ChannelOwners } from './cadChannelPanel';
import { packCadChannels, type CadChannels } from './cadChannels';
import { buildPatch, encodeDmx } from './patch';

type Plot = (before: Frame, after: Frame, owners?: ChannelOwners) => void;
type Recall = ReturnType<typeof sampleCadCue>;
type View = { transfer?: BeamTransfer; after: Show; row: CadCue; highlight?: string; draw: Plot };
export function cadAudition(host: HTMLElement, before: Show, music: TraceMusic, signal: AbortSignal) {
  const find = <T extends HTMLElement = HTMLElement>(name: string) => host.querySelector<T>('#mi-' + name)!;
  const play = find<HTMLButtonElement>('play');
  const step = find<HTMLButtonElement>('step');
  const reset = find<HTMLButtonElement>('start');
  const age = find<HTMLInputElement>('age');
  // Preserve the exact comparison time while editing a draft. The range
  // thumb has fewer positions than a long cue has frames.
  let position = age.valueAsNumber / 1000;
  const history = find<HTMLButtonElement>('history');
  const fromStart = () => !history.hidden && history.getAttribute('aria-pressed') === 'true';
  const timing = find('seconds');
  const source = find('signal');
  const delta = find('delta');
  const info = find('caption');
  const controls = find('transport');
  const details = find<HTMLDetailsElement>('audition');
  let view: View | undefined, sample: CadTimeline['current'] | undefined;
  let worker: Worker | undefined,
    pending = false,
    playing = false,
    loaded: TraceMusicData | undefined;
  let prepare: AbortController | undefined;
  let timer = 0,
    last = 0;
  let scrub = 0;
  const loop = cadLoop(find('loop'));
  let pair: { a: Recall; b: Recall } | undefined;
  let serial = 0;
  let selection: ChannelOwners | undefined;
  const aim = find<HTMLSelectElement>('aim');
  aim.value = before.outputAimPreview ? 'motor' : 'design';
  const motor = () => aim.value === 'motor';
  function frames() {
    return motor()
      ? [sample?.motorBefore ?? pair?.a.motor, sample?.motorAfter ?? pair?.b.motor]
      : [sample?.before ?? pair?.a.frame, sample?.after ?? pair?.b.frame];
  }
  const beams = beamPanel(host, before, () => draw(selection), (tick) => {
    if (!worker || pending || playing || !sample) return;
    serial++;
    pending = true;
    step.disabled = true;
    stage.busy(true);
    beams.busy(true);
    const replay = fromStart() ? 'Replaying from show start…' : 'Replaying from cue start…';
    channels.clear(replay);
    message(replay);
    worker.postMessage({ kind: 'replay', tick } satisfies CadRequest);
  });
  let transferPair: ChannelOwners | undefined;
  const effectiveOwners = () => selection ?? transferPair;
  function plot() {
    const [a, b] = frames();
    if (a && b) view?.draw(a, b, effectiveOwners());
  }
  function labelAim() {
    find('aim-note').textContent = motor()
      ? 'DMX aim shows simulated motor targets before channel rounding. No hardware output.'
      : 'Design aim includes simulated audience sweeps. Choose DMX aim to check motor targets.';
  }
  labelAim();
  aim.onchange = () => { labelAim(); draw(selection); };
  const stage = cadStagePanel(host, before, plot);
  function draw(owners?: ChannelOwners) {
    selection = owners;
    if (!view) return;
    const [a, b] = frames();
    if (!a || !b) return;
    const id = view.highlight;
    transferPair = beams.draw(view, a, b, motor(), pending || playing, loaded, sample?.age, sample?.fromStart);
    find('highlight').hidden = !!effectiveOwners();
    const visible = stage.draw({
      after: view.after, a, b, at: sample?.at ?? pair!.a.age, wallMusic: sample?.wallMusic,
      isolated: view.row.slot !== undefined, motorAim: motor(),
      owners: effectiveOwners() ?? (id ? { before: id, after: id } : undefined),
    });
    if (!visible) plot();
  }
  const channels = channelPanel(find<HTMLDetailsElement>('channels'), pause, draw);
  function receive(packet: CadChannels, request: number) {
    if (!view || request !== serial || playing || pending || !channels.open) return;
    const { after, row } = view;
    channels.show({
      before,
      after,
      packet,
      row,
      proposal: find('proposed-label').textContent ?? 'Proposed',
      age: sample?.age ?? packet.at,
    });
  }
  function inspect() {
    if (!view || !channels.open || pending || playing || !details.open || details.hidden) return;
    const request = ++serial;
    if (worker && sample) worker.postMessage({ kind: 'channels', request } satisfies CadRequest);
    else if (pair) {
      try {
        const { a, b } = pair;
        const left = buildPatch(before.fixtures),
          right = buildPatch(view.after.fixtures);
        receive(
          packCadChannels(
            left,
            right,
            encodeDmx(left, a.frame.rgb, false, a.outputAim),
            encodeDmx(right, b.frame.rgb, false, b.outputAim),
            a.age,
          ),
          request,
        );
      } catch (error) {
        channels.clear(error instanceof Error ? error.message : 'Cannot compare these channels.');
      }
    }
  }
  function pause() {
    stop();
    inspect();
  }
  const message = (s: string) => {
    source.textContent = s;
  };
  function stop() {
    playing = false;
    stage.busy(pending);
    beams.busy(pending);
    clearTimeout(timer);
    play.textContent = 'Play cue';
    play.setAttribute('aria-pressed', 'false');
  }
  function discard(keepDraft = false) {
    stop();
    cancelAnimationFrame(scrub);
    prepare?.abort();
    prepare = undefined;
    worker?.terminate();
    worker = undefined;
    pending = false;
    sample = undefined;
    pair = undefined;
    stage.clear();
    transferPair = undefined;
    if (keepDraft) beams.suspend();
    else beams.clear();
    serial++;
    channels.clear();
    loop.pending();
    step.disabled = false;
  }
  function clearPlots() {
    for (const name of ['before', 'after']) {
      const canvas = find<HTMLCanvasElement>(name);
      canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }
  function failure(error: unknown) {
    discard();
    clearPlots();
    step.disabled = true;
    channels.clear('Review stopped');
    message('Review stopped');
    delta.textContent = error instanceof Error ? error.message : String(error);
  }
  function paint() {
    if (!view || !sample) return;
    const { after } = view;
    const { at, age: offset, fraction, mix, delta: d } = sample;
    position = fraction;
    age.value = String(Math.round(fraction * 1000));
    timing.textContent = '+' + offset.toFixed(3) + ' s';
    draw(selection);
    const peak = d.peak;
    const change = peak
      ? [
          'U' + slotAddress(peak.universe, peak.channel),
          before.fixtures[peak.beforeOwner].name,
          channelName(before.fixtures[peak.beforeOwner], peak.beforeSlot),
          ...(before.fixtures[peak.beforeOwner].id !== after.fixtures[peak.afterOwner].id ||
          peak.beforeSlot !== peak.afterSlot
            ? [
                '→ ' +
                  after.fixtures[peak.afterOwner].name +
                  ' · ' +
                  channelName(after.fixtures[peak.afterOwner], peak.afterSlot),
              ]
            : []),
          peak.from + ' → ' + peak.to,
        ].join(' · ')
      : '';
    message(clock(at, true) + ' · ' + signalLabels[loaded!.audio] + ' · ' + Math.round(mix * 100) + '% fade' +
      (sample.fromStart ? ' · From show start' : ''));
    delta.textContent = [
      d.changed.toLocaleString() + ' of ' + d.compared.toLocaleString() + ' shared DMX slots changed',
      d.assigned ? d.assigned + ' added' : '',
      d.released ? d.released + ' released' : '',
      d.reassigned ? d.reassigned + ' reassigned' : '',
      change ? 'Largest change · ' + change : '',
    ]
      .filter(Boolean)
      .join('   /   ');
  }
  function advance() {
    if (!worker || pending || !sample) return;
    const back = playing ? loop.next(sample.age) : undefined;
    if (back === undefined && sample.last) return pause();
    if (back !== undefined && Math.abs(back - sample.fraction) < 1e-12) {
      // A one-frame loop holds its pose without starting a new pair of players.
      timer = window.setTimeout(advance, 1000 / PLAYER_RATE);
      return;
    }
    if (!playing) channels.clear();
    stage.busy(true);
    beams.busy(true);
    pending = true;
    step.disabled = true;
    last = performance.now();
    worker.postMessage(
      back !== undefined
        ? ({ kind: 'locate', fraction: back } satisfies CadRequest)
        : ({ kind: 'next' } satisfies CadRequest),
    );
  }
  async function start() {
    if (!view || view.row.slot !== undefined) return;
    const { row, after } = view;
    const request = (prepare = new AbortController());
    const current = () =>
      !signal.aborted && !request.signal.aborted && request === prepare && details.open && !details.hidden;
    pending = true;
    step.disabled = true;
    message('Preparing timeline…');
    delta.textContent = '';
    try {
      const sound =
        loaded ??
        (await music(request.signal, (n) => {
          if (current()) message('Preparing music · ' + Math.round(100 * n) + '%');
        }));
      if (!current()) return;
      loaded = sound;
      const w = (worker = new Worker(new URL('./cadTimeline.worker.ts', import.meta.url), {
        type: 'module',
      }));
      w.onerror = (e) => {
        if (current()) failure(e.message || 'Could not open comparison worker.');
      };
      w.onmessage = ({ data }: MessageEvent<CadResponse>) => {
        if (!current()) return;
        if ('error' in data) return failure(data.error);
        if ('progress' in data) {
          message('Replaying from show start · ' + Math.floor(data.progress * 100) + '%');
          return;
        }
        if ('channels' in data) return receive(data.channels, data.request);
        pending = false;
        stage.busy(playing);
        sample = data.sample;
        try {
          loop.sample(sample.age);
          paint();
        } catch (error) {
          failure(error);
          return;
        }
        step.disabled = sample.last;
        if (sample.last && !loop.enabled) stop();
        if (!playing) inspect();
        else timer = window.setTimeout(advance, Math.max(0, 1000 / PLAYER_RATE - (performance.now() - last)));
      };
      last = performance.now();
      w.postMessage({
        kind: 'start',
        before,
        after,
        music: sound,
        index: row.index,
        fraction: position,
        fromStart: fromStart(),
      } satisfies CadRequest);
    } catch (error) {
      if (current()) failure(error);
    }
  }
  function seek() {
    discard(true);
    if (!view) return;
    const { row, after } = view;
    const independent = row.slot !== undefined;
    controls.hidden = independent;
    history.hidden = independent;
    info.textContent = independent
      ? 'Isolated playback step · direct recall without music or fades.'
      : fromStart()
        ? 'Both rigs replay earlier motion. Frames align to this GO every 25 ms. Motor rehearsal uses the song clock. Seeking and looping may pause. No hardware output.'
        : 'Shared clock · fades, music analysis and recorded takes. Seeking starts at the requested pose. Playback may slow on complex rigs. No hardware output.';
    delta.textContent = '';
    if (!independent) {
      clearPlots();
      const from = before.cues[row.index].time;
      const length = (before.cues[row.index + 1]?.time ?? before.duration) - from;
      loop.cue(row.index, length);
      timing.textContent = '+' + (position * length).toFixed(3) + ' s';
      void start();
    } else {
      loop.clear();
      const a = sampleCadCue(before, row, position);
      const b = sampleCadCue(after, row, position);
      timing.textContent = '+' + a.age.toFixed(3) + ' s';
      message('Playback ' + row.slot + ' · isolated');
      stage.busy(false);
      pair = { a, b };
      draw(selection);
      inspect();
    }
  }
  history.onclick = () => {
    history.setAttribute('aria-pressed', String(!fromStart()));
    seek();
    beams.resetScan();
  };
  play.onclick = () => {
    if (playing) return pause();
    if ((!worker && !pending) || (sample?.last && !loop.enabled)) {
      position = 0;
      age.value = '0';
      seek();
    }
    if (!worker && !pending) return;
    playing = true;
    stage.busy(true);
    beams.busy(true);
    serial++;
    channels.clear('Pause rehearsal to inspect the current frame.');
    play.textContent = 'Pause';
    play.setAttribute('aria-pressed', 'true');
    advance();
  };
  step.onclick = () => {
    stop();
    advance();
  };
  reset.onclick = () => {
    position = 0;
    age.value = '0';
    seek();
  };
  age.oninput = () => {
    position = age.valueAsNumber / 1000;
    discard(true);
    step.disabled = true;
    clearPlots();
    message('Locating…');
    delta.textContent = '';
    scrub = requestAnimationFrame(seek);
  };
  function close() {
    discard();
    view = undefined;
    stage.close();
    channels.reset();
    loop.clear();
  }
  signal.addEventListener('abort', close, { once: true });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden && playing) pause();
    },
    { signal },
  );
  return {
    close,
    pause,
    // Address the shot on the same continuous clock as the cue worker.
    // The thousand-step range thumb is only a readout, never the seek source.
    wallShot(index: number, at: number) {
      const start = before.cues[index].time;
      const end = before.cues[index + 1]?.time ?? before.duration;
      position = (at - start) / (end - start);
      age.value = String(Math.round(position * 1000));
      stage.compareArt();
      if (view?.row.index === index && view.row.slot === undefined) seek();
    },
    show(next: View) {
      const changed = !view || next.after !== view.after || next.row !== view.row;
      view = next;
      if (!details.open || details.hidden) return close();
      if (changed) {
        beams.clear();
        seek();
      }
      else if (pair) draw(selection);
      else paint();
    },
  };
}
