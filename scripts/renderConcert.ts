/** Off-screen Studio timeline preview. Called only by render_concert.py. */
import { nightfallShowcase } from '../src/studio/nightfallShowcase';
import { Stage } from '../src/studio/stage';
import { DemoWall } from '../src/walls/demo';
import { scoreFx } from '../src/studio/fxScore';
import { ShowEngine } from '../src/studio/engine';
import { PlaybackRack } from '../src/studio/executorRuntime';
import { cueAt, validateShow, type Show } from '../src/studio/model';
import { cueDuration } from '../src/studio/transition';
import { activeRoles, demoMap, initialDirection, musicScore, stageMap } from '../src/studio/score';
import { createShow, templates } from '../src/studio/presets';
import { cameraTrack, type Shot } from '../src/studio/cameraTrack';
import { DEMO_RATE, Nightfall, NIGHTFALL_LENGTH } from '../src/studio/nightfall';
import { nightfallRecordingShow, recordingAnalysis, recordingHash, recordingLength } from '../src/studio/nightfallRecording';
import { identifyAudio } from '../src/studio/audioIdentity';
import { playerSignal } from '../src/studio/playerRenderer';
import { createSpectrum, PLAYER_AUDIO_HZ, PLAYER_AUDIO_BINS } from '../src/studio/playerAudioSpectrum';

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

async function send(path: string, data: BodyInit) {
  const response = await fetch(path, { method: 'POST', body: data });
  if (!response.ok) throw Error('Cannot write ' + path);
}

// Both playerSignal and DemoWall use the show's recording identity. A saved
// project alone cannot authenticate --audio. Detach stale links for this
// render only, preserving programmed cues and the original editable show.
function linkedShow(show: Show, hash?: string, duration?: number): Show {
  if (!show.beatSha256 || (hash === show.beatSha256 && duration === show.duration &&
      (hash !== recordingHash || duration === recordingLength))) return show;
  return { ...show, beatSha256: undefined };
}

export async function soundtrack(project: Show, recording: boolean, extended: boolean) {
  const plan = { mode: 'timeline' as const, sensitivity: 1 };
  if (!recording) {
    if (extended) throw Error('Supply the full-length Nightfall recording with --audio.');
    const show = linkedShow(project);
    const [left, right] = new Nightfall(show.bpm).render();
    const stereo = new Float32Array(2 * left.length);
    for (let i = 0; i < left.length; i++) {
      stereo[2 * i] = left[i];
      stereo[2 * i + 1] = right[i];
    }
    await send('/pcm', stereo.buffer);
    return {
      show, rate: DEMO_RATE, duration: NIGHTFALL_LENGTH,
      at: playerSignal({ ...plan, show, audio: 'nightfall' }, new Uint8Array()),
    };
  }
  const context = new OfflineAudioContext(2, 1, 48000);
  const file = new File([await (await fetch('/recording')).blob()], 'recording');
  const bytes = await file.arrayBuffer();
  // decodeAudioData detaches its buffer. Fingerprint the full file first,
  // even when only a few seconds will be exported.
  const hash = project.beatSha256 ? (await identifyAudio(file, bytes)).sha256 : undefined;
  const data = await context.decodeAudioData(bytes);
  if (extended && Math.abs(data.duration - project.duration) > 0.002)
    throw Error(`Nightfall needs the full ${project.duration.toFixed(3)} s recording. Received ${data.duration.toFixed(3)} s.`);
  const linked = linkedShow(project, hash, data.duration);
  if (linked.beatSha256 === recordingHash) {
    console.log('Using verified Nightfall analysis.');
    return { show: linked, rate: 0, duration: linked.duration, at: (time: number) => recordingAnalysis(time, 1) };
  }
  if (linked !== project) console.warn('Recording mismatch. Using the supplied spectrum without recording-linked walls.');
  const spectrum = createSpectrum(data.numberOfChannels);
  const count = Math.ceil(data.duration * PLAYER_AUDIO_HZ);
  const bins = new Uint8Array(count * PLAYER_AUDIO_BINS);
  for (let i = 0; i < count; i++) {
    const end = Math.min(data.length, Math.round((i + 1) * data.sampleRate / PLAYER_AUDIO_HZ));
    bins.set(spectrum.sample(data, end), i * PLAYER_AUDIO_BINS);
  }
  return { show: linked, rate: 0, duration: data.duration, at: playerSignal({ ...plan, show: linked, audio: 'recording' }, bins) };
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
  const showcase = opts.template === 'nightfall-showcase' || opts.template === 'nightfall-redrocks';
  const extended = !opts.show && (showcase || opts.template === 'nightfall-extended');
  if (!opts.show && !extended && opts.template !== 'nightfall' && !Object.hasOwn(templates, opts.template))
    throw Error('Unknown Studio template ' + opts.template);
  const project = validateShow(
    opts.show ?? (showcase ? nightfallShowcase(opts.template === 'nightfall-redrocks' ? 'redrocks' : 'festival')
      : extended ? nightfallRecordingShow()
      : opts.template === 'nightfall' ? nightfallShow() : createShow(opts.template)),
  );
  if (project.venue.backdrop !== 'rock' && opts.cameras?.some(s => s.house))
    throw Error('Audience positions require a Red Rocks stage.');
  const camera = cameraTrack(project.duration, opts.cameras);
  const audio = await soundtrack(project, opts.recording, extended);
  const { show } = audio;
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
    const music = audio.at(t);
    const frame = engine.render({
      show, cue, previous, time: t, cueAge: age, previousAge: previous ? t - previous.time : undefined,
      mix: previous && fade ? Math.min(1, age / fade) : 1, motionTime: t,
      audio: music, blackout: false, executors: take?.read(show, t),
    });
    if (i < 0) continue;
    Object.assign(stage, { house: undefined }, camera(t));
    demoWall.attach(show, t, true, undefined, frame, undefined, music);
    stage.render(demoWall.renderShow(show), frame, '', false, Math.max(0.001, 1000 * t));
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

if (typeof window !== 'undefined') Object.assign(window, { renderConcert });
