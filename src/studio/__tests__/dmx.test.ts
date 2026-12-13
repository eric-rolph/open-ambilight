import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmxOutput } from '../dmx';
import { buildPatch } from '../patch';
import type { Fixture } from '../model';

const url = 'http://127.0.0.1:8080';
const root = url + '/api/studio/dmx';
const caps = {
  ok: true,
  token: 'test',
  outputs: ['Art-Net', 'sACN'],
  version: 1,
  maxUniverse: 32768,
  maxUniverses: 4096,
};
const head = {
  id: 'h',
  ledCount: 1,
  enabled: true,
  dmxUniverse: 1,
  dmxChannel: 1,
  profile: 'head',
  pan: 0,
  tilt: 0,
} as Fixture;
const patch = buildPatch([head]);
const rgb = new Map([['h', Uint8Array.of(255, 0, 0)]]);
const success = () => Response.json({ ok: true });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Studio output via simulated local bridge', () => {
  it('requires operator connection, local URL and explicit capability before the first frame', async () => {
    const send = vi.fn().mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal('fetch', send);
    const out = new DmxOutput(vi.fn());
    out.send(patch, rgb);
    for (const address of ['http://192.0.2.1', 'https://127.0.0.1.example.com', url + '/path']) {
      await expect(out.connect(address)).rejects.toThrow(/local bridge/);
    }
    expect(send).not.toHaveBeenCalled();
    await expect(out.connect(url)).rejects.toThrow(/does not support/);
    expect(out.connected).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('applies backpressure, prioritizes blackout and snapshots the last moving-head angles', async () => {
    let complete!: (response: Response) => void;
    const delayed = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const frames: number[][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: RequestInit) => {
        if (path === root + '/open') return Response.json(caps);
        if (path === root) {
          frames.push([...(init.body as Uint8Array).slice(10, 18)]);
          if (frames.length === 1) return delayed;
        }
        return success();
      }),
    );
    const errors = vi.fn();
    const out = new DmxOutput(errors);
    expect(await out.connect(url)).toBe('Art-Net + sACN');
    const aims = new Map([['h', { pan: 180, tilt: -90 }]]);
    out.send(patch, rgb, false, aims);
    for (let i = 0; i < 20; i++) out.send(patch, rgb);
    aims.get('h')!.pan = 0;
    out.send(patch, rgb, true, aims);
    expect(frames).toEqual([[255, 255, 0, 0, 255, 255, 0, 0]]);
    complete(success());
    await vi.waitFor(() => expect(frames[1]).toEqual([255, 255, 0, 0, 0, 0, 0, 0]));
    out.send(buildPatch([{ ...head, enabled: false }]), rgb, false, aims);
    await vi.waitFor(() => expect(frames[2]).toEqual([255, 255, 0, 0, 0, 0, 0, 0]));
    expect(out.connected).toBe(true);
    await out.disconnect();
    expect(out.connected).toBe(false);
    expect(errors).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenLastCalledWith(
      root + '/stop',
      expect.objectContaining({ keepalive: true, method: 'POST' }),
    );
  });

  it('disarms if the patch changes under an in-flight frame', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(Response.json(caps))
      .mockResolvedValueOnce(success())
      .mockResolvedValueOnce(success());
    vi.stubGlobal('fetch', send);
    const errors = vi.fn();
    const out = new DmxOutput(errors);
    await out.connect(url);
    out.send(patch, rgb);
    out.send(buildPatch([{ ...head, dmxChannel: 10 }]), rgb);
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/Patch changed/));
    expect(send).toHaveBeenCalledTimes(3);
    expect(out.connected).toBe(false);
  });

  it('reports bridge rejection and disarms without retrying non-black frames', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(Response.json(caps))
      .mockResolvedValueOnce(Response.json({ error: 'UDP write failed' }, { status: 502 }))
      .mockResolvedValueOnce(success());
    vi.stubGlobal('fetch', send);
    const errors = vi.fn();
    const out = new DmxOutput(errors);
    await out.connect(url);
    out.send(patch, rgb);
    await vi.waitFor(() => expect(errors).toHaveBeenCalledWith('UDP write failed'));
    expect(out.connected).toBe(false);
    out.send(patch, rgb);
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe('custom mode review in the current connection only', () => {
  const customHead = {
    ...head,
    zoom: 31,
    focusDistance: 0.8,
    personality: {
      manufacturer: 'Acme',
      name: 'Spot',
      mode: 'test',
      cells: 1,
      panRange: 360,
      tiltRange: 180,
      channels: [
        { name: 'dim', role: 'dimmer' },
        { name: 'zoom', role: 'zoom' },
        { name: 'focus', role: 'focus' },
        { name: 'pan', role: 'pan' },
      ],
    },
  } as Fixture;
  const custom = buildPatch([customHead]);

  function monitor(holdMask = true) {
    const frames: number[][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: RequestInit) => {
        if (path === root + '/open') return Response.json({ ...caps, holdMask });
        if (path === root) frames.push([...(init.body as Uint8Array).slice(10, 14)]);
        return success();
      }),
    );
    const errors = vi.fn();
    return { out: new DmxOutput(errors), frames, errors };
  }

  it('never sends a custom mode without review and requires a bridge with hold masks', async () => {
    const { out, errors, frames } = monitor();
    await out.connect(url);
    out.send(custom, rgb);
    expect(out.connected).toBe(false);
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/Review/));
    expect(frames).toEqual([]);
    const old = monitor(false);
    await expect(old.out.connect(url, custom.layoutKey)).rejects.toThrow(/Update/);
    expect(old.frames).toEqual([]);
    expect(fetch).toHaveBeenLastCalledWith(root + '/stop', expect.any(Object));
  });

  it('refuses a muted custom mover before its position has been initialized', async () => {
    const { out, frames, errors } = monitor();
    const muted = buildPatch([{ ...customHead, enabled: false }]);
    await out.connect(url, muted.layoutKey);
    out.send(muted, rgb);
    expect(out.connected).toBe(false);
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/muted/));
    expect(frames).toEqual([]);
  });

  it('preserves optics while dark, and disarms on assignment change even at the same address', async () => {
    const { out, frames, errors } = monitor();
    await out.connect(url, custom.layoutKey);
    const aims = new Map([['h', { pan: 180, tilt: 0, zoom: 2, focusDistance: 0.5 }]]);
    out.send(custom, rgb, false, aims);
    expect(frames[0]).toEqual([255, 0, 128, 255]);
    aims.get('h')!.zoom = 60;
    out.send(custom, rgb, true, aims);
    await vi.waitFor(() => expect(frames[1]).toEqual([0, 0, 128, 255]));
    const changed = structuredClone(customHead);
    changed.personality!.channels.reverse();
    out.send(buildPatch([changed]), rgb);
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/Review/));
    expect(out.connected).toBe(false);
    expect(frames).toHaveLength(2);
  });
});
