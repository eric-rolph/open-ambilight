import { changes, compareVisual, measure, type Sample, type Visual } from './referenceMetrics';

export type Crop = { x: number; y: number; w: number; h: number };
type Source = HTMLVideoElement | HTMLImageElement;
export type ReferenceReader = {
  readonly element: Source;
  readonly width: number;
  readonly height: number;
  /** Seconds. A single still has duration zero. */
  readonly duration: number;
  seek(time: number, signal: AbortSignal): Promise<void>;
  close(): void;
};

const maxSamples = 900;
const edge = 192;
const surfaces = new WeakMap<Source | HTMLCanvasElement, CanvasRenderingContext2D>();

/** Install listeners before touching src or currentTime. A late seeked from
 * a previous target must not complete a seek while the decoder is still busy. */
function decode(
  element: Source,
  signal: AbortSignal,
  events: string[],
  ready: () => boolean,
  start: () => void,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timeout = setTimeout(
      () => finish(() => reject(Error('Reference decoding timed out. Try a shorter clip or another codec.'))),
      15000,
    );
    function finish(done: () => void) {
      clearTimeout(timeout);
      for (const event of events) element.removeEventListener(event, check);
      element.removeEventListener('error', fail);
      signal.removeEventListener('abort', cancel);
      done();
    }
    const cancel = () => finish(() => reject(signal.reason));
    const fail = () =>
      finish(() => reject(Error('Cannot decode this reference. Try an MP4, WebM, JPEG or PNG.')));
    const check = () => {
      if (ready()) finish(resolve);
    };
    for (const event of events) element.addEventListener(event, check);
    element.addEventListener('error', fail);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      start();
    } catch {
      fail();
    }
  });
}

function dimensions(source: Source | HTMLCanvasElement) {
  if ('videoWidth' in source) return [source.videoWidth, source.videoHeight];
  if ('naturalWidth' in source) return [source.naturalWidth, source.naturalHeight];
  return [source.width, source.height];
}

function seekVideo(video: HTMLVideoElement, time: number, signal: AbortSignal) {
  video.pause();
  if (video.error) throw Error('Cannot decode this part of the reference.');
  const ready = () => !video.seeking && video.readyState >= 2;
  if (ready() && Math.abs(video.currentTime - time) < 1e-6) return;
  return decode(video, signal, ['seeked', 'loadeddata', 'canplay'], ready, () => {
    video.currentTime = time;
  });
}

/** A reader owns its object URL until close. Opening and scrubbing never
 * start playback, and the URL is never included in any sample. */
export async function openReference(file: File, signal: AbortSignal): Promise<ReferenceReader> {
  signal.throwIfAborted();
  const kind = file.type.split(';')[0].trim();
  const videoFile =
    kind && kind !== 'application/octet-stream'
      ? /^video\/(mp4|webm|quicktime|ogg|x-m4v)$/i.test(kind)
      : /\.(mp4|webm|mov|ogv|m4v)$/i.test(file.name);
  const still =
    kind && kind !== 'application/octet-stream'
      ? /^image\/(jpe?g|png|webp|avif|bmp)$/i.test(kind)
      : /\.(jpe?g|png|webp|avif|bmp)$/i.test(file.name);
  if (!file.size || (!videoFile && !still))
    throw Error('Choose a local video or a still image such as JPEG or PNG.');
  const video = videoFile ? document.createElement('video') : undefined;
  const element = video ?? document.createElement('img');
  const url = URL.createObjectURL(file);
  let closed = false;
  let active: AbortController | undefined;
  function close() {
    if (closed) return;
    closed = true;
    active?.abort();
    surfaces.delete(element);
    video?.pause();
    element.removeAttribute('src');
    video?.load();
    URL.revokeObjectURL(url);
  }
  try {
    if (video) {
      video.defaultMuted = video.muted = video.playsInline = true;
      video.preload = 'auto';
    }
    await decode(
      element,
      signal,
      [video ? 'loadeddata' : 'load'],
      () => true,
      () => {
        element.src = url;
      },
    );
    signal.throwIfAborted();
    const [width, height] = dimensions(element);
    if (!width || !height) throw Error('Choose a reference with a visible picture.');
    // Some locally recorded WebMs lack a duration header. Seeking to the
    // media end lets the browser index the last frame without playing audio.
    if (video?.duration === Infinity) {
      await seekVideo(video, Number.MAX_SAFE_INTEGER, signal);
      signal.throwIfAborted();
      await seekVideo(video, 0, signal);
      signal.throwIfAborted();
    }
    const duration = video?.duration ?? 0;
    if (video && (!Number.isFinite(duration) || duration <= 0))
      throw Error('Choose a video with a finite duration.');
    return {
      element,
      width,
      height,
      duration,
      close,
      async seek(time, request) {
        request.throwIfAborted();
        if (closed) throw Error('This reference has been closed.');
        if (!Number.isFinite(time) || time < 0 || time > duration)
          throw Error('Choose a time within the reference.');
        active?.abort();
        const turn = (active = new AbortController());
        const cancel = () => turn.abort(request.reason);
        request.addEventListener('abort', cancel, { once: true });
        try {
          if (video) await seekVideo(video, time, turn.signal);
          turn.signal.throwIfAborted();
        } finally {
          request.removeEventListener('abort', cancel);
          if (active === turn) active = undefined;
        }
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

function checkCrop({ x, y, w, h }: Crop) {
  if (
    ![x, y, w, h].every(Number.isFinite) ||
    x < 0 ||
    y < 0 ||
    w <= 0 ||
    h <= 0 ||
    x + w > 1.0000001 ||
    y + h > 1.0000001
  )
    throw Error('Keep a nonempty crop inside the picture.');
}

/** Read immediately after rendering a WebGL frame, before presenting it.
 * Only the cropped, downsampled surface is read back to the CPU. */
export function readVisual(source: Source | HTMLCanvasElement, crop: Crop): Visual {
  checkCrop(crop);
  const [w, h] = dimensions(source);
  if (!w || !h || ('videoWidth' in source && (source.seeking || source.readyState < 2)))
    throw Error('Wait until the selected frame is ready.');
  const sw = crop.w * w,
    sh = crop.h * h;
  const scale = Math.min(1, edge / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale)),
    height = Math.max(1, Math.round(sh * scale));
  let ctx = surfaces.get(source);
  if (!ctx) {
    ctx =
      document.createElement('canvas').getContext('2d', { willReadFrequently: true, alpha: false }) ??
      undefined;
    if (!ctx) throw Error('Canvas measurements are unavailable in this browser.');
    surfaces.set(source, ctx);
  }
  if (ctx.canvas.width !== width) ctx.canvas.width = width;
  if (ctx.canvas.height !== height) ctx.canvas.height = height;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source, crop.x * w, crop.y * h, sw, sh, 0, 0, width, height);
  return measure(ctx.getImageData(0, 0, width, height).data, width, height);
}

/** The interval is [from, to). Equal endpoints inspect one frame. */
export async function scanReference(
  reader: ReferenceReader,
  crop: Crop,
  from: number,
  to: number,
  hz: number,
  signal: AbortSignal,
  progress: (n: number, total: number) => void,
): Promise<Sample[]> {
  signal.throwIfAborted();
  const region = { ...crop };
  checkCrop(region);
  if (![from, to, hz].every(Number.isFinite) || hz <= 0 || from < 0 || from > to || to > reader.duration)
    throw Error('Choose a positive sample rate and a range within the reference.');
  const total = Math.max(1, Math.ceil((to - from) * hz - 1e-9));
  if (total > maxSamples) throw Error('Choose a shorter range or a lower rate for up to 900 samples.');
  const samples: Sample[] = [];
  progress(0, total);
  for (let i = 0; i < total; i++) {
    signal.throwIfAborted();
    const time = from + i / hz;
    await reader.seek(time, signal);
    signal.throwIfAborted();
    samples.push({ time, visual: readVisual(reader.element, region) });
    progress(i + 1, total);
  }
  signal.throwIfAborted();
  return samples;
}

/** Always preserve the opening look. Prefer a distinct highlight or recess,
 * then balance new looks, visual attacks and distance to other selected times.
 * With cut rejection, a later settled frame can still represent the new shot. */
export function selectMoments(samples: Sample[], max: number, avoidCuts: boolean): number[] {
  const count = Math.min(samples.length, Math.floor(max));
  if (!(count > 0)) return [];
  if (count === 1) return [0];
  const events = changes(samples);
  const candidates = events.filter((e) => !avoidCuts || !e.cut);
  if (candidates.length <= count) return candidates.map((e) => e.index);
  const exposure = samples.map(({ visual: v }) => v.level * 0.65 + v.coverage * 0.25 + v.peak * 0.1);
  const exposureBounds = candidates.map((e) => exposure[e.index]);
  const low = Math.min(...exposureBounds),
    high = Math.max(...exposureBounds);
  const spacing = (samples.at(-1)!.time - samples[0].time) / count;
  const distance = new Float64Array(samples.length).fill(Infinity);
  const novelty = new Float64Array(samples.length).fill(Infinity);
  const chosen = [0];
  let bottom = exposure[0],
    top = exposure[0];
  while (chosen.length < count) {
    const last = samples[chosen.at(-1)!];
    let next = -1,
      best = -1;
    for (const { index, strength } of candidates) {
      if (distance[index] === 0) continue;
      const s = samples[index];
      const gap = (distance[index] = Math.min(distance[index], Math.abs(s.time - last.time)));
      if (!gap) continue;
      const difference = (novelty[index] = Math.min(
        novelty[index],
        compareVisual(last.visual, s.visual).loss,
      ));
      const fresh = Math.max(0, exposure[index] - top, bottom - exposure[index]) / Math.max(0.1, high - low);
      const space = spacing > 0 ? Math.min(1, gap / spacing) : 1;
      const score =
        (fresh * 0.45 + difference * 0.55 + strength * 0.3 + space * 0.18) *
        (0.45 + 0.55 * Math.min(1, space * 2));
      if (score > best) {
        best = score;
        next = index;
      }
    }
    if (next < 0) break;
    chosen.push(next);
    bottom = Math.min(bottom, exposure[next]);
    top = Math.max(top, exposure[next]);
  }
  return chosen.sort((a, b) => a - b);
}
