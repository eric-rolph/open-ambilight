import type { Source } from './display';
import type Hls from 'hls.js';
import { releaseShared } from './sharedGpu';

export function parseSource(value: string) {
  const u = new URL(value);
  if (u.username || u.password || (u.protocol !== 'https:' &&
      !(u.protocol === 'http:' && ['localhost','127.0.0.1'].includes(u.hostname)))) throw Error('Use an HTTPS address.');
  if (/^(?:(?:www|m|music)\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)$/.test(u.hostname)) {
    const [, route, arg] = u.pathname.split('/');
    const id = u.hostname.endsWith('youtu.be') ? route :
      ['embed','shorts','live'].includes(route) ? arg : u.searchParams.get('v');
    const list = u.searchParams.get('list');
    const host = 'https://www.youtube-nocookie.com/embed/';
    if (list && /^[\w-]{10,96}$/.test(list))
      return { type: 'reference', player: host + 'videoseries?list=' + list, url: u.href } as const;
    if (id && /^[\w-]{11}$/.test(id))
      return { type: 'reference', player: host + id, url: u.href } as const;
    return { type: 'reference', player: '', url: u.href } as const;
  }
  const type = /\.m3u8$/i.test(u.pathname) ? 'hls' :
    /\.(?:avif|jpe?g|webp|png)$/i.test(u.pathname) ? 'image' : 'movie';
  return { type, url: u.href, name: u.hostname + ' · ' + type } as const;
}

export function nextTake(t: number, offset: number, bpm: number, beats: number) {
  const span = beats * 60 / bpm;
  return offset + (Math.floor((t - offset) / span + 1e-8) + 1) * span;
}

const streams = new WeakMap<HTMLVideoElement, Hls>();

export function release(source?: Source) {
  if (!source) return;
  if (source instanceof ImageBitmap) { source.close(); return; }
  source.onended = source.onseeked = source.onloadeddata = source.onerror = null;
  streams.get(source)?.destroy();
  streams.delete(source);
  source.pause();
  if (source.srcObject instanceof MediaStream) {
    releaseShared(source.srcObject);
    source.srcObject.getTracks().forEach(t => { t.onended = null; t.stop(); });
  }
  source.srcObject = null;
  if (source.src.startsWith('blob:')) URL.revokeObjectURL(source.src);
  source.removeAttribute('src');
  source.load();
}

export function validSize(w: number, h: number, maxEdge: number) {
  return w > 0 && h > 0 && Math.max(w,h) <= maxEdge && w * h <= 16777216;
}

async function attachStream(video: HTMLVideoElement, url: string, failed: () => void) {
  if (video.canPlayType('application/vnd.apple.mpegurl')) { video.src = url; return; }
  const { default: Hls } = await import('hls.js');
  if (!Hls.isSupported()) throw Error('HLS unavailable');
  const hls = new Hls({ maxBufferLength: 12, enableWorker: true, capLevelToPlayerSize: false });
  streams.set(video, hls);
  hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) failed(); });
  hls.attachMedia(video);
  hls.loadSource(url);
}

type Input = File | MediaStream | Exclude<ReturnType<typeof parseSource>, {type: 'reference'}>;
export async function decode(src: Input, maxEdge: number, signal: AbortSignal): Promise<Source> {
  const invalid = Error('Cannot open source. Check format, size and cross-origin access.');
  if (src instanceof File ? /^image\/(jpeg|png|webp|avif)$/.test(src.type) :
    !(src instanceof MediaStream) && src.type === 'image') {
    let blob: Blob;
    if (src instanceof File) blob = src;
    else {
      if (src instanceof MediaStream) throw invalid;
      const response = await fetch(src.url, { credentials: 'omit', signal });
      if (!response.ok) throw invalid;
      blob = await response.blob();
    }
    const bitmap = await createImageBitmap(blob);
    if (!validSize(bitmap.width, bitmap.height, maxEdge) || signal.aborted) {
      bitmap.close(); throw invalid;
    }
    return bitmap;
  }
  if (src instanceof File && !src.type.startsWith('video/')) throw invalid;
  const v = document.createElement('video');
  v.muted = v.playsInline = true;
  v.preload = 'auto';
  v.crossOrigin = 'anonymous';
  v.loop = src instanceof File || (!(src instanceof MediaStream) && src.type === 'movie');
  try {
    let ready = false;
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(invalid);
      v.onloadeddata = () => { ready = true; resolve(); };
      v.onerror = fail;
      signal.addEventListener('abort', fail, { once: true });
      if (src instanceof MediaStream) v.srcObject = src;
      else if (src instanceof File) v.src = URL.createObjectURL(src);
      else if (src.type === 'hls') {
        void attachStream(v, src.url, () => {
          if (ready) v.dispatchEvent(new Event('error'));
          else fail();
        }).then(() => { if (signal.aborted) release(v); }, fail);
      } else v.src = src.url;
      if (signal.aborted) fail();
    });
    v.onloadeddata = v.onerror = null;
    if (!validSize(v.videoWidth, v.videoHeight, maxEdge) ||
        (v.loop && (!Number.isFinite(v.duration) || v.duration <= 0))) throw invalid;
    // Fail before switching the program texture if a host forbids pixel access.
    const probe = document.createElement('canvas').getContext('2d')!;
    probe.drawImage(v, 0, 0, 1, 1);
    probe.getImageData(0, 0, 1, 1);
    return v;
  } catch {
    release(v);
    throw invalid;
  }
}
