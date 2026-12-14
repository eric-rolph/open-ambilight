import { describe, it, expect } from 'vitest';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import { createShow } from '../presets';
import { packPlayer, unpackPlayer } from '../playerPackage';
import { parseArtClock, type ArtClockConfig } from '../artTimeCode';
import { clockSnapshot, makeClockKit } from '../clockKit';

const input: ArtClockConfig = {
  version: 1,
  protocol: 'artnet',
  stream: 4,
  rate: '29.97df',
  start: '23:59:59;28',
  bind: '192.0.2.2',
  source: '192.0.2.4',
};
describe('clock kit', () => {
  it('exports the chosen clock across midnight without moving original cues or embedding venue addresses', async () => {
    const show = createShow('strip120');
    show.timecode = { rate: '25', origin: 0, markers: [{ name: 'Test hit', color: '#b169df', at: 1 }] };
    const before = JSON.stringify(show);
    const snapshot = clockSnapshot(show, input);
    const { bytes } = await packPlayer({ show: snapshot, audio: 'clock', mode: 'timeline', sensitivity: 1 });
    const kit = unzipSync(makeClockKit(snapshot, bytes, input));
    expect(Object.keys(kit).sort()).toEqual(['Show.oap', 'Start here.txt', 'cue-times.csv', 'timecode.json']);
    expect(parseArtClock(strFromU8(kit['timecode.json']))).toEqual(input);
    const { plan } = await unpackPlayer(kit['Show.oap']);
    expect(plan.show.timecode?.rate).toBe('29.97df');
    expect(plan.show.timecode?.markers).toEqual(show.timecode.markers);
    expect(plan.show.cues.map((c) => c.time)).toEqual(show.cues.map((c) => c.time));
    expect(JSON.stringify(plan)).not.toContain(input.source);
    const csv = strFromU8(kit['cue-times.csv']);
    expect(csv).toContain('"Test hit","00:00:00;28"');
    expect(csv).toContain('"23:59:59;28"');
    expect(JSON.stringify(show)).toBe(before);
  });
  it('only includes a local practice launcher for loopback and does not copy arbitrary files', () => {
    const show = createShow('strip120');
    const files = [
      'player.mjs',
      'playerRuntime.mjs',
      'playerHost.mjs',
      'playerWorker.mjs',
      'playerBridge.mjs',
      'playerTimecode.mjs',
      'player-console.html',
      'player-open.html',
      'LICENSE',
      'LICENSE-xmldom.txt',
      'clockPractice.mjs',
      'clock-practice.html',
      'unrelated.cmd',
      'timecode.json',
    ];
    const portable = zipSync(Object.fromEntries(files.map((name) => [name, Uint8Array.of(0)])));
    const make = (cfg: ArtClockConfig) => unzipSync(makeClockKit(show, Uint8Array.of(1), cfg, portable));
    const result = make(input);
    expect(result['unrelated.cmd']).toBeUndefined();
    expect(result['2 - Start practice clock.cmd']).toBeUndefined();
    expect(strFromU8(result['1 - Start desk.cmd'])).not.toContain('--bridge');
    expect(
      make({ ...input, source: '127.0.0.1', bind: '127.0.0.1' })['2 - Start practice clock.cmd'],
    ).toBeDefined();
    expect(() => makeClockKit(show, Uint8Array.of(1), input, zipSync({}))).toThrow(/incomplete/);
  });
});
