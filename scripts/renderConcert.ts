/** Off-screen Studio timeline preview. Called only by render_concert.py. */
import { Stage } from '../src/studio/stage';
import { DemoWall } from '../src/walls/demo';
import { scoreFx } from '../src/studio/fxScore';
import { ShowEngine } from '../src/studio/engine';
import { PlaybackRack } from '../src/studio/executorRuntime';
import { cueAt, validateShow, type Show } from '../src/studio/model';
import { cueDuration } from '../src/studio/transition';
import { activeRoles, demoMap, initialDirection, musicScore, stageMap } from '../src/studio/score';
import { createShow, templates } from '../src/studio/presets';
import { cameraAngles, type Viewpoint } from '../src/studio/gpu/camera';
import { DEMO_RATE, Nightfall, NIGHTFALL_LENGTH } from '../src/studio/nightfall';
import { nightfallRecordingShow, recordingAnalysis } from '../src/studio/nightfallRecording';
import { playerSignal } from '../src/studio/playerRenderer';
import { createSpectrum, PLAYER_AUDIO_HZ, PLAYER_AUDIO_BINS } from '../src/studio/playerAudioSpectrum';

type Shot = Viewpoint & { time: number; endYaw?: number; endElevation?: number; endZoom?: number };
type Options = {
  show?: Show;
  template: string;
  cameras?: Shot[];
  recording: boolean;
  start: number;
  length?: number;
  fps: number;
  width: number;
  height: number;
  bitrate: number;
  exposure: number;
};

function director(show: Show, shots?: Shot[]) {
  shots ??= [{ time: 0, ...cameraAngles[0] }];
  if (!Array.isArray(shots) || shots[0]?.time !== 0) throw Error('Start the camera list at zero.');
  for (const [i, shot] of shots.entries()) {
    const { time, yaw, elevation, zoom, endZoom = zoom, endYaw = yaw, endElevation = elevation } = shot;
    if (![time, yaw, elevation, zoom, endYaw, endElevation, endZoom].every(Number.isFinite)
      || time >= show.duration || (i && time <= shots[i - 1].time) || Math.min(zoom, endZoom) <= 0)
      throw Error('Invalid camera ' + (i + 1));
  }
  let i = 0;
  return (t: number) => {
    while (shots[i + 1]?.time <= t) i++;
    const { time, yaw, elevation, zoom, endYaw = yaw, endElevation = elevation, endZoom = zoom } = shots[i];
    const x = (t - time) / ((shots[i + 1]?.time ?? show.duration) - time);
    const m = x * x * (3 - 2 * x);
    return {
      yaw: yaw + (endYaw - yaw) * m,
      elevation: elevation + (endElevation - elevation) * m,
      zoom: zoom + (endZoom - zoom) * m,
    };
  };
}

async function send(path: string, data: BodyInit) {
  const response = await fetch(path, { method: 'POST', body: data });
  if (!response.ok) throw Error('Cannot write ' + path);
}

async function soundtrack(show: Show, recording: boolean, extended: boolean) {
  const plan = { mode: 'timeline' as const, sensitivity: 1, show };
  if (!recording) {
    if (extended) throw Error('Supply the full-length Nightfall recording with --audio.');
    const [left, right] = new Nightfall(show.bpm).render();
    const stereo = new Float32Array(2 * left.length);
    for (let i = 0; i < left.length; i++) {
      stereo[2 * i] = left[i];
      stereo[2 * i + 1] = right[i];
    }
    await send('/pcm', stereo.buffer);
    return {
      rate: DEMO_RATE, duration: NIGHTFALL_LENGTH,
      at: playerSignal({ ...plan, audio: 'nightfall' }, new Uint8Array()),
    };
  }
  const context = new OfflineAudioContext(2, 1, 48000);
  const data = await context.decodeAudioData(await (await fetch('/recording')).arrayBuffer());
  if (extended) {
    // Match Studio's measured envelopes on partial renders and after seeks.
    // Check the entire recording before applying --start or --length.
    if (Math.abs(data.duration - show.duration) > 0.002)
      throw Error(`Nightfall needs the full ${show.duration.toFixed(3)} s recording. Received ${data.duration.toFixed(3)} s.`);
    return { rate: 0, duration: show.duration, at: (time: number) => recordingAnalysis(time, 1) };
  }
  const spectrum = createSpectrum(data.numberOfChannels);
  const count = Math.ceil(data.duration * PLAYER_AUDIO_HZ);
  const bins = new Uint8Array(count * PLAYER_AUDIO_BINS);
  for (let i = 0; i < count; i++) {
    const end = Math.min(data.length, Math.round((i + 1) * data.sampleRate / PLAYER_AUDIO_HZ));
    bins.set(spectrum.sample(data, end), i * PLAYER_AUDIO_BINS);
  }
  return { rate: 0, duration: data.duration, at: playerSignal({ ...plan, audio: 'recording' }, bins) };
}

// Keep the original two-minute concert and synthesized WAV export available.
function nightfallShow() {
  const rig = createShow('amphitheatre');
  const groups = activeRoles(rig.fixtures);
  const map = demoMap(rig.duration, rig.bpm);
  const score = musicScore('prism', 0, rig.bpm, map.moments, groups);
  rig.name = 'Nightfall';
  rig.cues = stageMap(map, score, { ...initialDirection, rainbow: 'finale', framing: 'rig' }, groups);
  rig.effects = scoreFx(rig, 'festival', map).filter(f => f.kind === 'laser');
  return rig;
}

async function renderConcert(opts: Options) {
  const { width, height, fps, start, bitrate } = opts;
  const extended = !opts.show && opts.template === 'nightfall-extended';
  if (!opts.show && !extended && opts.template !== 'nightfall' && !Object.hasOwn(templates, opts.template))
    throw Error('Unknown Studio template ' + opts.template);
  const show = validateShow(
    opts.show ?? (extended ? nightfallRecordingShow()
      : opts.template === 'nightfall' ? nightfallShow() : createShow(opts.template)),
  );
  const camera = director(show, opts.cameras);
  const audio = await soundtrack(show, opts.recording, extended);
  const duration = Math.min(audio.duration - start, show.duration - start, opts.length ?? Infinity);
  const count = Math.ceil(duration * fps - 1e-7);
  if (count < 1) throw Error('No audio and show overlap at this time.');
  // FFmpeg receives bare Annex B and stamps it at fps. Disallow reordering
  // and check every timestamp so a dropped or late frame cannot slip the edit.
  const config: VideoEncoderConfig = {
    codec: 'avc1.64002a', avc: { format: 'annexb' }, width, height, bitrate, framerate: fps,
    latencyMode: 'realtime', hardwareAcceleration: 'prefer-hardware',
  };
  if (!(await VideoEncoder.isConfigSupported(config)).supported) config.hardwareAcceleration = 'no-preference';
  if (!(await VideoEncoder.isConfigSupported(config)).supported) throw Error('H.264 WebCodecs unavailable.');
  const timestamp = (i: number) => Math.round(i * 1e6 / fps);
  let received = 0;
  let failed: Error | undefined;
  let chunks: Uint8Array<ArrayBuffer>[] = [];
  const encoder = new VideoEncoder({
    output(chunk) {
      if (chunk.timestamp !== timestamp(received)) failed ??= Error('Frame order changed at ' + received);
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      chunks.push(bytes);
      received++;
    },
    error(e) { failed = e; },
  });
  encoder.configure(config);
  const pointer = document.createElement('canvas');
  pointer.width = width;
  pointer.height = height;
  document.body.append(pointer);
  const stage = new Stage(pointer);
  const demoWall = new DemoWall(stage);
  stage.gpu.settings.quality = 'cinema';
  stage.gpu.settings.exposure = opts.exposure;
  stage.gpu.settings.room = Math.min(1, 2 ** -opts.exposure);
  stage.prepare(show.fixtures);
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const take = show.take?.length ? new PlaybackRack() : undefined;
  const layer = stage.gpu.layer;
  let gl: WebGL2RenderingContext;
  const before = performance.now();
  // Warm up yokes and filters on partial exports. Always sample at exact frame times.
  for (let i = -Math.min(Math.floor(start * fps), 4 * fps); i < count; i++) {
    const t = start + i / fps;
    const index = cueAt(show.cues, t);
    const cue = show.cues[index], age = t - cue.time;
    const previous = show.cues[index - 1], fade = cueDuration(cue);
    const frame = engine.render({
      show, cue, previous, time: t, cueAge: age, previousAge: previous ? t - previous.time : undefined,
      mix: previous && fade ? Math.min(1, age / fade) : 1, motionTime: t,
      audio: audio.at(t), blackout: false, executors: take?.read(show, t),
    });
    if (i < 0) continue;
    Object.assign(stage, camera(t));
    if (!opts.show) demoWall.attach(show, t, true);
    stage.render(show, frame, '', false, Math.max(0.001, 1000 * t));
    demoWall.detach();
    if (!stage.gpu.active || layer.width !== width || layer.height !== height)
      throw Error('Cannot render stage at this size. ' + stage.gpu.details);
    if (i === 0) {
      gl = layer.getContext('webgl2')!;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      console.log(
        stage.gpu.details,
        ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        config.hardwareAcceleration,
      );
    }
    const video = new VideoFrame(layer, { timestamp: timestamp(i), duration: timestamp(i + 1) - timestamp(i) });
    encoder.encode(video, { keyFrame: i % (2 * fps) === 0 });
    video.close();
    // Bound GPU and Playwright queues even on a multi-minute export.
    if ((i + 1) % 24 === 0 || i + 1 === count) {
      await encoder.flush();
      if (failed) throw failed;
      if (received !== i + 1 || gl!.isContextLost()) throw Error('Frame lost at ' + i);
      const blob = new Blob(chunks);
      chunks = [];
      await send('/video', blob);
      if (received % 240 === 0 || received === count) {
        const speed = (received * 1000 / (performance.now() - before)).toFixed(1);
        console.log(received + '/' + count + ' frames, ' + speed + ' fps');
      }
    }
  }
  encoder.close();
  stage.gpu.destroy();
  return { count, duration, rate: audio.rate };
}

Object.assign(window, { renderConcert });
