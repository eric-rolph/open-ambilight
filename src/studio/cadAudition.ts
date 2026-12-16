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

type Plot = (before: Frame, after: Frame) => void;
type View = { after: Show; row: CadCue; draw: Plot };
export function cadAudition(host: HTMLElement, before: Show, music: TraceMusic, signal: AbortSignal) {
  const find = <T extends HTMLElement = HTMLElement>(name: string) => host.querySelector<T>('#mi-' + name)!;
  const play = find<HTMLButtonElement>('play');
  const step = find<HTMLButtonElement>('step');
  const reset = find<HTMLButtonElement>('start');
  const age = find<HTMLInputElement>('age');
  // Preserve the exact comparison time while editing a draft. The range
  // thumb has fewer positions than a long cue has frames.
  let position = age.valueAsNumber / 1000;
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
  const message = (s: string) => {
    source.textContent = s;
  };
  function stop() {
    playing = false;
    clearTimeout(timer);
    play.textContent = 'Play cue';
    play.setAttribute('aria-pressed', 'false');
  }
  function discard() {
    stop();
    cancelAnimationFrame(scrub);
    prepare?.abort();
    prepare = undefined;
    worker?.terminate();
    worker = undefined;
    pending = false;
    sample = undefined;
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
    message('Review stopped');
    delta.textContent = error instanceof Error ? error.message : String(error);
  }
  function paint() {
    if (!view || !sample) return;
    const { after, draw } = view;
    const { at, age: offset, fraction, mix, delta: d } = sample;
    position = fraction;
    age.value = String(Math.round(fraction * 1000));
    timing.textContent = '+' + offset.toFixed(3) + ' s';
    draw(sample.before, sample.after);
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
    message(clock(at, true) + ' · ' + signalLabels[loaded!.audio] + ' · ' + Math.round(mix * 100) + '% fade');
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
    if (!worker || pending || sample?.last) return;
    pending = true;
    step.disabled = true;
    last = performance.now();
    worker.postMessage({ kind: 'next' } satisfies CadRequest);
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
        pending = false;
        sample = data.sample;
        try {
          paint();
        } catch (error) {
          failure(error);
          return;
        }
        step.disabled = sample.last;
        if (sample.last) stop();
        else if (playing)
          timer = window.setTimeout(advance, Math.max(0, 1000 / PLAYER_RATE - (performance.now() - last)));
      };
      last = performance.now();
      w.postMessage({
        kind: 'start',
        before,
        after,
        music: sound,
        index: row.index,
        fraction: position,
      } satisfies CadRequest);
    } catch (error) {
      if (current()) failure(error);
    }
  }
  function seek() {
    discard();
    if (!view) return;
    const { row, draw, after } = view;
    const independent = row.slot !== undefined;
    controls.hidden = independent;
    info.textContent = independent
      ? 'Isolated playback step · direct recall without music or fades.'
      : 'Shared clock · fades, music analysis and recorded takes. Seeking starts at the requested pose. Playback may slow on complex rigs. No hardware output.';
    delta.textContent = '';
    if (!independent) {
      clearPlots();
      const from = before.cues[row.index].time;
      const length = (before.cues[row.index + 1]?.time ?? before.duration) - from;
      timing.textContent = '+' + (position * length).toFixed(3) + ' s';
      void start();
    } else {
      const a = sampleCadCue(before, row, position);
      const b = sampleCadCue(after, row, position);
      timing.textContent = '+' + a.age.toFixed(3) + ' s';
      message('Playback ' + row.slot + ' · isolated');
      draw(a.frame, b.frame);
    }
  }
  play.onclick = () => {
    if (playing) {
      stop();
      return;
    }
    if ((!worker && !pending) || sample?.last) {
      position = 0;
      age.value = '0';
      seek();
    }
    if (!worker && !pending) return;
    playing = true;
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
    discard();
    step.disabled = true;
    clearPlots();
    message('Locating…');
    delta.textContent = '';
    scrub = requestAnimationFrame(seek);
  };
  function close() {
    discard();
    view = undefined;
  }
  signal.addEventListener('abort', close, { once: true });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) stop();
    },
    { signal },
  );
  return {
    close,
    pause: stop,
    show(next: View) {
      const changed = !view || next.after !== view.after || next.row !== view.row;
      view = next;
      if (!details.open || details.hidden) return close();
      if (changed || next.row.slot !== undefined) seek();
      else paint();
    },
  };
}
