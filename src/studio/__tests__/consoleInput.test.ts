import { describe, expect, it, vi, afterEach } from 'vitest';
import { ConsoleInput, decodeConsole, paintConsole } from '../consoleInput';
import type { Frame } from '../engine';
import type { Show, Fixture } from '../model';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality, type Personality } from '../personalities';

const frame = (): Frame => ({ rgb: new Map(), aim: new Map() });
const fixture = (id: string, profile: Fixture['profile'] = 'rgb', ledCount = 1): Fixture =>
  ({
    id,
    name: id,
    group: 'center',
    pan: 0,
    tilt: 0,
    profile,
    ledCount,
    enabled: true,
    dmxUniverse: 1,
    dmxChannel: 1,
  }) as Fixture;
const show = { master: 1, levels: { center: 1 } } as Show;
function packet(rows: [number, number[], number?][], sacn = false) {
  const bytes = new Uint8Array(10 + rows.reduce((n, [, slots]) => n + 6 + slots.length, 0));
  const view = new DataView(bytes.buffer);
  bytes.set([79, 65, 67, 49, +sacn, 0, 0, +sacn]);
  view.setUint16(8, rows.length);
  let i = 10;
  for (const [u, data, age = 0] of rows) {
    view.setUint16(i, u);
    view.setUint16(i + 2, age);
    view.setUint16(i + 4, data.length);
    bytes.set(data, i + 6);
    i += 6 + data.length;
  }
  return bytes;
}
const packet1 = packet([[1, [64, 128, 255]]]);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('read-only console preview', () => {
  it('reads one USB Pro snapshot at its mapped Studio address and rejects an extra port', () => {
    const usb = packet([[7, [126, 231], 500]], true);
    usb[4] = 2;
    const received = decodeConsole(usb, 1000);
    expect(received.protocol).toBe('DMX USB');
    expect(received.records.get(7)).toEqual({ slots: Uint8Array.of(126, 231), expires: 3000 });
    const extra = packet([[7, [1]], [8, [2]]], true);
    extra[4] = 2;
    expect(() => decodeConsole(extra, 1000)).toThrow();
  });

  it('verifies snapshots and per-universe ages independently', () => {
    const bytes = packet(
      [
        [1, [1, 2, 3], 250],
        [2, [2, 3], 2000],
      ],
      true,
    );
    const data = decodeConsole(bytes, 100);
    expect(data.protocol).toBe('sACN');
    expect(data.start).toBe(1);
    expect(data.records.get(2)!.expires).toBe(600);
    for (const bad of [
      bytes.slice(1),
      bytes.slice(0, -1),
      packet([[0, [0]]]),
      packet([
        [1, [1]],
        [1, [2]],
      ]),
      packet([[1, Array(513).fill(1)]]),
      packet([[1, [1], 2500]]),
      packet([[32769, []]]),
    ])
      expect(() => decodeConsole(bad, 100)).toThrow();
  });
  it('preserves pixel indexing across missing universes and makes stale slots black', () => {
    const patch = buildPatch([{ ...fixture('bar', 'rgb', 3), dmxChannel: 510 }]);
    const snapshot = decodeConsole(packet([[2, [1, 2, 3, 4, 5, 6], 1000]]), 0);
    const output = frame();
    paintConsole(output, snapshot, 1499, patch, show);
    expect([...output.rgb.get('bar')!]).toEqual([0, 0, 0, 1, 2, 3, 4, 5, 6]);
    paintConsole(output, snapshot, 1500, patch, show);
    expect([...output.rgb.get('bar')!]).toEqual(Array(9).fill(0));
  });
  it('applies RGBW, generic moving-head optics, group levels, solo, mute and local blackout', () => {
    const patch = buildPatch(
      autoPatch([
        fixture('d', 'dimmer'),
        fixture('w', 'rgbw'),
        fixture('h', 'head'),
        { ...fixture('mute'), enabled: false },
      ]),
    );
    const slots = [200, 100, 10, 255, 10, 255, 255, 0, 0, 128, 255, 40, 0, 255, 255, 255];
    const snapshot = decodeConsole(packet([[1, slots]]), 0);
    const partial = { master: 0.5, levels: { center: 0.5 } } as Show;
    const output = paintConsole(frame(), snapshot, 0, patch, partial);
    expect([...output.rgb.get('d')!]).toEqual([50, 50, 50]);
    expect([...output.rgb.get('w')!]).toEqual([28, 5, 64]);
    expect([...output.rgb.get('h')!]).toEqual([32, 5, 0]);
    expect(output.aim.get('h')).toMatchObject({ pan: 180, tilt: -90 });
    expect([...output.rgb.get('mute')!]).toEqual([0, 0, 0]);
    paintConsole(output, snapshot, 0, patch, show, false, 'floor');
    expect([...output.rgb.get('w')!]).toEqual([0, 0, 0]);
    paintConsole(output, snapshot, 0, patch, show, true);
    expect([...output.rgb.get('h')!]).toEqual([0, 0, 0]);
  });
  it('decodes noncontiguous coarse/fine channels, master, per-cell dimmers and RGBW from the actual OAD2 encoder', () => {
    const mode: Personality = {
      manufacturer: 'A',
      name: 'Bar',
      mode: '16',
      cells: 2,
      panRange: 540,
      tiltRange: 270,
      channels: [
        { name: 'T', role: 'tilt' },
        { name: 'P', role: 'pan' },
        { name: 'M', role: 'dimmer' },
        { name: 'TF', role: 'tiltFine' },
        { name: 'PF', role: 'panFine' },
        { name: 'Z', role: 'zoom' },
        { name: 'F', role: 'focus' },
        ...[1, 2].flatMap((cell) =>
          (['green', 'red', 'white', 'blue', 'dimmer'] as const).map((role) => ({ name: role, role, cell })),
        ),
      ],
    };
    const f = applyPersonality(fixture('bar'), mode, true);
    const patch = buildPatch([f]);
    const original = Uint8Array.of(255, 127, 40, 80, 255, 10);
    const encoded = encodeDmx(
      patch,
      new Map([['bar', original]]),
      false,
      new Map([['bar', { pan: 95, tilt: -25, zoom: 31, focusDistance: 0.65 }]]),
    );
    const snapshot = decodeConsole(packet([[1, [...encoded.subarray(10, 522)]]]), 0);
    const output = paintConsole(frame(), snapshot, 0, patch, show);
    expect(output.rgb.get('bar')).toEqual(original);
    const aim = output.aim.get('bar')!;
    expect(aim.pan).toBeCloseTo(95, 2);
    expect(aim.tilt).toBeCloseTo(-25, 2);
    expect(aim.zoom).toBeCloseTo(31, 0);
    expect(aim.focusDistance).toBeCloseTo(0.65, 2);
    expect(f.pan).toBe(0);
    expect(f.tilt).toBe(0);
    paintConsole(output, decodeConsole(packet([[1, [255, 255]]]), 0), 0, patch, show);
    expect(output.rgb.get('bar')).toEqual(new Uint8Array(6));
    expect(output.aim.get('bar')!.pan).toBe(0);
  });
  it('starts only by request and drops content on a failed poll', async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(packet1))
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetch);
    const errors = vi.fn();
    const monitor = new ConsoleInput(errors);
    expect(fetch).not.toHaveBeenCalled();
    const loading = monitor.start();
    expect(monitor.active).toBe(true);
    await loading;
    expect(fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:5194/api/console',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: { 'X-Studio-Input': 'console' },
      }),
    );
    expect(monitor.status).toContain('1 live universe');
    const patch = buildPatch([fixture('f')]);
    expect([...monitor.preview(patch, show).rgb.get('f')!]).toEqual([64, 128, 255]);
    await vi.advanceTimersByTimeAsync(40);
    expect(errors).toHaveBeenCalledOnce();
    expect(monitor.active).toBe(false);
    expect([...monitor.preview(patch, show).rgb.get('f')!]).toEqual([0, 0, 0]);
  });
  it('cancels pending requests without re-entering preview and reports initial failures', async () => {
    vi.useFakeTimers();
    let reply!: (response: Response) => void;
    const fetch = vi
      .fn()
      .mockReturnValueOnce(
        new Promise<Response>((r) => {
          reply = r;
        }),
      )
      .mockResolvedValueOnce(new Response('', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    const errors = vi.fn();
    const monitor = new ConsoleInput(errors);
    const pending = monitor.start();
    monitor.stop();
    reply(new Response(packet1));
    await pending;
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetch).toHaveBeenCalledOnce();
    expect(monitor.active).toBe(false);
    await expect(monitor.start()).rejects.toThrow(/receiver/);
    expect(monitor.active).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });
});
