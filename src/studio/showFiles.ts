import type { Show } from './model';
import type { SnapshotAction, SnapshotSink } from './history';
import { serializeAutosave } from './fixtureStorage';
import { validateShow } from './model';

const MiB = 1024 * 1024;
const fileLimit = 16 * MiB;
const dbName = 'open-ambilight/studio-recovery';
const actions = ['edit', 'undo', 'redo', 'checkpoint'];

export type RecoveryRow = {
  id: number;
  project: string;
  action: SnapshotAction;
  name: string;
  cues: number;
  fixtures: number;
  created: number;
  characters: number;
  local: boolean;
};
type DraftRow = Omit<RecoveryRow, 'id'>;

// Newest first by transaction key, independent of wall-clock adjustments.
// Budget the stored UTF-16 text, not a guess at browser compression ratios.
export function pruneRecovery(rows: RecoveryRow[]) {
  const counts = new Map<string, number>(),
    remove: number[] = [];
  let retained = 0,
    bytes = 0;
  for (const { project, id, characters } of [...rows].sort((a, b) => b.id - a.id)) {
    const count = counts.get(project) ?? 0;
    if (count >= 16 || retained >= 64 || bytes + characters * 2 > 128 * MiB) {
      remove.push(id);
      continue;
    }
    counts.set(project, count + 1);
    retained++;
    bytes += characters * 2;
  }
  return remove;
}

const unavailable = () =>
  Error('Browser recovery storage is unavailable. Download a show file before leaving.');
function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(unavailable());
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('revisions', { keyPath: 'id', autoIncrement: true });
      req.result.createObjectStore('shows');
    };
    let blocked = false;
    req.onerror = () => reject(unavailable());
    req.onblocked = () => {
      blocked = true;
      reject(unavailable());
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

// Keep metadata and payload separate so listing 64 versions never loads 64 shows.
// All trimming and the new snapshot share one transaction, including on quota failure.
async function transaction<T>(
  write: boolean,
  run: (meta: IDBObjectStore, shows: IDBObjectStore, done: (value: T) => void) => void,
): Promise<T> {
  const db = await connect();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(
        ['revisions', 'shows'],
        write ? 'readwrite' : 'readonly',
        write ? { durability: 'strict' } : undefined,
      );
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? unavailable());
      run(tx.objectStore('revisions'), tx.objectStore('shows'), (value) => {
        result = value;
      });
    });
  } finally {
    db.close();
  }
}

function putRevision(row: DraftRow, text: string) {
  if (text.length * 2 > 128 * MiB) throw Error('Show exceeds the browser recovery limit.');
  return transaction<void>(true, (meta, shows, done) => {
    const write = meta.add(row);
    write.onsuccess = () => {
      shows.add(text, write.result);
      const rows = meta.getAll();
      rows.onsuccess = () => {
        for (const key of pruneRecovery(rows.result)) {
          meta.delete(key);
          shows.delete(key);
        }
        done();
      };
    };
  });
}

function listRevisions() {
  return transaction<RecoveryRow[]>(false, (meta, _, done) => {
    const req = meta.getAll();
    req.onsuccess = () =>
      done(
        req.result
          .filter(
            (r: RecoveryRow) =>
              r &&
              Number.isSafeInteger(r.id) &&
              typeof r.project === 'string' &&
              typeof r.name === 'string' &&
              Number.isFinite(r.created) &&
              Number.isSafeInteger(r.characters) &&
              actions.includes(r.action),
          )
          .reverse(),
      );
  });
}

async function readRevision(row: RecoveryRow) {
  const raw = await transaction<unknown>(false, (meta, shows, done) => {
    const info = meta.get(row.id),
      data = shows.get(row.id);
    data.onsuccess = () => {
      const actual = info.result;
      done(
        actual && actual.project === row.project && actual.created === row.created ? data.result : undefined,
      );
    };
  });
  if (typeof raw !== 'string' || raw.length !== row.characters)
    throw Error('This recovery copy is unavailable. Refresh the list or choose another version.');
  return raw;
}

function parse(text: string) {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Choose a valid Studio .show.json file.');
  }
  return validateShow(data as Show);
}

export type NativeShowFile = { handle: FileSystemFileHandle; text: string; modified: number };
export function showFilename(title: string) {
  const safe = title
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .slice(0, 130)
    .replace(/[. ]+$/, '');
  return (safe || 'Studio') + '.show.json';
}

export async function fileText(file: File) {
  if (!/\.show\.json$/i.test(file.name))
    throw Error('Choose a Studio .show.json file. Use Open for other formats.');
  if (file.size > fileLimit) throw Error('Studio show files must be 16 MiB or smaller.');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
}

export async function openStudioFile(file: File) {
  const text = await fileText(file);
  return { show: parse(text), text };
}

export async function inspectFile(handle: FileSystemFileHandle): Promise<NativeShowFile> {
  const file = await handle.getFile();
  return { handle, text: await fileText(file), modified: file.lastModified };
}

async function unchanged(base: NativeShowFile) {
  const now = await inspectFile(base.handle);
  if (now.modified !== base.modified || now.text !== base.text)
    throw Error('The file changed on disk. Open it again or save a separate copy.');
}

// No file handle is persisted. Only an explicit click can start a disk write.
// Exclusive mode protects against two browser writers where supported. The OS
// provides no portable atomic compare-and-swap against external applications.
export async function writeStudioFile(base: NativeShowFile, text: string, check: () => void) {
  if (!/\.show\.json$/i.test(base.handle.name)) throw Error('Save as a .show.json file.');
  if (base.text) parse(base.text);
  if (new TextEncoder().encode(text).byteLength > fileLimit)
    throw Error('The show exceeds the 16 MiB file limit.');
  parse(text);
  await unchanged(base);
  check();
  const options = { keepExistingData: false, mode: 'exclusive' };
  const writer = await base.handle.createWritable(options);
  try {
    await writer.write(text);
    await unchanged(base);
    check();
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
  const saved = await inspectFile(base.handle);
  if (saved.text !== text)
    throw Error('File contents changed during saving. Verify your file before closing.');
  return saved;
}

export class ShowFileStore {
  private file?: NativeShowFile;
  private serial = Promise.resolve();
  private warned = false;
  private revision = 0;
  constructor(
    readonly project: string,
    private readonly warn: (message: string) => void,
  ) {}
  get linked() {
    return this.file;
  }
  attach(file: NativeShowFile) {
    this.file = file;
  }
  detach() {
    this.file = undefined;
  }

  private store(text: string, show: Show, action: SnapshotAction, local: boolean) {
    const row: DraftRow = {
      project: this.project,
      name: show.name,
      created: Date.now(),
      fixtures: show.fixtures.length,
      cues: show.cues.length,
      characters: text.length,
      action,
      local,
    };
    ++this.revision;
    const write = this.serial.then(() => putRevision(row, text));
    this.serial = write.then(
      () => {
        this.warned = false;
      },
      () => {
        if (!this.warned) this.warn('Recovery copy failed. Download your show before closing Studio.');
        this.warned = true;
      },
    );
    return write;
  }

  readonly snapshot: SnapshotSink = (text, show, action, local) => {
    void this.store(text, show, action, local);
  };

  async checkpoint(show: Show) {
    await this.store(serializeAutosave(validateShow(show)), show, 'checkpoint', false);
  }

  async list() {
    await this.serial;
    return listRevisions();
  }

  async read(row: RecoveryRow) {
    return parse(await readRevision(row));
  }

  async checkRecovery(show: Show) {
    if (this.revision) return;
    try {
      const latest = (await this.list()).find((r) => r.project === this.project && r.action !== 'checkpoint');
      if (!latest || this.revision || latest.local) return;
      const text = await readRevision(latest);
      if (!this.revision && text !== serializeAutosave(show))
        this.warn('A recovery copy may be newer. Choose Show files & recovery to review it.');
    } catch {
      /* Storage failures are reported on the first edit, not during startup. */
    }
  }
}
