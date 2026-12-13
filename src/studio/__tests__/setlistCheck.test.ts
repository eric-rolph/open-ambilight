import { describe, expect, it, vi } from 'vitest';
import { createShow } from '../presets';
import { createSetItem, emptySet, type SetItem } from '../setlist';
import { setCompatibility } from '../setRun';
import { checkSet, checkText } from '../setlistCheck';
import { preflight } from '../preflight';
import { buildPatch } from '../patch';

// The real compatibility and show checks run unchanged. All decoding is
// injected, with no Web Audio, transport, UI or device required.
vi.mock('../ui', () => ({ btn: vi.fn(), clock: vi.fn(), esc: String, opts: vi.fn(), pad: String }));

function program(...sources: SetItem['audio'][]) {
  const list = emptySet(),
    show = createShow('strip120');
  list.items = sources.map((source, i) => {
    const item = createSetItem(show, source);
    item.name = 'Song ' + (i + 1);
    if (source === 'file') item.file = { name: 'Song ' + (i + 1) + '.wav', size: 4000 + i };
    return item;
  });
  return list;
}
const count = (report: Awaited<ReturnType<typeof checkSet>>, kind: 'review' | 'error') =>
  report.songs.flatMap((row) => row.items).filter((issue) => issue.severity === kind).length;

describe('Whole-set checks', () => {
  it('reports original indices and probes only enabled music files, one at a time', async () => {
    const list = program('file', 'demo', 'file', 'clock', 'file', 'file');
    list.items[0].skip = list.items[4].skip = true;
    list.items[0].show = createShow('blank');
    const before = structuredClone(list);
    const { signal } = new AbortController();
    const progress = vi.fn();
    let enter!: () => void, complete!: () => void;
    const started = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const pending = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const calls: string[] = [];
    const probe = vi.fn(async (item: SetItem, token: AbortSignal) => {
      calls.push('start ' + item.name);
      if (item.id === list.items[2].id) {
        enter();
        await pending;
      }
      calls.push('end ' + item.name);
    });
    const checking = checkSet(list, signal, progress, probe);
    await started;
    expect(calls).toEqual(['start Song 3']);
    complete();
    const report = await checking;
    expect(calls).toEqual(['start Song 3', 'end Song 3', 'start Song 6', 'end Song 6']);
    expect(probe.mock.calls.map(([, token]) => token)).toEqual([signal, signal]);
    expect(progress.mock.calls.map(([i]) => i)).toEqual([1, 2, 3, 5]);
    expect(report.songs.map((s) => s.index)).toEqual([1, 2, 3, 5]);
    expect(report.issue).toBe('');
    expect(report.errors).toBe(count(report, 'error'));
    expect(report.reviews).toBe(count(report, 'review'));
    expect(list).toEqual(before);
  });

  it('attributes failed probes to their song and continues through later files without losing show findings', async () => {
    const list = program('file', 'clock', 'file');
    const cue = list.items[0].show.cues[0];
    cue.fade = list.items[0].show.duration;
    const before = structuredClone(list);
    const probe = vi.fn(async (item: SetItem) => {
      if (item.id === list.items[0].id) throw Error('The audio length changed.');
    });
    const report = await checkSet(list, new AbortController().signal, vi.fn(), probe);
    expect(probe).toHaveBeenCalledTimes(2);
    const first = report.songs[0].items;
    expect(first).toContainEqual(
      expect.objectContaining({ severity: 'error', detail: expect.stringContaining('audio length changed') }),
    );
    const show = list.items[0].show;
    const findings = preflight(show, buildPatch(show.fixtures)).filter((item) => item.severity !== 'info');
    expect(findings.some((f) => f.title.includes('Fade extends'))).toBe(true);
    for (const finding of findings)
      expect(first).toContainEqual(
        expect.objectContaining({ severity: finding.severity, title: finding.title }),
      );
    expect(
      report.songs.slice(1).some((row) => row.items.some((f) => f.detail.includes('audio length changed'))),
    ).toBe(false);
    expect(report.errors).toBe(count(report, 'error'));
    expect(report.reviews).toBe(count(report, 'review'));
    expect(list).toEqual(before);
  });

  it('reports unlinked files using the real standby check and original song numbers in the crew copy', async () => {
    const list = program('file', 'file');
    list.items[0].skip = true;
    const report = await checkSet(list, new AbortController().signal, vi.fn());
    const text = checkText(list, report);
    expect(report.errors).toBeGreaterThan(0);
    expect(text).toContain('Relink music for Song 2');
    expect(text).toContain('2 · Song 2 · Song 2.wav');
    expect(text).not.toContain('Song 1');
  });

  it('adds a review only to the last enabled Next song, even with skipped songs after it', async () => {
    const list = program('clock', 'demo', 'clock', 'file');
    list.items[0].end = 'next';
    list.items[1].skip = list.items[3].skip = true;
    const { signal } = new AbortController();
    const check = () => checkSet(list, signal, vi.fn(), vi.fn());
    const hold = await check();
    list.items[2].end = 'next';
    const advance = await check();
    expect(advance.reviews).toBe(hold.reviews + 1);
    expect(advance.songs[0]).toEqual(hold.songs[0]);
    expect(advance.songs[1].index).toBe(2);
    const extra = advance.songs[1].items.filter(
      (row) => !hold.songs[1].items.some((prev) => prev.title === row.title),
    );
    expect(extra).toEqual([expect.objectContaining({ severity: 'review' })]);
  });

  it('keeps strict layout compatibility separate from the per-song findings', async () => {
    const list = program('demo', 'clock', 'demo');
    list.items[1].show = createShow('arena');
    list.items[1].skip = true;
    // Same layout geometry with fresh IDs is still a different output patch.
    list.items[2].show = createShow('strip120');
    const result = await checkSet(list, new AbortController().signal, vi.fn(), vi.fn());
    expect(result.issue).not.toBe('');
    expect(result.issue).toBe(setCompatibility(list));
    expect(result.errors).toBe(count(result, 'error') + 1);
    expect(result.songs.map((s) => s.index)).toEqual([0, 2]);
    list.items[2].skip = true;
    expect((await checkSet(list, new AbortController().signal, vi.fn(), vi.fn())).issue).toBe('');
  });

  it('does not test any file or emit progress when the entire list is skipped', async () => {
    const list = program('file', 'demo');
    list.items.forEach((x) => (x.skip = true));
    const probe = vi.fn(),
      progress = vi.fn();
    const result = await checkSet(list, new AbortController().signal, progress, probe);
    expect(result.songs).toEqual([]);
    expect(result.issue).toBe(setCompatibility(list));
    expect(result.errors).toBe(1);
    expect(result.reviews).toBe(0);
    expect(progress).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
  });

  it('rejects before the first probe when already canceled', async () => {
    const controller = new AbortController(),
      probe = vi.fn();
    controller.abort();
    await expect(checkSet(program('file'), controller.signal, vi.fn(), probe)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(probe).not.toHaveBeenCalled();
  });

  it.each(['early success', 'final success', 'failure'])(
    'does not return a report when a probe is canceled during %s',
    async (outcome) => {
      const list = outcome === 'early success' ? program('file', 'file') : program('file');
      const controller = new AbortController(),
        progress = vi.fn();
      const probe = vi.fn(async () => {
        controller.abort();
        if (outcome === 'failure') throw Error('Decoder stopped on cancellation');
      });
      await expect(checkSet(list, controller.signal, progress, probe)).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(probe).toHaveBeenCalledOnce();
      expect(progress.mock.calls.map(([i]) => i)).toEqual([0]);
    },
  );
});
