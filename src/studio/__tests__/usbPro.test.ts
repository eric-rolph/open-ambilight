import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmxOutput } from '../dmx';
import { usbProSupported } from '../usbPro';
import { buildPatch, encodeDmx } from '../patch';
import { fixture } from '../presets';
import { applyPersonality } from '../personalities';
import { touringModes } from '../touring';

const rgb = fixture('strip', 'rim', 0, 0, 0, {
  id: 'a',
  enabled: true,
  ledCount: 1,
  profile: 'rgb',
  dmxUniverse: 7,
  dmxChannel: 510,
});
const patch = buildPatch([rgb]);
const colors = new Map([['a', Uint8Array.of(0x7e, 0x23, 0xe7)]]);
const reset = () => vi.advanceTimersByTimeAsync(0);
const advance = (ms = 25) => vi.advanceTimersByTimeAsync(ms);
const params = [126, 3, 5, 0, 44, 1, 17, 10, 40, 231];
const id = [126, 10, 4, 0, 0x56, 0x34, 0x12, 0, 231];
const blank = new Uint8Array(512);

function mock() {
  vi.useFakeTimers();
  const writes: Uint8Array[] = [];
  const errors = vi.fn();
  const config = {
    product: 0x6001,
    params: params.slice(),
    serial: id.slice(),
    write: (_frame: Uint8Array) => Promise.resolve(),
  };
  let queue: ReadableStreamDefaultController<Uint8Array>;
  const port = Object.assign(new EventTarget(), {
    open: vi.fn(async (_: unknown) => {}),
    close: vi.fn(async () => {}),
    getInfo: () => ({ usbVendorId: 0x0403, usbProductId: config.product }),
    readable: new ReadableStream<Uint8Array>({
      start(c) {
        queue = c;
      },
    }),
    writable: new WritableStream<Uint8Array>({
      write(data) {
        const copy = data.slice();
        writes.push(copy);
        if (data[1] === 3) {
          // Unsolicited DMX packets can contain frame delimiters in their payload.
          queue.enqueue(Uint8Array.of(126, 5, 3, 0, 0, 126, 231, 231, ...config.params.slice(0, 3)));
          queue.enqueue(Uint8Array.from(config.params.slice(3)));
        } else if (data[1] === 10) {
          for (const b of config.serial) queue.enqueue(Uint8Array.of(b));
        } else return config.write(data);
      },
    }),
  });
  const requestPort = vi.fn(async (_: unknown) => port);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', { serial: { requestPort } });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('Unexpected bridge request')));
  vi.stubGlobal('window', new EventTarget());
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  const out = new DmxOutput(errors);
  const slots = () => writes.filter((x) => x[1] === 6).map((x) => x.slice(5, 517));
  return { writes, errors, out, slots, config, port, requestPort, doc };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Direct USB Pro, simulated Web Serial only', () => {
  it('requires Web Serial, review, one populated universe and optional decimal serial before requesting a port', async () => {
    const { out, requestPort } = mock();
    expect(usbProSupported()).toBe(true);
    await expect(out.connectUsb(patch, '')).rejects.toThrow(/review/i);
    const split = buildPatch([rgb, { ...rgb, id: 'b', dmxUniverse: 8 }]);
    await expect(out.connectUsb(split, split.layoutKey)).rejects.toThrow(/single/);
    await expect(out.connectUsb(patch, patch.layoutKey, 'EN999')).rejects.toThrow(/digit/);
    await expect(out.connectUsb(patch, patch.layoutKey, '0')).rejects.toThrow(/digit/);
    await expect(new DmxOutput(vi.fn(), true).connectUsb(patch, patch.layoutKey)).rejects.toThrow(/Studio/);
    vi.stubGlobal('isSecureContext', false);
    expect(usbProSupported()).toBe(false);
    await expect(out.connectUsb(patch, patch.layoutKey)).rejects.toThrow(/secure/);
    expect(requestPort).not.toHaveBeenCalled();
  });
  it('refuses specialist declarations and initially muted motor channels', async () => {
    const { out, requestPort } = mock();
    const lamp = buildPatch([{ ...rgb, dmxChannel: 1, profile: 'head', enabled: false }]);
    const invalid = buildPatch([
      {
        ...rgb,
        dmxChannel: 1,
        profile: 'dimmer',
        personality: {
          manufacturer: 'Acme',
          name: 'Laser projector',
          mode: '1',
          cells: 1,
          panRange: 360,
          tiltRange: 180,
          channels: [{ name: 'Master', role: 'dimmer' }],
        },
      },
    ]);
    expect(invalid.valid).toBe(true);
    await expect(out.connectUsb(invalid, invalid.layoutKey)).rejects.toThrow(/simulation-only/);
    await expect(out.connectUsb(lamp, lamp.layoutKey)).rejects.toThrow(/muted/);
    expect(requestPort).not.toHaveBeenCalled();
  });
  it('handshakes in the requesting gesture, starts dark, respects slot 512, caps rate and closes dark', async () => {
    const { out, writes, requestPort, port, errors, slots } = mock();
    const opening = out.connectUsb(patch, patch.layoutKey, '123456');
    expect(requestPort).toHaveBeenCalledWith({ filters: [{ usbVendorId: 0x0403, usbProductId: 0x6001 }] });
    await expect(opening).resolves.toContain('U7 · #00123456 · 40 Hz');
    expect(port.open).toHaveBeenCalledWith({ baudRate: 57600 });
    expect(writes.map((x) => Array.from(x))).toEqual([
      [126, 3, 2, 0, 0, 0, 231],
      [126, 10, 0, 0, 231],
    ]);
    expect(out.directUsb).toBe(true);
    expect(out.atmosphere).toBeUndefined();
    await expect(out.connectUsb(patch, patch.layoutKey)).rejects.toThrow();
    await expect(out.connect('localhost')).rejects.toThrow();
    out.send(patch, colors);
    await advance(24);
    out.send(patch, colors);
    expect(slots()).toEqual([blank]);
    await advance(1);
    out.send(patch, colors);
    await reset();
    expect([...writes[3].slice(0, 5)]).toEqual([126, 6, 1, 2, 0]);
    expect([...writes[3].slice(-4)]).toEqual([126, 35, 231, 231]);
    expect(writes[3].length).toBe(518);
    await out.disconnect();
    expect(slots().slice(2)).toEqual([blank, blank, blank]);
    expect(out.connected).toBe(false);
    expect(port.close).toHaveBeenCalledOnce();
    expect(port.readable.locked || port.writable.locked).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('rejects cancellation while port picker is open without opening a device', async () => {
    const { out, port } = mock();
    const pending = out.connectUsb(patch, patch.layoutKey);
    await out.disconnect();
    await expect(pending).rejects.toThrow(/cancel/);
    expect(port.open).not.toHaveBeenCalled();
  });
  it('verifies FTDI identification independently of picker filtering', async () => {
    const { out, config, port } = mock();
    config.product = 1;
    await expect(out.connectUsb(patch, patch.layoutKey)).rejects.toThrow(/70304/);
    expect(port.open).not.toHaveBeenCalled();
  });
  it.each([
    ['bad length', [126, 3, 99, 99], id],
    ['sniffer firmware', [126, 3, 5, 0, 44, 3, 17, 10, 40, 231], id],
    ['zero mark', [126, 3, 5, 0, 44, 1, 17, 0, 40, 231], id],
    ['DMX rate >40', [126, 3, 5, 0, 44, 1, 17, 10, 250, 231], id],
    ['corrupted frame', [126, 3, 5, 0, 44, 1, 17, 10, 40, 25], id],
    ['wrong label', [126, 10, 5, 0, 44, 1, 17, 10, 40, 231], id],
    ['unprogrammed serial', params, [126, 10, 4, 0, 255, 255, 255, 15, 231]],
    ['different serial', params, [126, 10, 4, 0, 1, 0, 0, 0, 231]],
  ] as const)('does not transmit lighting data after %s', async (_, p, s) => {
    const { out, config, port, slots } = mock();
    config.params = [...p];
    config.serial = [...s];
    await expect(out.connectUsb(patch, patch.layoutKey, '123456')).rejects.toThrow();
    expect(slots()).toHaveLength(0);
    expect(port.close).toHaveBeenCalledOnce();
    expect(port.readable.locked || port.writable.locked).toBe(false);
    expect(out.connected).toBe(false);
  });
  it('does not arm unbuffered FTDI devices that fail to reply', async () => {
    const { out, config, port, slots } = mock();
    config.params = [];
    const start = expect(out.connectUsb(patch, patch.layoutKey)).rejects.toThrow(/70304/);
    await advance(1100);
    await start;
    expect(slots()).toHaveLength(0);
    expect(port.close).toHaveBeenCalledOnce();
    expect(port.readable.locked || port.writable.locked).toBe(false);
  });
  it('accepts RDM firmware for DMX only, holds generic pan and tilt on blackout and stop', async () => {
    const { out, config, slots } = mock();
    config.params = [126, 3, 5, 0, 4, 2, 17, 10, 0, 231];
    const head = buildPatch([{ ...rgb, dmxChannel: 1, profile: 'head' }]);
    const aim = { pan: 90, tilt: -45 };
    const aims = new Map([['a', aim]]);
    await expect(out.connectUsb(head, head.layoutKey)).resolves.toContain('Auto rate');
    out.send(head, colors, false, aims);
    await advance();
    out.send(head, colors, false, aims);
    await reset();
    aim.pan = 0;
    out.send(head, colors, true, aims);
    await reset();
    await out.disconnect();
    const bytes = slots();
    expect(bytes).toHaveLength(6);
    expect(bytes[1][4]).toBe(231);
    for (const [i, frame] of bytes.entries()) {
      expect([...frame.slice(0, 4)]).toEqual([191, 255, 64, 0]);
      if (i !== 1) expect(frame.slice(4).some(Boolean)).toBe(false);
    }
  });
  it('sends exactly the reviewed custom encoder output, keeps only the hold mask on disconnect', async () => {
    const { out, slots } = mock();
    const mode = touringModes().find((m) => m.catalog === 'rivale-65')!;
    const lamp = applyPersonality({ ...rgb, dmxChannel: 27, kind: 'moving_head' }, mode, true);
    const profile = buildPatch([lamp]);
    const aims = new Map([['a', { pan: 20, tilt: -35, zoom: 11 }]]);
    await out.connectUsb(profile, profile.layoutKey);
    out.send(profile, colors, false, aims);
    await advance();
    out.send(profile, colors, false, aims);
    await reset();
    const expected = encodeDmx(profile, colors, false, aims).slice(10, 522);
    expect(slots()[1]).toEqual(expected);
    const mask = profile.holdMask!;
    const held = expected.map((v, i) => (mask[i >> 3] & (1 << (i & 7)) ? v : 0));
    expect(held.some(Boolean)).toBe(true);
    await out.disconnect();
    expect(slots().slice(2)).toEqual([held, held, held]);
  });
  it('prioritizes blackout over dropped intermediate frames and ignores old work after a stop', async () => {
    const { out, config, slots } = mock();
    await out.connectUsb(patch, patch.layoutKey);
    out.send(patch, colors);
    await advance();
    let resolve!: () => void;
    config.write = () =>
      new Promise<void>((ok) => {
        resolve = ok;
      });
    out.send(patch, colors);
    await advance();
    out.send(patch, new Map());
    out.send(patch, colors, true);
    out.send(patch, colors);
    expect(slots()).toHaveLength(2);
    config.write = () => Promise.resolve();
    resolve();
    await reset();
    expect(slots()[2]).toEqual(blank);
    await out.disconnect();
    expect(slots()).toHaveLength(6);
  });
  it.each(['hidden', 'pagehide', 'unplug', 'stale', 'patch'] as const)(
    'stops direct USB on %s',
    async (reason) => {
      const { out, doc, port, slots, errors } = mock();
      await out.connectUsb(patch, patch.layoutKey);
      out.send(patch, colors);
      await advance();
      out.send(patch, colors);
      await reset();
      if (reason === 'hidden') {
        doc.hidden = true;
        doc.dispatchEvent(new Event('visibilitychange'));
      } else if (reason === 'pagehide') window.dispatchEvent(new Event('pagehide'));
      else if (reason === 'unplug') port.dispatchEvent(new Event('disconnect'));
      else if (reason === 'stale') await advance(1100);
      else out.send(buildPatch([{ ...rgb, dmxChannel: 1 }]), colors);
      expect(out.connected).toBe(false);
      await out.disconnect();
      expect(errors).toHaveBeenCalledOnce();
      expect(port.close).toHaveBeenCalledOnce();
      expect(slots().slice(-3)).toEqual([blank, blank, blank]);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it('revokes a slow writer and reports unconfirmed blackout', async () => {
    const { out, errors, config, slots } = mock();
    await out.connectUsb(patch, patch.layoutKey);
    out.send(patch, colors);
    await advance();
    config.write = () => new Promise<void>(() => {});
    out.send(patch, colors);
    await advance(251);
    expect(out.connected).toBe(false);
    await expect(out.connectUsb(patch, patch.layoutKey)).rejects.toThrow(/use/);
    await advance(750);
    await out.disconnect();
    expect(slots()).toHaveLength(2);
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/timeout/));
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/blackout unconfirmed/i));
  });
});

describe('Bridge submission clock', () => {
  it.each([false, true])(
    'retains backpressure and tolerates sub-millisecond jitter only for clocked=%s',
    async (clocked) => {
      vi.useFakeTimers();
      const calls: Uint8Array[] = [];
      const fetch = vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/open'))
          return Response.json({
            ok: true,
            version: 1,
            outputs: ['Art-Net'],
            token: 'demo',
            maxUniverse: 32768,
            maxUniverses: 4096,
          });
        if (!url.endsWith('/stop')) calls.push((init.body as Uint8Array).slice());
        return Response.json({ ok: true });
      });
      vi.stubGlobal('fetch', fetch);
      const errors = vi.fn();
      const out = new DmxOutput(errors, clocked);
      await out.connect('127.0.0.1:8080');
      out.send(patch, colors);
      out.send(patch, colors);
      await advance(24.95);
      out.send(patch, colors);
      await reset();
      expect(calls).toHaveLength(clocked ? 2 : 1);
      out.send(patch, colors, true);
      await reset();
      expect(calls.at(-1)!.slice(10, 522)).toEqual(blank);
      await out.disconnect();
      expect(errors).not.toHaveBeenCalled();
    },
  );
});
