import type { Source } from './display';

export function release(source?: Source) {
  if (!source) return;
  if (source instanceof ImageBitmap) { source.close(); return; }
  source.pause();
  const url = source.src;
  source.onseeked = source.onloadeddata = source.onerror = null;
  source.removeAttribute('src');
  source.load();
  URL.revokeObjectURL(url);
}

export async function decode(file: File, maxEdge: number): Promise<Source> {
  const invalid = Error('Try a smaller JPEG, PNG, MP4 or WebM file.');
  function check(source: Source, w: number, h: number) {
    if (!w || !h || Math.max(w, h) > maxEdge || w * h > 16777216) {
      release(source);
      throw invalid;
    }
    return source;
  }
  if (/^image\/(jpeg|png|webp|avif)$/.test(file.type)) {
    const bitmap = await createImageBitmap(file);
    return check(bitmap, bitmap.width, bitmap.height);
  }
  if (!file.type.startsWith('video/')) throw invalid;
  const v = document.createElement('video');
  v.loop = v.muted = v.playsInline = true;
  v.preload = 'auto';
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(invalid), 15000);
      v.onloadeddata = () => { clearTimeout(timer); resolve(); };
      v.onerror = () => { clearTimeout(timer); reject(invalid); };
      v.src = URL.createObjectURL(file);
    });
    v.onloadeddata = v.onerror = null;
    if (!Number.isFinite(v.duration) || v.duration <= 0) throw invalid;
  } catch {
    release(v);
    throw invalid;
  }
  return check(v, v.videoWidth, v.videoHeight);
}
