import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StripOutput, stripOptions } from '../strip';
import { computePowerLimitScale, estimateFrameCurrentMa } from '../../driver/protocol';
import type { Frame } from '../engine';
import type { Fixture } from '../model';
import type { RGB } from '../../types';

const fixtures = [{ id: 'strip', ledCount: 2 }] as Fixture[];
const frame: Frame = {
  rgb: new Map([['strip', new Uint8Array([255, 0, 0, 0, 255, 0])]]),
  aim: new Map(),
};
const empty = new Uint8Array(6);
const local = (settings: object) => vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(settings) });
const ok = (data = {}) => new Response(JSON.stringify(data));
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

beforeEach(() => {
  // No test can contact a real bridge, controller or USB device.
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network access')));
  vi.stubGlobal('navigator', {});
  local({});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Studio strip calibration', () => {
  it('imports a bounded subset of legacy options without profile secrets', () => {
    local({
      ledCount: 72,
      hardwareBackend: 'bridge',
      bridgeUrl: 'http://localhost:8080/',
      maxCurrentMa: 900,
      msiHeader: 'jargb2',
      asusChannel: 1,
      colorOrder: 'GRBW',
      baudRate: 921600,
      serialProtocol: 'tpm2',
      aiDirector: { apiKey: 'private-token' },
      wledHost: 'http://user:pw@host.invalid',
    });
    const o = stripOptions();
    expect(o).toMatchObject({
      backend: 'bridge',
      count: 72,
      bridgeUrl: 'http://localhost:8080',
      colorOrder: 'GRBW',
      maxCurrentMa: 900,
      msiHeader: 'jargb2',
      asusChannel: 1,
      serialProtocol: 'tpm2',
      baudRate: 921600,
    });
    expect(JSON.stringify(o)).not.toMatch(/private-token|user:pw/);
    local({ ledCount: -10, hardwareBackend: 'constructor', maxCurrentMa: 0, colorOrder: 'bogus' });
    expect(stripOptions()).toMatchObject({
      backend: 'webhid-msi',
      count: 96,
      maxCurrentMa: 3000,
      colorOrder: 'RGB',
    });
  });

  it('rejects invalid counts, current limits and credentialed endpoints before a device request', async () => {
    const output = new StripOutput(vi.fn());
    await expect(output.connect({ ...stripOptions(), count: 241 })).rejects.toThrow('240');
    await expect(output.connect({ ...stripOptions(), backend: 'wled', count: 257 })).rejects.toThrow('256');
    await expect(output.connect({ ...stripOptions(), maxCurrentMa: NaN })).rejects.toThrow('current limit');
    await expect(output.connect({ ...stripOptions(), maxCurrentMa: 0 })).rejects.toThrow('current limit');
    await expect(
      output.connect({ ...stripOptions(), backend: 'bridge', bridgeUrl: 'http://user:pw@foo' }),
    ).rejects.toThrow('credentials');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reserves modeled idle current on long strips without forcing a brightness floor', () => {
    const white = new Array<RGB>(400).fill([1, 1, 1]);
    const scale = computePowerLimitScale(white, 1, 500);
    expect(scale).toBeLessThan(0.05);
    expect(estimateFrameCurrentMa(white, scale)).toBe(500);
    expect(computePowerLimitScale(white, 1, 300)).toBe(0);
  });
});

describe('Studio driver adapters', () => {
  it('serializes bridge writes and prioritizes a blackout even inside ordinary frame throttling', async () => {
    local({
      dimmingCurve: 'linear',
      whiteBalance: [0.6, 1, 1],
      reverseStrip: true,
      chainSegments: [
        { ledCount: 1, colorOrder: 'GRB' },
        { ledCount: 1, colorOrder: 'inherit' },
      ],
    });
    const output = new StripOutput(vi.fn());
    let unlock!: () => void;
    const packets: Uint8Array[] = [];
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (String(url).endsWith('/api/status')) return ok({ wled_udp_connected: true, wled_ip: 'fake.local' });
      packets.push(options!.body as Uint8Array);
      if (packets.length === 1)
        await new Promise<void>((done) => {
          unlock = done;
        });
      return ok();
    });
    await output.connect({ ...stripOptions(), backend: 'bridge', count: 2 });
    expect(output.connected).toBe(true);
    output.send(frame, fixtures, false);
    output.send(frame, fixtures, true);
    output.send(frame, fixtures, false);
    expect(packets).toEqual([new Uint8Array([255, 0, 0, 153, 0, 0])]);
    unlock();
    await flush();
    expect(packets).toEqual([packets[0], empty]);
    await output.disconnect();
    expect(output.connected).toBe(false);
    expect(packets.at(-1)).toEqual(empty);
  });

  it('drains the in-flight frame before final full-width RGBW blackout and rejects later frames', async () => {
    const output = new StripOutput(vi.fn());
    let unlock!: () => void;
    const packets: Uint8Array[] = [];
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (String(url).endsWith('/api/status')) return ok({ ddp_connected: true });
      expect(new Headers(options!.headers).get('X-Bytes-Per-Pixel')).toBe('4');
      packets.push(options!.body as Uint8Array);
      if (packets.length === 1)
        await new Promise<void>((done) => {
          unlock = done;
        });
      return ok();
    });
    await output.connect({ ...stripOptions(), backend: 'bridge', count: 150, colorOrder: 'RGBW' });
    output.send(frame, fixtures, false);
    const done = output.disconnect();
    output.send(frame, fixtures, false);
    expect(packets).toHaveLength(1);
    unlock();
    await done;
    expect(packets.length).toBeGreaterThanOrEqual(2);
    for (const packet of packets.slice(1)) expect(packet).toEqual(new Uint8Array(600));
  });

  it('arms WLED without enabling a stale preset, then handles a black first frame and restore', async () => {
    const output = new StripOutput(vi.fn());
    const states: object[] = [];
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (String(url).endsWith('/json/info')) return ok({ name: 'Mock', leds: { count: 2 } });
      states.push(JSON.parse(String(options!.body)));
      return ok();
    });
    await output.connect({ ...stripOptions(), backend: 'wled', count: 2 });
    expect(states).toEqual([]);
    output.send(frame, fixtures, true);
    await flush();
    expect(states[0]).toMatchObject({ on: false, seg: [{ id: 0, i: ['000000', '000000'] }] });
    output.send(frame, fixtures, false);
    await flush();
    expect(states[1]).toMatchObject({ on: true, seg: [{ id: 0, fx: 0, col: [[0, 0, 0, 0]] }] });
    expect(states[2]).toEqual({ seg: [{ id: 0, i: ['ff0000', '00ff00'] }] });
    await output.disconnect();
    expect(states.at(-1)).toMatchObject({ on: false });
  });

  it('uses matching TPM2 and RGBW for the serial teardown packet', async () => {
    vi.useFakeTimers();
    const packets: Uint8Array[] = [];
    const writer = {
      write: vi.fn(async (buffer: Uint8Array) => {
        packets.push(buffer.slice());
      }),
      close: vi.fn(async () => {}),
    };
    const port = {
      open: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      writable: { getWriter: () => writer },
    };
    vi.stubGlobal('navigator', { serial: { requestPort: async () => port } });
    const output = new StripOutput(vi.fn());
    const opening = output.connect({
      ...stripOptions(),
      backend: 'serial',
      count: 2,
      colorOrder: 'GRBW',
      serialProtocol: 'tpm2',
    });
    await vi.advanceTimersByTimeAsync(1800);
    await opening;
    output.send(frame, fixtures, false);
    await output.disconnect();
    expect(port.open).toHaveBeenCalledWith({ baudRate: 115200 });
    expect(packets[0][5]).toBe(255);
    expect(packets.at(-1)).toEqual(new Uint8Array([0xc9, 0xda, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0x36]));
    expect(writer.close).toHaveBeenCalledOnce();
  });

  it.each(['webhid-msi', 'webhid-asus'] as const)(
    'uses a fresh explicit %s picker and closes after dark frames',
    async (backend) => {
      const reports: Uint8Array[] = [];
      const report = async (_: number, bytes: Uint8Array) => {
        reports.push(bytes.slice());
      };
      const device = {
        opened: true,
        sendFeatureReport: report,
        sendReport: report,
        receiveFeatureReport: vi.fn(),
        close: vi.fn(async () => {}),
      };
      const requestDevice = vi.fn(async () => [device]);
      vi.stubGlobal('navigator', { hid: { requestDevice } });
      const output = new StripOutput(vi.fn());
      expect(requestDevice).not.toHaveBeenCalled();
      await output.connect({ ...stripOptions(), backend, count: 2 });
      output.send(frame, fixtures, false);
      output.send(frame, fixtures, false);
      output.send(frame, fixtures, true);
      await flush();
      await output.disconnect();
      expect(requestDevice).toHaveBeenCalledOnce();
      const start = backend === 'webhid-msi' ? 6 : 4;
      expect(reports.at(-1)?.slice(start, start + 6)).toEqual(empty);
      expect(device.close).toHaveBeenCalledOnce();
    },
  );

  it('signals output failure and closes the session when the first write fails', async () => {
    const onError = vi.fn();
    const output = new StripOutput(onError);
    vi.mocked(fetch)
      .mockResolvedValueOnce(ok({ ddp_connected: true }))
      .mockRejectedValueOnce(new Error('Cable lost'))
      .mockResolvedValue(ok());
    await output.connect({ ...stripOptions(), backend: 'bridge', count: 2 });
    output.send(frame, fixtures, false);
    await flush();
    expect(output.connected).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('Cable lost'));
    await output.disconnect();
  });
});
