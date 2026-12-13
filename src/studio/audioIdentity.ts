import type { SetItem, SetList } from './setlist';

/** Portable metadata only. No audio, filesystem paths or device identifiers. */
export type AudioReference = { name: string; size: number; sha256?: string; localId?: string };
type Identity = Pick<AudioReference, 'sha256' | 'localId'>;

// File is immutable. Cache only a short identifier, never the encoded bytes or
// decoded buffer. Releasing the last owner of this File also releases its key.
const identity = new WeakMap<File, Identity>();
let sequence = 0;

export function reference(file: File): AudioReference {
  let stamp = identity.get(file);
  if (!stamp) {
    // A reference token distinguishes explicit selections on insecure origins.
    // It is not verification of the contents and cannot identify a new File.
    stamp = {
      localId:
        globalThis.crypto?.randomUUID?.() ??
        [Date.now().toString(36), ++sequence, Math.random().toString(36).slice(2)].join('-'),
    };
    identity.set(file, stamp);
  }
  return { name: file.name, size: file.size, ...stamp };
}

export function fileKey(ref: AudioReference) {
  const stamp = identity.get(ref as File) ?? ref;
  return JSON.stringify([ref.name, ref.size, stamp.sha256, stamp.localId]);
}

/** Session-only recording links, shared by offline analysis and the set decks. */
export const filesForSet = new Map<string, File>();
export function attached(item: SetItem) {
  if (!item.file) return;
  const key = fileKey(item.file);
  const file = filesForSet.get(key);
  return file && fileKey(file) === key ? file : undefined;
}
export function retainSetFiles(...lists: SetList[]) {
  const used = new Set<string>();
  for (const list of lists) for (const { file } of list.items) if (file) used.add(fileKey(file));
  for (const key of filesForSet.keys()) if (!used.has(key)) filesForSet.delete(key);
}

/** Run before decodeAudioData detaches the bytes. A caller doing a bulk
 * relink reads each candidate only once, and only when hashing is supported. */
export async function identifyAudio(
  file: File,
  bytes?: ArrayBuffer,
  signal?: AbortSignal,
): Promise<AudioReference> {
  if (identity.has(file)) return reference(file);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const data = bytes ?? (await file.arrayBuffer());
    signal?.throwIfAborted();
    try {
      const digest = await subtle.digest('SHA-256', data);
      const sha256 = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
      identity.set(file, { sha256 });
    } catch {
      // Restricted contexts can expose SubtleCrypto but reject the operation.
      // Keep this selection local and never label it as a verified match.
    }
  }
  return reference(file);
}

/** Resolve a whole selection before mutating the registry. A saved hash must
 * always be verified. Never infer the identity of a legacy duplicate from
 * order, or by elimination after a different song matched. */
export async function planRelink(
  items: SetItem[],
  files: File[],
  signal: AbortSignal,
  current?: ReadonlyMap<string, File>,
) {
  const next = [...items],
    staged = new Map<string, File>();
  const metadata = (r: AudioReference) => JSON.stringify([r.name, r.size]);
  const groups = new Map<string, { targets: number[]; candidates: File[] }>();
  items.forEach(({ file }, i) => {
    if (!file) return;
    const key = metadata(file);
    if (!groups.has(key)) groups.set(key, { targets: [], candidates: [] });
    groups.get(key)!.targets.push(i);
  });
  for (const file of files) groups.get(metadata(file))?.candidates.push(file);
  let matched = 0,
    upgraded = 0,
    skipped = 0;
  signal.throwIfAborted();
  for (const { targets, candidates } of groups.values()) {
    if (!candidates.length) continue;
    const single = targets.length === 1 && candidates.length === 1;
    // Do not replace a known local selection by guessing from metadata.
    // The individual Link file action explicitly assigns a replacement.
    const only = items[targets[0]].file!;
    if (single && !only.sha256 && current?.has(fileKey(only))) continue;
    const available = new Map<string, File>();
    if (single || targets.some((i) => items[i].file!.sha256)) {
      for (const file of candidates) {
        try {
          const ref = await identifyAudio(file, undefined, signal);
          available.set(fileKey(ref), file);
        } catch {
          // An unreadable file should not prevent matching the rest of the set.
        }
        signal.throwIfAborted();
      }
    }
    for (const i of targets) {
      const ref = items[i].file!;
      const file = ref.sha256
        ? available.get(fileKey(ref))
        : single && available.size
          ? candidates[0]
          : undefined;
      if (!file) {
        skipped++;
        continue;
      }
      const selected = reference(file);
      if (!ref.sha256) {
        next[i] = { ...items[i], file: selected };
        upgraded++;
      }
      staged.set(fileKey(selected), file);
      matched++;
    }
  }
  return { items: next, staged, matched, upgraded, skipped };
}
