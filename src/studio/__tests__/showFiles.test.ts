import { afterEach, describe, expect, it, vi } from 'vitest';
import { createShow } from '../presets';
import { History, type SnapshotSink } from '../history';
import { validateShow } from '../model';
import { serializeTourShow } from '../tourShow';
import {
  fileText,
  inspectFile,
  openStudioFile,
  pruneRecovery,
  showFilename,
  ShowFileStore,
  writeStudioFile,
  type RecoveryRow,
} from '../showFiles';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function revision(id: number, project = 'show', characters = 50): RecoveryRow {
  return {
    id,
    project,
    action: 'edit',
    created: 1000 - id,
    name: 'Demo',
    fixtures: 1,
    cues: 3,
    characters,
    local: true,
  };
}

const raw = () => serializeTourShow(createShow('four'));
function disk(value = raw()) {
  const state = { text: value, modified: 1, staged: '', aborted: 0, closed: 0, corrupt: false };
  const writer = {
    write: vi.fn(async (text: string) => {
      state.staged = text;
    }),
    close: vi.fn(async () => {
      state.text = state.corrupt ? 'corrupt' : state.staged;
      state.modified++;
      state.closed++;
    }),
    abort: vi.fn(async () => {
      state.staged = '';
      state.aborted++;
    }),
  };
  const handle = {
    name: 'workspace.show.json',
    getFile: vi.fn(
      async () => new File([state.text], 'workspace.show.json', { lastModified: state.modified }),
    ),
    createWritable: vi.fn(async () => writer),
  };
  return { handle: handle as unknown as FileSystemFileHandle, state, writer };
}
describe('Studio show files', () => {
  it('records only validated changes and snapshots undo and redo even if localStorage fails', () => {
    const log: Parameters<SnapshotSink>[] = [];
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem() {
        throw Error('quota');
      },
    });
    const h = new History(createShow('four'), 'show', (...args) => log.push(args));
    h.commit();
    h.show.name = 'New version';
    h.commit();
    h.move(false);
    h.move(true);
    h.show.master = 2;
    expect(() => h.commit()).toThrow();
    expect(log.map((row) => row[2])).toEqual(['edit', 'undo', 'redo']);
    expect(log.every((row) => !row[3])).toBe(true);
    expect(log[0][0]).toBe(log[2][0]);
    expect(validateShow(JSON.parse(log[0][0])).name).toBe('New version');
    expect(validateShow(JSON.parse(log[1][0])).name).not.toBe('New version');
  });
  it('does not affect ordinary saves when IndexedDB is disabled', async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
    const warn = vi.fn(),
      store = new ShowFileStore('show', warn);
    const h = new History(createShow('four'), 'show', store.snapshot);
    h.show.name = 'First';
    h.commit();
    h.show.name = 'Second';
    h.commit();
    await expect(store.list()).rejects.toThrow(/unavailable/);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(h.saved).toBe(true);
    h.move(false);
    expect(h.show.name).toBe('First');
  });
  it('evicts by transaction order with separate bounds on workspace, count and total text', () => {
    const same = Array.from({ length: 19 }, (_, i) => revision(i + 1));
    expect(pruneRecovery(same)).toEqual([3, 2, 1]);
    expect(pruneRecovery(Array.from({ length: 66 }, (_, i) => revision(i + 1, 'workspace ' + i)))).toEqual([
      2, 1,
    ]);
    expect(pruneRecovery([revision(1, 'a', 1), revision(2, 'b', 64 * 1024 * 1024)])).toEqual([1]);
  });
  it('rejects invalid files before reading oversized payloads and never repurposes a vendor .show', async () => {
    expect(showFilename('  My:stage?  ')).toBe('My-stage-.show.json');
    expect(showFilename('...')).toBe('Studio.show.json');
    const large = { name: 'bad.show.json', size: 16 * 1024 * 1024 + 1, arrayBuffer: vi.fn() };
    await expect(fileText(large as unknown as File)).rejects.toThrow(/16 MiB/);
    expect(large.arrayBuffer).not.toHaveBeenCalled();
    await expect(openStudioFile(new File([raw()], 'vendor.show'))).rejects.toThrow(/\.show\.json/);
    await expect(openStudioFile(new File(['{}'], 'bad.show.json'))).rejects.toThrow();
    const input = '\uFEFF' + raw();
    const parsed = await openStudioFile(new File([input], 'demo.SHOW.JSON'));
    expect(parsed.text).toBe(input);
    expect(parsed.show.format).toBe('open-ambilight/6');
  });
  it('commits a new file, verifies the bytes, and checks for changes again on update', async () => {
    const { handle, state } = disk('');
    const target = await inspectFile(handle),
      check = vi.fn(),
      text = raw();
    const saved = await writeStudioFile(target, text, check);
    expect(saved.text).toBe(text);
    expect(saved.modified).toBe(2);
    expect(state.text).toBe(text);
    expect(check).toHaveBeenCalledTimes(2);
    expect(handle.createWritable).toHaveBeenCalledWith(expect.objectContaining({ mode: 'exclusive' }));
    state.text = text + ' ';
    await expect(writeStudioFile(saved, text, check)).rejects.toThrow(/disk/);
    expect(state.closed).toBe(1);
  });
  it('cancels before commit when disk content or Studio changes during a write', async () => {
    for (const race of ['disk', 'studio']) {
      const { handle, state, writer } = disk();
      const target = await inspectFile(handle);
      let count = 0;
      writer.write.mockImplementationOnce(async () => {
        if (race === 'disk') state.text = 'new external contents';
      });
      await expect(
        writeStudioFile(target, raw(), () => {
          if (++count === 2 && race === 'studio') throw Error('stale session');
        }),
      ).rejects.toThrow();
      expect(state.closed).toBe(0);
      expect(state.aborted).toBe(1);
      expect(state.text).toBe(race === 'disk' ? 'new external contents' : target.text);
    }
  });
  it('refuses unrelated content and does not claim success on a bad readback', async () => {
    const invalid = disk('not a show');
    await expect(writeStudioFile(await inspectFile(invalid.handle), raw(), () => {})).rejects.toThrow();
    expect(invalid.handle.createWritable).not.toHaveBeenCalled();
    const { handle, state } = disk();
    await expect(writeStudioFile(await inspectFile(handle), '{}', () => {})).rejects.toThrow();
    expect(handle.createWritable).not.toHaveBeenCalled();
    state.corrupt = true;
    await expect(writeStudioFile(await inspectFile(handle), raw(), () => {})).rejects.toThrow(
      /changed during saving/,
    );
    expect(state.closed).toBe(1);
  });
});
