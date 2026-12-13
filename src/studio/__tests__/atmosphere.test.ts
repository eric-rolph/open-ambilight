import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualAtmosphere, isAtmosphere, type AtmosphereConfig } from '../atmosphere';
import { DmxOutput } from '../dmx';
import { buildPatch } from '../patch';
import type { Fixture } from '../model';

const cfg: AtmosphereConfig = { kind: 'haze-2dx', version: 1, channel: 511, universe: 25 };
const pointer = { isTrusted: true, button: 0, isPrimary: true, type: 'pointerdown' } as PointerEvent;
const light = Uint8Array.of(11, 22, 33);
const focused = { visibilityState: 'visible', hasFocus: () => true };

function operator() {
  vi.stubGlobal('document', { ...focused });
  const nonce = '0123456789abcdef0123456789abcdef';
  const post = vi.fn(async (_path: string, _data?: Uint8Array) => ({ lease: nonce }));
  const manual = new ManualAtmosphere(cfg, post, vi.fn());
  return { manual, post, nonce };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Local manual-only atmosphere control', () => {
  it('requires an exact advertised profile, channel footprint and universe', () => {
    expect(isAtmosphere(cfg, 25)).toBe(true);
    expect(isAtmosphere({ ...cfg, channel: 512 }, 25)).toBe(false);
    expect(isAtmosphere({ ...cfg, kind: 'fog-1600', channel: 512 }, 25)).toBe(true);
    for (const kind of ['constructor', 'haze-4d', '', undefined])
      expect(isAtmosphere({ ...cfg, kind }, 25)).toBe(false);
    expect(isAtmosphere(cfg, 24)).toBe(false);
  });
  it('starts dark and rejects untrusted, unreviewed and invalid level requests', async () => {
    const { manual, post } = operator();
    expect(manual.press(pointer, 10, 60, () => true)).toBe(false);
    manual.observe(true);
    expect(manual.press({ ...pointer, isTrusted: false } as PointerEvent, 10, 60, () => true)).toBe(false);
    expect(manual.press(pointer, 10, 60, () => false)).toBe(false);
    expect(manual.press(pointer, 26, 60, () => true)).toBe(false);
    expect(manual.press(pointer, 1, 0, () => true)).toBe(false);
    await manual.send(light);
    expect(post.mock.calls).toEqual([['', light]]);
  });
  it('prefixes a real lighting frame only for an active lease and cancels it before ordinary playback', async () => {
    const { manual, post } = operator();
    manual.observe(true);
    expect(manual.press(pointer, 12, 80, () => true)).toBe(true);
    await manual.send(light);
    await manual.send(light);
    expect(post.mock.calls.map(([p]) => p)).toEqual(['', '/atmosphere/lease', '/atmosphere/hold']);
    expect([...post.mock.calls[2][1]!]).toEqual([
      1, 35, 69, 103, 137, 171, 205, 239, 1, 35, 69, 103, 137, 171, 205, 239, 12, 80, 11, 22, 33,
    ]);
    manual.observe(false);
    expect(post).toHaveBeenLastCalledWith('/atmosphere/off');
    manual.observe(true);
    await manual.send(light);
    expect(post).toHaveBeenLastCalledWith('', light);
    expect(manual.active).toBe(false);
  });
  it('drops a late lease response on release, window hide or lost capture', async () => {
    for (const loss of ['release', 'hidden', 'capture']) {
      const { manual, post, nonce } = operator();
      let held = true;
      manual.observe(true);
      expect(manual.press(pointer, 4, 15, () => held)).toBe(true);
      let acknowledge!: (x: { lease: string }) => void;
      const pending = new Promise<{ lease: string }>((r) => (acknowledge = r));
      post.mockResolvedValueOnce({ lease: nonce }).mockReturnValueOnce(pending);
      const sent = manual.send(light);
      await Promise.resolve();
      if (loss === 'release') manual.release();
      if (loss === 'hidden') vi.stubGlobal('document', { ...focused, visibilityState: 'hidden' });
      if (loss === 'capture') held = false;
      acknowledge({ lease: nonce });
      await sent;
      await manual.send(light);
      expect(manual.active).toBe(false);
      expect(post.mock.calls.map(([p]) => p)).not.toContain('/atmosphere/hold');
    }
  });
  it('limits hold duration even when no more lighting frames arrive', () => {
    vi.useFakeTimers();
    const { manual, post } = operator();
    manual.observe(true);
    expect(manual.press(pointer, 5, 50, () => true)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(post).toHaveBeenLastCalledWith('/atmosphere/off');
    expect(manual.active).toBe(false);
  });
  it('interlocks blackout before throttling, clears on disconnect and rejects the reserved universe', async () => {
    vi.stubGlobal('document', { ...focused });
    const url = 'http://127.0.0.1:8080';
    const root = url + '/api/studio/dmx';
    const fetch = vi.fn(async (_path: string, _init?: RequestInit) =>
      Response.json({
        ok: true,
        version: 1,
        maxUniverses: 4096,
        maxUniverse: 32768,
        token: 'fixture-test',
        outputs: ['Art-Net'],
        atmosphere: cfg,
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const error = vi.fn(),
      out = new DmxOutput(error);
    const f = {
      profile: 'rgb',
      id: 'a',
      ledCount: 1,
      dmxUniverse: 1,
      dmxChannel: 1,
      enabled: true,
    } as Fixture;
    const patch = buildPatch([f]),
      colors = new Map([['a', light]]);
    await out.connect(url);
    const manual = out.atmosphere!;
    out.send(patch, colors);
    expect(manual.ready).toBe(false);
    out.send(patch, colors, false, undefined, true);
    expect(manual.press(pointer, 4, 12, () => true)).toBe(true);
    out.send(patch, colors, true, undefined, true);
    expect(manual.active).toBe(false);
    expect(fetch.mock.calls.map(([path]) => path)).toContain(root + '/atmosphere/off');
    await out.disconnect();
    expect(out.atmosphere).toBeUndefined();
    expect(manual.ready).toBe(false);
    await out.connect(url);
    out.send(buildPatch([{ ...f, dmxUniverse: 25 }]), colors);
    expect(out.connected).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/reserved/));
  });
});
