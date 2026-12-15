import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InteractionInputs } from './inputs';

const origin = 'http://127.0.0.1:5191';
let inputs: InteractionInputs;
let page: EventTarget & { hidden: boolean };
let get: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { origin });
  get = vi.fn();
  vi.stubGlobal('fetch', get);
  inputs = new InteractionInputs(vi.fn());
});

afterEach(() => {
  inputs.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function devices() {
  const device = (id: string) =>
    Object.assign(new EventTarget(), { id, state: 'connected', name: 'Port ' + id });
  const a = device('A'),
    b = device('B');
  const access = Object.assign(new EventTarget(), {
    inputs: new Map([
      [a.id, a],
      [b.id, b],
    ]),
  });
  vi.stubGlobal('navigator', { requestMIDIAccess: vi.fn().mockResolvedValue(access) });
  return { access, a, b };
}

function send(device: EventTarget, ...data: number[]) {
  const event = Object.assign(new Event('midimessage'), { data: Uint8Array.from(data) });
  Object.defineProperty(event, 'timeStamp', { value: performance.now() });
  device.dispatchEvent(event);
}

it('uses one normal MIDI input at a time and leaves other listeners alone', async () => {
  const { a, b, access } = devices();
  const listener = vi.fn();
  a.addEventListener('midimessage', listener);
  await inputs.midi();
  expect(navigator.requestMIDIAccess).toHaveBeenCalledWith();
  expect(inputs.port).toBe('A');
  expect(inputs.ports()).toEqual([
    { id: 'A', name: 'Port A' },
    { id: 'B', name: 'Port B' },
  ]);
  send(a, 0x92, 63, 99);
  send(a, 0xb2, 63, 66);
  send(b, 0x92, 63, 127);
  expect(inputs.read('note', 3, 63)).toBe(99 / 127);
  expect(inputs.read('note', 2, 63)).toBeUndefined();
  expect(inputs.read('cc', 3, 63)).toBe(66 / 127);
  expect(inputs.read('note', 3, 191)).toBeUndefined();
  inputs.select('B');
  expect(inputs.read('note', 3, 63)).toBeUndefined();
  send(a, 0x92, 63, 99);
  expect(inputs.read('note', 3, 63)).toBeUndefined();
  send(b, 0x90, 1, 127);
  expect(inputs.read('note', 1, 1)).toBe(1);
  b.state = 'disconnected';
  access.dispatchEvent(new Event('statechange'));
  expect(inputs.port).toBe('');
  expect(inputs.read('note', 1, 1)).toBeUndefined();
  inputs.stopMidi();
  send(a, 0x92, 63, 1);
  expect(listener).toHaveBeenCalledTimes(4);
});

it('learns the first matching note-on or CC and preserves a tap across multiple readers', async () => {
  const { a } = devices();
  await inputs.midi();
  const callback = vi.fn();
  inputs.learn(callback);
  send(a, 0xf8);
  send(a, 0x80, 1, 40);
  send(a, 0x90, 1, 0);
  send(a, 0x90, 3, 255);
  expect(inputs.learning).toBe(true);
  send(a, 0x9f, 40, 64);
  send(a, 0x8f, 40, 12);
  expect(callback).toHaveBeenCalledExactlyOnceWith({ kind: 'note', channel: 16, number: 40 });
  expect(inputs.learning).toBe(false);
  for (let i = 0; i < 2; ++i) expect(inputs.read('note', 16, 40)).toBe(64 / 127);
  vi.advanceTimersByTime(50);
  expect(inputs.read('note', 16, 40)).toBe(0);
  inputs.learn(callback);
  send(a, 0xb1, 7, 0);
  expect(callback).toHaveBeenLastCalledWith({ kind: 'cc', channel: 2, number: 7 });
  inputs.learn(callback);
  inputs.cancelLearn();
  send(a, 0x90, 1, 57);
  expect(callback).toHaveBeenCalledTimes(2);
  send(a, 0xb0, 123, 0);
  expect(inputs.read('note', 1, 1)).toBeUndefined();
  window.dispatchEvent(new Event('blur'));
  expect(inputs.read('cc', 2, 7)).toBeUndefined();
});

it('does not revive an old permission request after release or disposal', async () => {
  const { a } = devices();
  const pending = inputs.midi();
  inputs.release();
  await pending;
  expect(inputs.port).toBe('');
  const late = inputs.midi();
  inputs.dispose();
  await late;
  send(a, 0x90, 36, 127);
  expect(inputs.port).toBe('');
  expect(inputs.read('note', 1, 36)).toBeUndefined();
});

const level = (value: number, ageMs = 0) => ({
  path: '/open-ambilight/preview/level',
  tags: 'f',
  args: [value],
  timeTag: null as string | null,
  ageMs,
});
const reply = (messages: number, events: ReturnType<typeof level>[], listening = true) => ({
  ok: true,
  json: async () => ({ osc: { listening, messages, events } }),
});

it('requires explicit launcher opt-in and only reads the monitor', async () => {
  expect(get).not.toHaveBeenCalled();
  vi.stubGlobal('location', { origin: 'https://eric-rolph.github.io' });
  inputs.startOSC();
  expect(inputs.oscEnabled).toBe(false);
  expect(get).not.toHaveBeenCalled();
  vi.stubGlobal('location', { origin });
  get.mockResolvedValue(reply(1, [level(0.75)]));
  inputs.startOSC();
  inputs.startOSC();
  await vi.advanceTimersByTimeAsync(1);
  expect(get).toHaveBeenCalledExactlyOnceWith(
    'http://127.0.0.1:5199/api/status',
    expect.objectContaining({
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    }),
  );
  expect(inputs.read('osc', 1, 1)).toBe(0.75);
  await vi.advanceTimersByTimeAsync(500);
  expect(inputs.read('osc', 1, 1)).toBeUndefined();
  get.mockResolvedValue(reply(2, [{ ...level(0.5), timeTag: '1' }]));
  await vi.advanceTimersByTimeAsync(50);
  expect(inputs.read('osc', 1, 1)).toBe(0.5);
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  page.hidden = false;
  expect(inputs.oscEnabled).toBe(false);
  expect(inputs.read('osc', 1, 1)).toBeUndefined();
  const calls = get.mock.calls.length;
  await vi.advanceTimersByTimeAsync(1200);
  expect(get).toHaveBeenCalledTimes(calls);
});

it('rejects history, non-level messages, deferred bundles, invalid floats and lost monitors', async () => {
  const bad = [
    level(0.5, 1),
    level(2),
    level(-1),
    level(NaN),
    level(0.5, -1),
    { ...level(0.3), timeTag: '999999999' },
    { ...level(0.8), tags: 's' },
    { ...level(0.9), path: '/other' },
  ];
  get
    .mockResolvedValueOnce(reply(bad.length, bad))
    .mockResolvedValueOnce(reply(9, [level(0.25)]))
    .mockResolvedValueOnce(reply(10, [level(0.9)], false))
    .mockResolvedValueOnce(reply(1, [level(0.2)]))
    .mockRejectedValue(Error('Stopped'));
  inputs.startOSC();
  await vi.advanceTimersByTimeAsync(1);
  expect(inputs.read('osc', 0, 0)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(50);
  expect(inputs.read('osc', 0, 0)).toBe(0.25);
  await vi.advanceTimersByTimeAsync(50);
  expect(inputs.read('osc', 0, 0)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(50);
  expect(inputs.read('osc', 0, 0)).toBe(0.2);
  await vi.advanceTimersByTimeAsync(50);
  expect(inputs.read('osc', 0, 0)).toBeUndefined();
});

it('keeps a short OSC pulse for one draw and never retriggers it from the same history', async () => {
  get.mockResolvedValueOnce(reply(0, [])).mockResolvedValue(reply(2, [level(0, 10), level(0.875, 25)]));
  inputs.startOSC();
  await vi.advanceTimersByTimeAsync(55);
  expect(inputs.read('osc', 1, 1)).toBe(0.875);
  await vi.advanceTimersByTimeAsync(50);
  expect(inputs.read('osc', 1, 1)).toBe(0);
});

it('rejects an outstanding response after release and resumes only on fresh input', async () => {
  let finish!: (s: unknown) => void;
  get
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(reply(1, [level(1, 60)]))
    .mockResolvedValueOnce(reply(2, [level(0.75, 5)]));
  inputs.startOSC();
  inputs.release();
  finish(reply(1, [level(1)]));
  await vi.advanceTimersByTimeAsync(55);
  expect(inputs.read('osc', 0, 0)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(50);
  expect(inputs.read('osc', 0, 0)).toBe(0.75);
});

it('does not restart polling when a delayed response arrives after disposal', async () => {
  let finish!: (s: unknown) => void;
  get.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  inputs.startOSC();
  const signal = get.mock.calls[0][1].signal;
  inputs.dispose();
  expect(signal.aborted).toBe(true);
  finish(reply(1, [level(1)]));
  await vi.advanceTimersByTimeAsync(1000);
  expect(get).toHaveBeenCalledTimes(1);
  expect(inputs.read('osc', 0, 0)).toBeUndefined();
});
