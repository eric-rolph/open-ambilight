import { afterEach, expect, it, vi } from 'vitest';
import { zlibSync } from 'fflate';
import { compareFseq, compareFseqWorker } from '../fseqCompare';
import { renderFseq, renderFseqWorker, type FseqRequest } from '../fseqRender';
import { createShow, fixture, makeLayer } from '../presets';
import { productionNightfall } from '../nightfallRig';

function request(): FseqRequest {
  const show = createShow('blank');
  show.master = show.levels.center = 1;
  show.duration = 2;
  show.fixtures = [fixture('strip', 'center', 0.3, 0.3, 0.4, { id: 'front', ledCount: 1, profile: 'rgb' })];
  show.cues = [
    {
      id: 'c',
      name: 'Red',
      time: 0,
      fade: 0,
      notes: '',
      focus: {},
      layers: [
        makeLayer({ effect: 'solid', level: 1, signal: 'off', colors: ['#ff0000', '#ff0000', '#ff0000'] }),
      ],
    },
  ];
  return { show, start: 0.5, end: 0.6, stepMs: 25, audio: 'clock', sensitivity: 1 };
}

it('replays the production patch and checks decoded payload independent of file IDs', () => {
  const q: FseqRequest = {
    show: productionNightfall(false, 'redrocks'),
    start: 0.125,
    end: 0.35,
    stepMs: 25,
    audio: 'measured',
    sensitivity: 1,
  };
  const file = renderFseq(q);
  file.fill(74, 24, 32);
  const progress: number[] = [];
  const report = compareFseq(q, file, (n) => progress.push(n));
  expect(report).toEqual({
    frames: 9,
    channels: 51584,
    stepMs: 25,
    mismatchedFrames: 0,
    mismatchedChannels: 0,
    changedValues: 0,
    maxDelta: 0,
  });
  expect(progress[0]).toBe(0);
  expect(progress.at(-1)).toBe(1);
  expect(progress.every((n, i) => !i || n > progress[i - 1])).toBe(true);
});

it('reports absolute channels, zero-based first frame, unique channels, total edits and absolute maximum', () => {
  const q = request();
  const file = renderFseq(q);
  file[32 + 4 + 2] = 73; // first change: blue
  file[32 + 8 + 2] = 127; // second change on same channel
  file[32 + 8 + 0] = 0; // red off
  file[32 + 8 + 3] = 12; // padding also counts
  expect(compareFseq(q, file)).toEqual({
    frames: 4,
    channels: 4,
    stepMs: 25,
    mismatchedFrames: 2,
    mismatchedChannels: 3,
    changedValues: 4,
    maxDelta: 255,
    first: { frame: 1, channel: 3, studio: 0, file: 73 },
  });
  q.show.master = 0;
  expect(compareFseq(q, file).first).toEqual({ frame: 0, channel: 1, studio: 0, file: 255 });
});

it('checks disabled motor slots, gaps and split universes', () => {
  const q = request();
  Object.assign(q.show.fixtures[0], { ledCount: 120, dmxUniverse: 3, dmxChannel: 508 });
  q.show.fixtures.push(
    fixture('moving_head', 'center', 0.5, 0.2, 0.4, {
      id: 'parked',
      enabled: false,
      profile: 'head',
      dmxUniverse: 1,
      dmxChannel: 1,
    }),
  );
  const file = renderFseq(q);
  expect(compareFseq(q, file).changedValues).toBe(0);
  file[32 + 2] = 20;
  file[32 + 512] = 200;
  file[32 + 1535] = 50;
  file[32 + 1536] = 0;
  expect(compareFseq(q, file)).toMatchObject({
    channels: 1896,
    mismatchedFrames: 1,
    mismatchedChannels: 4,
    changedValues: 4,
    maxDelta: 255,
    first: { frame: 0, channel: 3, studio: 0, file: 20 },
  });
});

it('counts absent sparse channels as zero, including unset channels in the middle', () => {
  const q = request();
  // Four logical channels, two stored (first and fourth). Four frames.
  const sparse = Uint8Array.from([
    80, 83, 69, 81, 44, 0, 0, 2, 44, 0, 2, 0, 0, 0, 4, 0, 0, 0, 25, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 1, 0, 0, 3, 0, 0, 1, 0, 0, 255, 0, 255, 0, 255, 0, 255, 0,
  ]);
  expect(compareFseq(q, sparse).changedValues).toBe(0);
  q.show.cues[0].layers[0].colors = ['#ff00ff', '#ff00ff', '#ff00ff'];
  expect(compareFseq(q, sparse)).toMatchObject({
    changedValues: 4,
    mismatchedFrames: 4,
    mismatchedChannels: 1,
    maxDelta: 255,
    first: { frame: 0, channel: 3, studio: 255, file: 0 },
  });
});

it('validates late compressed blocks even when earlier frames differ', () => {
  const q = request();
  const dense = renderFseq(q);
  const first = zlibSync(dense.subarray(32, 40)),
    last = zlibSync(dense.subarray(40));
  const file = new Uint8Array(48 + first.length + last.length);
  file.set(dense.subarray(0, 32));
  file[4] = file[8] = 48;
  file.set([2, 2], 20);
  file.set([0, 0, 0, 0, first.length, 0, 0, 0, 2, 0, 0, 0, last.length, 0, 0, 0], 32);
  file.set(first, 48);
  file.set(last, 48 + first.length);
  expect(compareFseq(q, file).changedValues).toBe(0);
  q.show.master = 0;
  expect(compareFseq(q, file).changedValues).toBe(4);
  file[file.length - 1] ^= 1;
  const progress: number[] = [];
  expect(() => compareFseq(q, file, (n) => progress.push(n))).toThrow();
  expect(progress.at(-1)).toBeLessThan(1);
});

it('rejects partial scope, different width, different cadence and truncation', () => {
  const q = request(),
    file = renderFseq(q);
  expect(() => compareFseq({ ...q, end: 0.55 }, file)).toThrow(/must match/);
  expect(() => compareFseq({ ...q, end: 0.7, stepMs: 50 }, file)).toThrow(/must match/);
  q.show.fixtures[0].ledCount = 2;
  expect(() => compareFseq(q, file)).toThrow(/must match/);
  expect(() => compareFseq(q, file.slice(0, -1))).toThrow(/Truncated/);
});

afterEach(() => vi.unstubAllGlobals());

it('cancels before starting or terminates a private worker and leaves the input Blob owned by Studio', async () => {
  const q = request(),
    file = new Blob([renderFseq(q)]);
  const abort = new AbortController();
  abort.abort();
  await expect(compareFseqWorker(q, file, abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
  const post = vi.fn(),
    stop = vi.fn();
  vi.stubGlobal(
    'Worker',
    class {
      postMessage = post;
      terminate = stop;
    },
  );
  const controller = new AbortController();
  const result = compareFseqWorker(q, file, controller.signal);
  expect(post).toHaveBeenCalledWith({ kind: 'compare', req: q, file });
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(stop).toHaveBeenCalledOnce();
  expect(file.size).toBe(48);
});

it('processes both worker messages, posts only summaries for comparison and rejects invalid Blobs', async () => {
  const scope = {
    postMessage: vi.fn(),
    onmessage: undefined as ((ev: { data: unknown }) => Promise<void>) | undefined,
  };
  vi.stubGlobal('self', scope);
  await import('../fseqRender.worker');
  const stop = vi.fn();
  vi.stubGlobal(
    'Worker',
    class {
      terminate = stop;
      onmessage?: (ev: { data: unknown }) => void;
      postMessage(task: unknown) {
        scope.postMessage.mockImplementation((data) => this.onmessage?.({ data }));
        void scope.onmessage!({ data: task });
      }
    },
  );
  const q = request(),
    signal = new AbortController().signal;
  const bytes = await renderFseqWorker(q, signal);
  expect(bytes.length).toBe(48);
  expect(scope.postMessage).toHaveBeenLastCalledWith({ result: bytes }, { transfer: [bytes.buffer] });
  const file = new Blob([bytes.slice()]);
  scope.postMessage.mockClear();
  const progress = vi.fn();
  const report = await compareFseqWorker(q, file, signal, progress);
  expect(progress).toHaveBeenLastCalledWith(1);
  expect(report.changedValues).toBe(0);
  expect(scope.postMessage).toHaveBeenLastCalledWith({ result: report });
  expect(
    scope.postMessage.mock.calls.every(([m]) => m.result === report || typeof m.progress === 'number'),
  ).toBe(true);
  await expect(compareFseqWorker(q, new Blob(), signal)).rejects.toThrow(/28 bytes/);
  await expect(compareFseqWorker({ ...q, end: 0.55 }, file, signal)).rejects.toThrow(/must match/);
  expect(stop).toHaveBeenCalledTimes(4);
});
