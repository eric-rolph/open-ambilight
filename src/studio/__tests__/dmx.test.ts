import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmxOutput } from '../dmx';
import { buildPatch, autoPatch } from '../patch';
import type { Fixture } from '../model';
import { applyPersonality } from '../personalities';
import { touringModes } from '../touring';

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
  it('keeps the worker alive for the same stop while a failed send is being acknowledged', async () => {
    const errors: string[] = [];
    let finish!: (response: Response) => void;
    const stopped = new Promise<Response>((resolve) => { finish = resolve; });
    const fetch = vi.fn(async (path: string) => {
      if (path === root + '/open') return Response.json({ ...caps, holdMask: true });
      if (path === root + '/stop') return stopped;
      return Response.json({ ok: true, universes: 0 });
    });
    vi.stubGlobal('fetch', fetch);
    const out = new DmxOutput((error) => errors.push(error), true);
    await out.connect(url, patch.layoutKey);
    out.send(patch, rgb);
    await vi.waitFor(() => expect(errors[0]).toMatch(/partial frame/));
    let ended = false;
    const close = out.disconnect().then(() => { ended = true; });
    const reopen = out.connect(url, patch.layoutKey);
    await Promise.resolve();
    expect(fetch.mock.calls.filter(([path]) => path === root + '/open')).toHaveLength(1);
    const cancelled = out.disconnect();
    expect(ended).toBe(false);
    finish(Response.json({ ok: false, error: 'no reply' }));
    await expect(reopen).rejects.toThrow(/cancelled/);
    await Promise.all([close, cancelled]);
    expect(ended).toBe(true);
    expect(fetch.mock.calls.filter(([path]) => path === root + '/stop')).toHaveLength(1);
    expect(errors.at(-1)).toMatch(/Blackout unconfirmed.*no reply/);
  });

  it('keeps tracked stationary wheel detents through browser output and blackout', async () => {
    const mode = touringModes().find(p => p.catalog === 'vl3600-49')!;
    const fixture = applyPersonality({ ...head, kind: 'moving_head' }, mode, true);
    const layout = buildPatch([fixture]);
    const wheels: number[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (path: string, init: RequestInit) => {
      if (path === root + '/open') return Response.json({ ...caps, holdMask: true });
      // DMX slots 18–20 plus ten bytes of header and universe number.
      if (path === root) wheels.push(Array.from((init.body as Uint8Array).slice(27, 30)));
      return success();
    }));
    const out = new DmxOutput(vi.fn());
    await out.connect(url, layout.layoutKey);
    const aim = {pan:5,tilt:0,fixedGobo:'vl3600-49:2',indexedGobo:'vl3600-49:4'};
    out.send(layout, new Map([[fixture.id, new Uint8Array([200,0,0])]]), false, new Map([[fixture.id, aim]]));
    out.send(layout, new Map(), true);
    await vi.waitFor(() => expect(wheels).toEqual([[52,0,23],[52,0,23]]));
    await out.disconnect();
  });
  const plan = {
    version: 1 as const,
    routes: [{ protocol: 'artnet' as const, ip: '192.0.2.11', first: 1, last: 1, start: 0 }],
  };
  const routed = { ...caps, version: 2, routePlan: plan, outputs: ['Art-Net'] };
  const usb = {
    ...caps, outputs: ['ENTTEC DMX USB Pro · U7'], usbUniverse: 7, holdMask: true, maxUniverse: 7, maxUniverses: 1,
  };

  it('pins the single selected USB universe through the first frame and preserves Studio addresses', async () => {
    const send = vi.fn(async (path: string, _init: RequestInit) =>
      path.endsWith('/open') ? Response.json(usb) : success(),
    );
    vi.stubGlobal('fetch', send);
    const errors = vi.fn();
    const out = new DmxOutput(errors);
    const u7 = buildPatch([{ ...head, dmxUniverse: 7 }]);
    const occupied = [7];
    const opening = out.connect(url, undefined, undefined, occupied);
    occupied[0] = 1;
    expect(await opening).toBe(usb.outputs[0]);
    out.send(patch, rgb);
    expect(out.connected).toBe(false);
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/only U7/));
    expect(send.mock.calls.map(([path]) => path)).toEqual([root + '/open', root + '/stop']);
    await out.connect(url, undefined, undefined, u7.universes);
    out.send(u7, rgb);
    expect(send.mock.calls[3][0]).toBe(root);
    expect([...(send.mock.calls[3][1].body as Uint8Array).slice(8, 10)]).toEqual([0, 7]);
    await out.disconnect();
  });

  it('releases an unverified or incompatible USB lease without sending any slots', async () => {
    for (const [occupied, response] of [
      [undefined, usb],
      [[1], usb],
      [[1, 7], usb],
      [[7], { ...usb, holdMask: false }],
      [[7], { ...usb, maxUniverse: 8 }],
      [[7], { ...usb, outputs: ['Art-Net'] }],
      [[7], { ...usb, usbUniverse: undefined }],
      [[7], { ...usb, atmosphere: {} }],
      [[7], { ...usb, version: 2, routePlan: plan }],
    ] as const) {
      const send = vi.fn(async (path: string) => path.endsWith('/open') ? Response.json(response) : success());
      vi.stubGlobal('fetch', send);
      const out = new DmxOutput(vi.fn());
      await expect(out.connect(url, undefined, undefined, occupied)).rejects.toThrow();
      expect(send.mock.calls.map(([path]) => path)).toEqual([root + '/open', root + '/stop']);
      expect(out.connected).toBe(false);
    }
  });
  it.each([
    ['legacy bridge ignoring a plan', caps, true],
    ['unexpected destinations', routed, false],
    [
      'changed address',
      { ...routed, routePlan: { ...plan, routes: [{ ...plan.routes[0], ip: '192.0.2.12' }] } },
      true,
    ],
    [
      'unexpected effects unit',
      { ...routed, atmosphere: { version: 1, kind: 'haze-2dx', universe: 2, channel: 1 } },
      true,
    ],
    ['bad capacity', { ...routed, maxUniverses: 0 }, true],
    ['unknown version', { ...routed, version: 3 }, true],
  ] as const)('releases an unused lease on %s', async (_, reply, expected) => {
    const send = vi.fn().mockResolvedValueOnce(Response.json(reply)).mockResolvedValueOnce(success());
    vi.stubGlobal('fetch', send);
    const out = new DmxOutput(vi.fn());
    await expect(out.connect(url, undefined, expected ? { plan, patch } : undefined)).rejects.toThrow();
    out.send(patch, rgb);
    expect(send.mock.calls.map(([endpoint]) => endpoint)).toEqual([root + '/open', root + '/stop']);
    expect(out.connected).toBe(false);
  });

  it('pins the patch even before the first routed frame and never connects with gaps', async () => {
    const changed = buildPatch([{ ...head, dmxUniverse: 2 }]);
    const send = vi.fn(async (path: string) => (path.endsWith('/open') ? Response.json(routed) : success()));
    vi.stubGlobal('fetch', send);
    const error = vi.fn();
    const out = new DmxOutput(error);
    await expect(out.connect(url, undefined, { plan, patch: changed })).rejects.toThrow();
    expect(await out.connect(url, undefined, { plan, patch })).toBe('Art-Net · 1 route');
    out.send(changed, rgb);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/patch changed/i));
    expect(send.mock.calls.map(([endpoint]) => endpoint)).toEqual([
      root + '/open',
      root + '/stop',
      root + '/open',
      root + '/stop',
    ]);
    expect(out.connected).toBe(false);
  });

  it('keeps the Studio address on the wire for the reviewed bridge to route', async () => {
    const response = { ...routed, routePlan: { ...plan, routes: [{ ...plan.routes[0], start: 118 }] } };
    const send = vi.fn(async (path: string, _init: RequestInit) =>
      path.endsWith('/open') ? Response.json(response) : success(),
    );
    vi.stubGlobal('fetch', send);
    const out = new DmxOutput(vi.fn());
    await out.connect(url, undefined, { plan: response.routePlan, patch });
    out.send(patch, rgb);
    const [endpoint, init] = send.mock.calls[1];
    expect(endpoint).toBe(root);
    expect([...(init.body as Uint8Array).slice(8, 10)]).toEqual([0, 1]);
    await out.disconnect();
  });

  it('blackouts a 400-fixture rig using the hold mask and centered VL drive defaults', async () => {
    const modes = touringModes();
    const fixtures = autoPatch(
      Array.from({ length: 400 }, (_, i) =>
        applyPersonality({ ...head, id: 'f' + i, rotation: 0 }, modes[i % modes.length], true),
      ),
    );
    const layout = buildPatch(fixtures);
    expect(layout.valid).toBe(true);
    const colors = new Map(fixtures.map((f) => [f.id, new Uint8Array(f.ledCount * 3).fill(193)]));
    const frames: Uint8Array[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: RequestInit) => {
        if (path === root + '/open') return Response.json({ ...caps, holdMask: true });
        if (path === root) frames.push((init.body as Uint8Array).slice());
        return success();
      }),
    );
    const errors = vi.fn();
    const out = new DmxOutput(errors);
    await out.connect(url, layout.layoutKey);
    out.send(layout, colors);
    out.send(layout, colors, true);
    await vi.waitFor(() => expect(frames.length).toBe(2));
    const [live, dark] = frames;
    expect(live.length).toBe(8 + layout.universes.length * 578);
    expect(
      layout.rows.every((row) => {
        const { offset } = row.spans[0];
        return live.subarray(offset, offset + row.channels).includes(193);
      }),
    ).toBe(true);
    // Reconstruct the bridge's stale-frame hold behavior from the wire mask.
    const expected = live.slice();
    const mask = 8 + layout.universes.length * 514;
    for (let u = 0; u < layout.universes.length; u++) {
      for (let slot = 0; slot < 512; slot++) {
        if (!(live[mask + 64 * u + (slot >> 3)] & (1 << (slot & 7)))) expected[10 + 514 * u + slot] = 0;
      }
    }
    // Disconnect clears all three banked bytes together. A connected VL
    // blackout still sends the chart's midpoint with the rotation bank off.
    for (const row of layout.rows) if (row.custom?.mode.catalog?.startsWith('vl3600-')) {
      const base = row.spans[0].offset;
      for (const selector of [20,24,38,41]) {
        const start = base + selector - 1;
        expect(Array.from(expected.subarray(start, start + 3))).toEqual([0,0,0]);
        expected.set([127,255], start + 1);
      }
    }
    expect(dark).toEqual(expected);
    expect(errors).not.toHaveBeenCalled();
    await out.disconnect();
  });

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

  it.each([1, 3, '2', null])('disarms before queued output after an invalid universe count (%j)', async count => {
    const split = buildPatch([head, { ...head, id: 'other', dmxUniverse: 7 }]);
    const send = vi.fn(async (path: string) => {
      if (path === root + '/open') return Response.json(caps);
      if (path === root) return Response.json({ ok: true, universes: count });
      return success();
    });
    vi.stubGlobal('fetch', send);
    const errors = vi.fn();
    const out = new DmxOutput(errors);
    await out.connect(url);
    out.send(split, rgb);
    out.send(split, rgb, true);
    await vi.waitFor(() => expect(out.connected).toBe(false));
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/partial frame/i));
    out.send(split, rgb);
    expect(send.mock.calls.map(([path]) => path)).toEqual([root + '/open', root, root + '/stop']);
  });

  it('accepts exact counts, older replies without counts and separate manual replies', async () => {
    for (const [hello, reply] of [
      [caps, { ok: true, universes: 1 }],
      [caps, { ok: true }],
      [{ ...caps, outputs: ['Art-Net'], atmosphere: { version: 1, kind: 'haze-2dx', universe: 2, channel: 1 } },
        { ok: true, universes: 2 }],
    ] as const) {
      const send = vi.fn(async (path: string) => {
        if (path.endsWith('/open')) return Response.json(hello);
        return path === root ? Response.json(reply) : success();
      });
      vi.stubGlobal('fetch', send);
      const errors = vi.fn();
      const out = new DmxOutput(errors);
      await out.connect(url);
      out.send(patch, rgb);
      out.send(patch, rgb, true);
      await vi.waitFor(() => expect(send.mock.calls.filter(([path]) => path === root)).toHaveLength(2));
      expect(errors).not.toHaveBeenCalled();
      expect(out.connected).toBe(true);
      await out.disconnect();
    }
  });

  it('ignores a late partial reply after a different session has opened', async () => {
    let finish!: (response: Response) => void;
    const delayed = new Promise<Response>((resolve) => { finish = resolve; });
    const send = vi.fn(async (path: string) => {
      if (path.endsWith('/open')) return Response.json(caps);
      return path === root ? delayed : success();
    });
    vi.stubGlobal('fetch', send);
    const errors = vi.fn();
    const out = new DmxOutput(errors);
    await out.connect(url);
    out.send(patch, rgb);
    await out.disconnect();
    await out.connect(url);
    finish(Response.json({ ok: true, universes: 0 }));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(out.connected).toBe(true);
    expect(errors).not.toHaveBeenCalled();
    await out.disconnect();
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

  it.each([false, true])(
    'refuses to initialize a muted generic mover at zero motor values, blackout %s',
    async (dark) => {
      const { out, frames, errors } = monitor();
      const muted = buildPatch([{ ...head, enabled: false }]);
      await out.connect(url);
      out.send(muted, rgb, dark);
      expect(frames).toEqual([]);
      expect(out.connected).toBe(false);
      expect(errors).toHaveBeenCalledWith(expect.stringMatching(/muted/));
    },
  );

  it('rejects a muted generic mover in a mixed rig before writing any universe', async () => {
    const { out, frames } = monitor();
    const mixed = buildPatch([customHead, { ...head, id: 'second', dmxUniverse: 2, enabled: false }]);
    await out.connect(url, mixed.layoutKey);
    out.send(mixed, rgb);
    expect(frames).toEqual([]);
    expect(out.connected).toBe(false);
  });

  it.each(['pan', 'tilt', 'zoom', 'focusDistance'])(
    'disarms on a non-finite %s instead of sending a motor endpoint',
    async (axis) => {
      const { out, frames, errors } = monitor();
      await out.connect(url, custom.layoutKey);
      out.send(
        custom,
        rgb,
        false,
        new Map([['h', { pan: 0, tilt: 0, zoom: 30, focusDistance: 0.5, [axis]: NaN }]]),
      );
      expect(frames).toEqual([]);
      expect(out.connected).toBe(false);
      expect(errors).toHaveBeenCalledWith(expect.stringMatching(/position/));
    },
  );

  it.each([-0.01, 1.01])('refuses out-of-range lens focus %s before the encoder clamps it', async focusDistance => {
    const { out, frames, errors } = monitor();
    await out.connect(url, custom.layoutKey);
    out.send(custom, rgb, false, new Map([['h', { pan: 0, tilt: 0, focusDistance }]]));
    expect(frames).toEqual([]);
    expect(out.connected).toBe(false);
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/position/));
  });

  it('requires a fresh review when batten mounting changes even though channel order is identical', async () => {
    const { out, frames, errors } = monitor();
    const mode = touringModes().find((p) => p.catalog === 'x4-bar-20-89')!;
    const f = applyPersonality({ ...head, rotation: 90 }, mode, true);
    const placed = buildPatch([f]);
    await out.connect(url, placed.layoutKey);
    out.send(buildPatch([{ ...f, rotation: -90 }]), new Map([['h', new Uint8Array(60)]]));
    expect(frames).toEqual([]);
    expect(out.connected).toBe(false);
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/Review/));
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

  it('preserves the original handshake validation error when rollback /stop fails', async () => {
    const send = vi.fn(async (path: string) => {
      if (path === root + '/open') return Response.json({ ...caps, holdMask: false });
      if (path === root + '/stop') throw new Error('socket hangup');
      return success();
    });
    vi.stubGlobal('fetch', send);
    const out = new DmxOutput(vi.fn());
    await expect(out.connect(url, custom.layoutKey)).rejects.toThrow(/Update the local Studio bridge/);
    expect(out.connected).toBe(false);
    expect(send.mock.calls.map(([path]) => path)).toEqual([root + '/open', root + '/stop']);
  });
});
