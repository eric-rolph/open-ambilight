import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import type { AudioAnalysisFrame } from '../types';
import type { ArcEvidence } from './arcMusic';
import { ShowEngine, type Frame } from './engine';
import { fileProbe } from './fileProbe';
import { cameraAngles } from './gpu/camera';
import { defaults } from './gpu/quality';
import { Renderer } from './gpu/renderer';
import { clamp, type Show } from './model';
import { recordingAnalysis } from './nightfallRecording';
import { matrixIndex } from './stage';
import { cueDuration } from './transition';
import { clock, icon } from './ui';

// A compact view of actual RGB buffers, one row per strip or fixture bank.
// Sample the same physical emitter order on both sides, without blending the
// ends of separate runs. This also works when a browser has no WebGL context.
function ribbons(canvas: HTMLCanvasElement, frame: Frame, show: Show) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width,
    h = canvas.height;
  ctx.fillStyle = '#090c13';
  ctx.fillRect(0, 0, w, h);
  const rows = show.fixtures.filter((f) => f.enabled);
  if (!rows.length) return;
  const count = Math.min(rows.length, Math.floor(h / 3));
  const dy = (h - 24) / count;
  const height = Math.max(1, Math.min(48, dy * 0.74));
  for (let y = 0; y < count; y++) {
    const f = rows[Math.floor((y * rows.length) / count)];
    const rgb = frame.rgb.get(f.id);
    if (!rgb) continue;
    const samples = Math.min(f.ledCount, w - 24);
    const dx = (w - 24) / samples;
    for (let x = 0; x < samples; x++) {
      const at = 3 * Math.round((x * (f.ledCount - 1)) / Math.max(1, samples - 1));
      ctx.fillStyle = 'rgb(' + rgb[at] + ',' + rgb[at + 1] + ',' + rgb[at + 2] + ')';
      ctx.fillRect(12 + x * dx, 12 + (y + 0.5) * dy - height * 0.5, Math.max(1, dx - 1), height);
    }
  }
}

// This transport has its own engine and canvas. It never touches the desk's
// clock, Web Audio graph, executor rack or output connections.
export function productionPreview(
  host: HTMLElement,
  original: Show,
  track: { buffer?: AudioBuffer; recording?: boolean; bpm: number },
  signal: AbortSignal,
) {
  host.innerHTML = `<div class="eq-line eq-ab">
    <button type="button" id="eq-original" aria-pressed="true">Original</button>
    <button type="button" id="eq-proposed" aria-pressed="false" disabled>Proposed</button>
    <small id="eq-source-note"></small></div>
    <div class="eq-screen"><canvas width="640" height="360" aria-label="Silent cue comparison" style="display:block;width:100%;aspect-ratio:16/9"></canvas></div>
    <div class="eq-line eq-transport">
      <button type="button" id="eq-listen" aria-label="Play cue">${icon('Play', 14)}</button>
      <input type="range" id="eq-scrub" aria-label="Cue preview time" step="any" value="0">
      <output id="eq-time" aria-live="off"></output>
      <button type="button" id="eq-hit" title="Seek to cue accent">Accent</button>
    </div>`;
  const el = <T extends HTMLElement = HTMLElement>(key: string) => host.querySelector<T>('#eq-' + key)!;
  const originalButton = el('original'),
    draftButton = el<HTMLButtonElement>('proposed');
  const play = el('listen'),
    scrub = el<HTMLInputElement>('scrub'),
    hit = el('hit');
  const note = el('source-note'),
    readout = el('time');
  let canvas = host.querySelector('canvas')!;
  const engine = new ShowEngine();
  let gl: WebGL2RenderingContext | null = null,
    renderer: Renderer | undefined;
  let fallback = original.fixtures.every((f) => f.kind === 'strip');
  let prepared: Show['fixtures'] | undefined;
  let draft: Show | undefined,
    proposed = false,
    index = -1,
    meter: ArcEvidence;
  let time = 0,
    start = 0,
    end = 0,
    accent = 0,
    playing = false,
    origin = 0,
    raf = 0;
  const bpm = track.bpm > 0 ? track.bpm : original.bpm;
  const offset = original.beatOffset ?? 0;
  const probe = track.recording
    ? (t: number) => recordingAnalysis(t, 1)
    : track.buffer
      ? fileProbe(track.buffer, bpm, offset, 1)
      : undefined;
  function sample(t: number): AudioAnalysisFrame {
    if (probe) return probe(t);
    // A summary is not a transient map. Drive continuous features and the
    // saved grid only. No fabricated kick, snare or other detected onset.
    const beat = Math.max(0, ((t - offset) * bpm) / 60);
    return {
      ...EMPTY_AUDIO_ANALYSIS,
      active: meter.energy > 0,
      overall: meter.energy / 100,
      bass: meter.bass / 100,
      mid: meter.energy / 100,
      treble: meter.air / 100,
      bands5: [meter.bass, meter.bass, meter.energy, meter.air, meter.air].map(
        (v) => v / 100,
      ) as AudioAnalysisFrame['bands5'],
      bpmEstimate: bpm,
      beatCount: Math.floor(beat),
      beatPhase: beat % 1,
      barBeat: Math.floor(beat) % 4,
      barCount: Math.floor(beat / 4),
    };
  }
  function invalidate() {
    if (!raf && !signal.aborted && index >= 0) raf = requestAnimationFrame(draw);
  }
  function pause() {
    playing = false;
    play.innerHTML = icon('Play', 14);
    play.setAttribute('aria-label', 'Play cue');
  }
  function release() {
    if (gl && !gl.isContextLost()) {
      renderer?.destroy();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    renderer = undefined;
    gl = null;
  }
  function showRibbons() {
    fallback = true;
    release();
    // A canvas cannot switch from WebGL to a 2D context.
    const replacement = canvas.cloneNode() as HTMLCanvasElement;
    canvas.replaceWith(replacement);
    canvas = replacement;
  }
  canvas.addEventListener(
    'webglcontextlost',
    () => {
      if (!fallback && !signal.aborted) {
        showRibbons();
        invalidate();
      }
    },
    { signal },
  );
  function prepare(show: Show) {
    const fixtures = show.fixtures;
    if (prepared?.length === fixtures.length && fixtures.every((f, i) => f === prepared![i])) return;
    engine.prepare(fixtures);
    if (!fallback) {
      try {
        if (!renderer) {
          gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
          if (!gl) throw Error('WebGL unavailable');
          renderer = new Renderer(gl);
        }
        const coords = new Map<string, { x: number; y: number }[]>(),
          matrix = new Map<string, Uint32Array>();
        for (const f of fixtures) {
          const points = computeFixtureLedCoords(f);
          coords.set(f.id, points);
          if (f.kind === 'matrix' && points.length < f.ledCount)
            matrix.set(f.id, matrixIndex(f, points.length));
        }
        renderer.prepare(fixtures, coords, matrix);
      } catch {
        showRibbons();
      }
    }
    prepared = fixtures;
  }
  function draw(now: number) {
    raf = 0;
    if (signal.aborted || index < 0) return;
    if (!host.clientWidth || document.hidden) {
      pause();
      return;
    }
    if (playing) {
      time = Math.min(end, start + Math.max(0, (now - origin) / 1000));
      if (time >= end) pause();
    }
    const show = proposed && draft ? draft : original;
    const cue = show.cues[index],
      previous = show.cues[index - 1];
    const age = time - start,
      fade = cueDuration(cue);
    scrub.value = String(time);
    readout.textContent = clock(time, true);
    scrub.setAttribute('aria-valuetext', clock(time, true));
    try {
      prepare(show);
      // No motionTime. A scrub is an instantaneous focus inspection and
      // must not depend on how many frames the other version has drawn.
      const frame = engine.render({
        show,
        cue,
        previous,
        time,
        fxTime: time,
        cueAge: age,
        previousAge: previous ? time - previous.time : undefined,
        mix: previous && fade ? clamp(age / fade) : 1,
        audio: sample(time),
        blackout: false,
      });
      if (renderer)
        try {
          renderer.draw(
            show,
            frame,
            !show.master,
            cameraAngles[0],
            { ...defaults, quality: 'high' },
            640,
            360,
            1,
            true,
            now,
          );
        } catch {
          showRibbons();
        }
      if (fallback) ribbons(canvas, frame, show);
      const view = fallback ? 'RGB sample' : '3D';
      const source = track.recording
        ? 'Nightfall'
        : track.buffer
          ? 'Local PCM'
          : meter.source
            ? 'Live summary'
            : 'Cue estimates';
      const caption = view + ' · ' + source + ' · Silent';
      if (note.textContent !== caption) note.textContent = caption;
    } catch {
      pause();
      note.textContent = 'Preview unavailable. Check the rig and cue.';
      return;
    }
    if (playing) invalidate();
  }
  function version(useDraft: boolean) {
    proposed = useDraft && !!draft;
    draftButton.disabled = !draft;
    draftButton.setAttribute('aria-pressed', String(proposed));
    originalButton.setAttribute('aria-pressed', String(!proposed));
    invalidate();
  }
  function seek(t: number) {
    pause();
    time = clamp(t, start, end);
    invalidate();
  }
  originalButton.addEventListener('click', () => version(false), { signal });
  draftButton.addEventListener('click', () => version(true), { signal });
  play.addEventListener(
    'click',
    () => {
      if (playing) {
        pause();
        return;
      }
      if (time >= end) time = start;
      playing = true;
      origin = performance.now() - (time - start) * 1000;
      play.innerHTML = icon('Pause', 14);
      play.setAttribute('aria-label', 'Pause cue');
      invalidate();
    },
    { signal },
  );
  scrub.addEventListener('input', () => seek(scrub.valueAsNumber), { signal });
  hit.addEventListener('click', () => seek(accent), { signal });
  const resize = new ResizeObserver(invalidate);
  resize.observe(host);
  document.addEventListener('visibilitychange', () => (document.hidden ? pause() : invalidate()), { signal });
  signal.addEventListener(
    'abort',
    () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
      release();
    },
    { once: true },
  );
  return {
    pause,
    update(next: Show | undefined, at: number, m: ArcEvidence, peak: number) {
      if (signal.aborted || !original.cues[at]) return;
      const choose = proposed || !draft;
      draft = next;
      meter = m;
      const cue = original.cues[at];
      start = cue.time;
      const length = (original.cues[at + 1]?.time ?? original.duration) - start;
      end = start + length - Math.min(0.001, length / 2);
      accent = Number.isFinite(peak) && peak >= start && peak < start + length ? peak : start;
      end = Math.max(end, accent);
      scrub.min = String(start);
      scrub.max = String(end);
      hit.title = 'Seek to ' + clock(accent, true);
      if (index !== at) {
        index = at;
        seek(start + Math.min(length * 0.66, Math.max(cueDuration(cue) + 0.05, 0.4)));
      }
      version(choose);
    },
  };
}
