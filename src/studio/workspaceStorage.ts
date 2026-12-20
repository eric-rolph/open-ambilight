import { gzipSync } from 'fflate';
import { unpackBlock } from './fseqCompression';

const prefix = 'oa-gzip-1:';
const limit = 16 * 1024 * 1024;

function compact(text: string) {
  if (text.length > limit) return text;
  const raw = new TextEncoder().encode(text);
  if (raw.length > limit) return text;
  const bytes = gzipSync(raw, { level: 1, mtime: 0 });
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const compressed = prefix + btoa(binary);
  return compressed.length < text.length ? compressed : text;
}

// Stay ahead of quota when comparing several large mixes. Count keys
// without reading other projects or rewriting an existing save in place.
function crowded(namespace: string) {
  let slots = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && (key === namespace || key.startsWith(namespace + '-')) &&
        !key.endsWith('-festival-slot') && !key.endsWith('-showcase-slot') && !key.endsWith('-headline-slot') &&
        !key.endsWith('-running-order') && ++slots >= 4) return true;
  }
  return false;
}

export function saveWorkspace(key: string, text: string, namespace: string, beforeWrite?: () => void): string {
  let stored = text.length >= 256 * 1024 && crowded(namespace) ? compact(text) : text;
  beforeWrite?.();
  try {
    localStorage.setItem(key, stored);
  } catch (e) {
    if (stored !== text || !(e instanceof DOMException && e.name === 'QuotaExceededError')) throw e;
    stored = compact(text);
    if (stored === text) throw e;
    // A different tab may have saved during the first attempt or compression.
    beforeWrite?.();
    localStorage.setItem(key, stored);
  }
  return stored;
}

export function workspaceJSON(saved: string): string {
  if (!saved.startsWith(prefix)) return saved;
  if (saved.length > limit) throw Error('Workspace exceeds the local size limit.');
  const bytes = Uint8Array.from(atob(saved.slice(prefix.length)), c => c.charCodeAt(0));
  if (bytes.length < 18 || bytes[0] !== 31 || bytes[1] !== 139) throw Error('Invalid workspace header.');
  const length = new DataView(bytes.buffer).getUint32(bytes.length - 4, true);
  if (!length || length > limit) throw Error('Invalid workspace size.');
  // Reuse the streaming decoder with its expansion bound, length and CRC checks.
  const raw = unpackBlock(2, bytes, length);
  return new TextDecoder('utf-8', { fatal: true }).decode(raw);
}
