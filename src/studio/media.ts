import { computeFixtureLedCoords } from '../engine/stageDesigner';
import type { StageGroupRole } from '../types';
import type { Frame } from './engine';
import { clamp, type Fixture, type Show } from './model';

type Clip = {
  element: HTMLVideoElement;
  url: string;
  lastTime: number;
  pausedPosition?: number;
  starting: boolean;
};
type Surface = {
  context: CanvasRenderingContext2D;
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  clip?: Clip;
};

function close(clip?: Clip) {
  if (!clip) return;
  const video = clip.element;
  video.onseeked = video.onerror = video.onloadeddata = null;
  video.pause();
  video.removeAttribute('src');
  video.load();
  URL.revokeObjectURL(clip.url);
}

function videoFile(file: File, signal: AbortSignal) {
  const element = document.createElement('video');
  element.muted = element.defaultMuted = true;
  element.loop = element.playsInline = true;
  element.preload = 'auto';
  const clip: Clip = {
    element,
    url: URL.createObjectURL(file),
    lastTime: 0,
    pausedPosition: 0,
    starting: false,
  };
  return new Promise<Clip>((resolve, reject) => {
    const cancel = () => finish(signal.reason);
    const timeout = setTimeout(
      () => finish(Error('Video decoding timed out. Try a shorter MP4 or WebM clip.')),
      15000,
    );
    function finish(error?: unknown) {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      element.onerror = element.onloadeddata = null;
      if (error) {
        close(clip);
        reject(error);
      } else resolve(clip);
    }
    element.onerror = () =>
      finish(Error('Cannot play this video. Try MP4 or WebM with a browser-supported codec.'));
    element.onloadeddata = () => {
      if (!(
        element.videoWidth &&
        element.videoHeight &&
        Number.isFinite(element.duration) &&
        element.duration > 0
      ))
        finish(Error('Choose a video with a finite duration and a picture.'));
      else finish();
    };
    signal.addEventListener('abort', cancel, { once: true });
    element.src = clip.url;
  });
}

function capture(context: CanvasRenderingContext2D, media: CanvasImageSource, width: number, height: number) {
  context.clearRect(0, 0, width, height);
  context.drawImage(media, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

// Limit canvas readbacks to a 640 px long edge, independently of source resolution.
// The output still samples every physical pixel, including dense serpentine walls.
function surface(media: HTMLVideoElement | ImageBitmap, clip?: Clip): Surface {
  const w = clip?.element.videoWidth ?? media.width,
    h = clip?.element.videoHeight ?? media.height;
  const scale = Math.min(1, 640 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  const width = (canvas.width = Math.max(1, Math.round(w * scale)));
  const height = (canvas.height = Math.max(1, Math.round(h * scale)));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw Error('Canvas pixel mapping is unavailable in this browser.');
  return { context, width, height, pixels: capture(context, media, width, height), clip };
}

type Projection = { geometry: string; indices: Uint32Array };

/** One session-only overlay. The show, cue history and project export never contain the file. */
export class MediaDeck {
  opacity = 0.8;
  target: StageGroupRole | 'all' = 'all';
  private name = '';
  private surface?: Surface;
  private offset = 0;
  private pending?: AbortController;
  private maps = new WeakMap<Fixture, Projection>();

  constructor(
    private readonly onError: (message: string) => void = () => {},
    private readonly onFrame: () => void = () => {},
  ) {}
  get title() {
    return this.name;
  }
  get active() {
    return !!this.surface;
  }
  get video() {
    return !!this.surface?.clip;
  }
  /** Live video frame or image canvas for direct GPU LED-surface texturing (never persisted). */
  get source(): TexImageSource | undefined {
    const clip = this.surface?.clip?.element;
    if (clip && clip.readyState >= 2 && clip.videoWidth > 0) return clip;
    return this.surface?.context.canvas;
  }

  async open(file: File): Promise<void> {
    this.pending?.abort();
    const request = (this.pending = new AbortController());
    let clip: Clip | undefined;
    let image: ImageBitmap | undefined;
    try {
      const video = file.type
        ? /^video\/(mp4|webm|quicktime|ogg|x-m4v)$/i.test(file.type)
        : /\.(mp4|webm|mov|ogv|m4v)$/i.test(file.name);
      const raster = file.type
        ? /^image\/(jpe?g|png|webp|avif|bmp|gif)$/i.test(file.type)
        : /\.(jpe?g|png|webp|avif|bmp|gif)$/i.test(file.name);
      if (!file.size || !(video || raster))
        throw Error('Choose a local video or a raster image such as PNG or JPEG.');
      if (video) clip = await videoFile(file, request.signal);
      else {
        try {
          image = await createImageBitmap(file);
        } catch {
          throw Error('Cannot decode this image. Try a PNG or JPEG.');
        }
      }
      request.signal.throwIfAborted();
      const next = surface(clip?.element ?? image!, clip);
      close(this.surface?.clip);
      this.surface = next;
      this.name = file.name;
      this.offset = 0;
      if (clip) {
        const current = clip;
        current.element.onseeked = () => {
          if (this.surface?.clip !== current) return;
          current.lastTime = -Infinity;
          this.onFrame();
        };
        current.element.onerror = () => this.fail(current);
        clip = undefined;
      }
      this.onFrame();
    } finally {
      if (this.pending === request) this.pending = undefined;
      close(clip);
      image?.close();
    }
  }

  private fail(clip: Clip) {
    if (this.surface?.clip !== clip) return;
    close(clip);
    this.surface = undefined;
    this.name = '';
    this.onError('Media playback stopped. Choose a supported local video.');
    this.onFrame();
  }

  clear() {
    this.pending?.abort();
    this.pending = undefined;
    close(this.surface?.clip);
    this.surface = undefined;
    this.name = '';
    this.maps = new WeakMap();
    this.onFrame();
  }

  restart(time = 0) {
    this.offset = Number.isFinite(time) ? time : 0;
    const clip = this.surface?.clip;
    if (clip) {
      clip.pausedPosition = 0;
      clip.element.currentTime = 0;
      clip.lastTime = -Infinity;
    }
    this.onFrame();
  }

  private sync(source: Surface, clip: Clip, time: number, playing: boolean) {
    const video = clip.element;
    const position = (((time - this.offset) % video.duration) + video.duration) % video.duration;
    if (!playing && !video.paused) video.pause();
    if (playing) clip.pausedPosition = undefined;
    // The first decodable frame may be a few samples after zero. Remember a
    // completed paused seek so its invalidation cannot trigger another seek.
    if (
      !video.seeking &&
      position !== clip.pausedPosition &&
      Math.abs(video.currentTime - position) > (playing ? 0.12 : 0.01)
    ) {
      clip.pausedPosition = playing ? undefined : position;
      video.currentTime = position;
    }
    if (playing && video.paused && !clip.starting) {
      clip.starting = true;
      void video
        .play()
        .catch((error) => {
          if (error?.name !== 'AbortError') this.fail(clip);
        })
        .finally(() => {
          clip.starting = false;
        });
    }
    if (video.seeking || video.readyState < 2 || Math.abs(video.currentTime - clip.lastTime) < 1 / 32) return;
    source.pixels = capture(source.context, video, source.width, source.height);
    clip.lastTime = video.currentTime;
  }

  private project(f: Fixture, source: Surface, aspect: number) {
    const { width, height } = source;
    const geometry = [
      width,
      height,
      aspect,
      f.kind,
      f.ledCount,
      f.x,
      f.y,
      f.width,
      f.height,
      f.rotation,
    ].join('/');
    const saved = this.maps.get(f);
    if (saved?.geometry === geometry) return saved.indices;
    const xScale = Math.min(1, (aspect * height) / width);
    const yScale = Math.min(1, width / (height * aspect));
    const indices = Uint32Array.from(computeFixtureLedCoords(f, f.ledCount), ({ x, y }) => {
      const u = Math.round((0.5 + (x - 0.5) * xScale) * (width - 1));
      const v = Math.round((0.5 + (y - 0.5) * yScale) * (height - 1));
      return (v * width + u) * 4;
    });
    this.maps.set(f, { geometry, indices });
    return indices;
  }

  /** Apply once after ShowEngine.render. Existing pixels are already mastered.
   * Apply the master and group level to the incoming media only. */
  apply(
    frame: Frame,
    show: Show,
    time: number,
    playing: boolean,
    blackout: boolean,
    solo?: StageGroupRole,
  ): void {
    const source = this.surface;
    if (!source) return;
    if (source.clip) {
      try {
        this.sync(source, source.clip, time, playing);
      } catch {
        this.fail(source.clip);
        return;
      }
    }
    const aspect = show.venue.width / show.venue.height;
    const opacity = clamp(this.opacity) / 255;
    const data = source.pixels;
    for (const f of show.fixtures) {
      const out = frame.rgb.get(f.id);
      if (!out) continue;
      const power = show.master * show.levels[f.group];
      if (blackout || !power || !f.enabled || (solo && solo !== f.group)) {
        out.fill(0);
        continue;
      }
      if (!opacity || (this.target !== 'all' && f.group !== this.target)) continue;
      const map = this.project(f, source, aspect);
      for (let j = 0, i = 0; i < map.length; i++, j += 3) {
        const at = map[i];
        const alpha = opacity * data[at + 3],
          keep = 1 - alpha,
          gain = power * alpha;
        out[j] = Math.round(out[j] * keep + data[at] * gain);
        out[j + 1] = Math.round(out[j + 1] * keep + data[at + 1] * gain);
        out[j + 2] = Math.round(out[j + 2] * keep + data[at + 2] * gain);
      }
    }
  }
}
