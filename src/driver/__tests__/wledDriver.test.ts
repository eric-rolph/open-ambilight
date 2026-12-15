import { afterEach, describe, expect, it, vi } from 'vitest';
import { WledDriver } from '../wledDriver';
import type { RGB } from '../../types';

const pixels: RGB[] = [[1, 0, 0], [1, 1, 1]];
const frame = (driver: WledDriver, brightness = 1) =>
  driver.sendFrame(pixels, brightness, 'RGB', false, {}, true);

afterEach(() => vi.unstubAllGlobals());

async function connect() {
  const requests: Array<{ on?: boolean, seg?: { i?: string[], col?: number[][] }[] }> = [];
  const displayed: string[][] = [];
  let powered = false;
  const network = vi.fn(async (url: string, init: RequestInit) => {
    if (url === 'http://test.invalid/json/info') {
      return Response.json({ leds: { count: 2, rgbw: true } });
    }
    expect(url).toBe('http://test.invalid/json/state');
    expect(init.method).toBe('POST');
    const state = JSON.parse(String(init.body));
    requests.push(state);
    const wasPowered = powered;
    powered = state.on ?? powered;
    // Model WLED ignoring individual pixels during an off -> on transition.
    if (powered && wasPowered && state.seg?.[0].i) displayed.push(state.seg[0].i);
    return Response.json({ success: true });
  });
  vi.stubGlobal('fetch', network);
  const driver = new WledDriver();
  await driver.connect('test.invalid', 2);
  return { driver, requests, displayed, network };
}

describe('WLED power and individual LED ordering', () => {
  it('shows the first RGBW cue and each restore without re-arming ordinary frames', async () => {
    const { driver, requests, displayed } = await connect();
    expect(requests).toHaveLength(0);
    await frame(driver);
    expect(requests[0]).toEqual({
      on: true, bri: 255, tt: 0,
      seg: [{ id: 0, on: true, frz: false, fx: 0, col: [[0, 0, 0, 0]] }],
    });
    expect(displayed).toEqual([['ff000000', '000000ff']]);
    await frame(driver);
    await frame(driver, 0);
    await frame(driver);
    expect(requests.map(s => s.on)).toEqual([true, undefined, undefined, false, true, undefined]);
    expect(displayed).toHaveLength(3);
    expect(displayed[2]).toEqual(displayed[0]);
  });

  it('does not submit pixels if the wake request fails and retries from black', async () => {
    const { driver, requests, displayed, network } = await connect();
    network.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(frame(driver)).rejects.toThrow('HTTP 503');
    expect(requests).toHaveLength(0);
    await frame(driver);
    expect(displayed).toHaveLength(1);
  });

  it('never submits late pixels after disconnecting during wake', async () => {
    const { driver, requests, network } = await connect();
    let finish!: (response: Response) => void;
    network.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    const sending = frame(driver);
    await driver.disconnect();
    finish(Response.json({ success: true }));
    await sending;
    expect(requests).toEqual([{ on: false, tt: 0 }]);
  });
});
