import { describe, it, expect, vi, afterEach } from 'vitest';
import { scoreSong, scoreFile, type SetlistScoreOptions } from '../setlistScore';
import { createShow } from '../presets';
import { validateShow, type Show } from '../model';
import { makeExecutor } from '../executorDesign';
import { linkLayer, makeEntry } from '../library';
import { makeFx } from '../fx';
import { demoMap, styles, type Style } from '../score';
import { SongAnalyzer } from '../songScan.worker';
import { createPiece } from '../scenic';
import { reference } from '../audioIdentity';

const settings: SetlistScoreOptions = { style: 'prism', desk: false, fx: false, variation: 0 };
const music = () => ({ ...demoMap(75, 135), offset: 0.16 });
function template() {
  const s = createShow('arena');
  const cue = s.cues[0];
  const blue = makeEntry(s, 'color', 'Front wash', cue.layers[0]);
  linkLayer(cue.layers[0], blue);
  s.library = [blue];
  s.set = [{ ...createPiece('box', s.venue), fixtureId: s.fixtures[0].id }];
  const x = makeExecutor(4, [cue]);
  s.executors = [x];
  s.take = [{ at: s.duration, executor: x.id, action: 'bump' }];
  s.effects = [makeFx('fog', s.duration - 5, s.duration, s.bpm, 2)];
  s.master = 0.68;
  return validateShow(s);
}
const colors = (s: Show) => s.cues.map((c) => c.layers.map((l) => l.colors));
describe('batch song composition', () => {
  it('replaces timed tracks, keeps the plot and linked bank independent and uses the measured attacks', () => {
    const s = template(),
      map = music();
    s.beatOffset = 0.2;
    s.beatSha256 = 'a'.repeat(64);
    const before = structuredClone({ s, map });
    const a = scoreSong(s, map, 'Song A', settings),
      b = scoreSong(s, map, 'Song B', settings);
    expect(a.name).toBe('Song A');
    expect(a.duration).toBe(map.duration);
    expect(a.bpm).toBe(map.bpm);
    expect(a.beatOffset).toBe(map.offset);
    expect(a.beatSha256).toBeUndefined();
    expect(a.cues.map((c) => c.time)).toEqual(map.moments.map((m) => m.time));
    expect(a.cues[5].notes).toContain(map.moments[5].reason);
    expect(a.cues[5].fade).toBe(0);
    for (const key of ['master', 'levels', 'venue', 'fixtures', 'library', 'set', 'executors'] as const)
      expect(a[key]).toEqual(s[key]);
    expect(a.effects).toBeUndefined();
    expect(a.take).toBeUndefined();
    expect(a.executors![0].steps[0].layers[0].links?.color).toBe(s.library![0].id);
    a.library![0].name = 'Edited';
    a.set![0].name = 'Stage A';
    a.fixtures[0].name = 'Changed';
    a.executors![0].steps[0].layers[0].colors[0] = '#ff4400';
    expect({ s, map }).toEqual(before);
    expect(b.library).toEqual(s.library);
    expect(b.executors).toEqual(s.executors);
  });
  it('varies each song repeatably, using the actual spectral profile as well as the style', () => {
    const s = template(),
      m = music();
    const seed = scoreSong(s, m, 'First', settings);
    expect(colors(seed)).toEqual(colors(scoreSong(s, m, 'First', settings)));
    expect(colors(seed)).not.toEqual(colors(scoreSong(s, m, 'Second', settings)));
    expect(colors(seed)).not.toEqual(colors(scoreSong(s, m, 'First', { ...settings, variation: 1 })));
    const melodic = scoreSong(
      s,
      { ...m, profile: { low: 0.03, air: 0.55, tone: 0.95, pitch: 9, attacks: 0.1 } },
      'First',
      settings,
    );
    expect(melodic.cues[0].notes).toContain('Sustained notes');
    expect(colors(seed)).not.toEqual(colors(melodic));
  });
  it('keeps partially occupied pages intact and links a new take exclusively to the first free page', () => {
    const s = template();
    s.executors!.push(makeExecutor(18, [s.cues[0]]));
    const next = scoreSong(s, music(), 'Rehearsal', { ...settings, desk: true, fx: true });
    expect(next.executors?.map((x) => x.slot)).toEqual([4, 9, 10, 11, 12, 13, 14, 15, 16, 18]);
    expect(next.executors![0]).toEqual(s.executors![0]);
    const fresh = new Set(next.executors!.slice(1, -1).map((x) => x.id));
    expect(next.take!.length).toBeGreaterThan(1);
    expect(next.take!.every((e) => fresh.has(e.executor) && e.at <= next.duration)).toBe(true);
    expect(next.effects?.some((c) => c.start === next.cues[5].time)).toBe(true);
    expect(next.effects?.some((c) => c.id === s.effects![0].id)).toBe(false);
    expect(validateShow(next)).toBe(next);
  });
  it.each(Object.keys(styles) as Style[])(
    'supports %s on a single LED strip with matching visual FX',
    (style) => {
      const s = createShow('strip120');
      const next = scoreSong(s, music(), 'Song', { ...settings, style, desk: true, fx: true });
      expect(
        next.cues.every((c) => c.layers.every((l) => l.target === 'all' || l.target === s.fixtures[0].group)),
      ).toBe(true);
      expect(next.effects!.length).toBeGreaterThan(0);
      if (style === 'ice') expect(next.effects!.some((c) => c.kind === 'snow')).toBe(true);
      if (style === 'chrome') expect(next.effects!.some((c) => c.kind === 'laser')).toBe(true);
      if (style === 'velvet') expect(next.effects!.some((c) => c.kind === 'haze')).toBe(true);
    },
  );
  it('reports full banks, disabled rigs, invalid timing and broken analysis without overwriting anything', () => {
    const s = template(),
      m = music();
    s.executors = Array.from({ length: 8 }, (_, i) => makeExecutor(i * 8 + 1, [s.cues[0]]));
    delete s.take;
    expect(() => scoreSong(s, m, 'X', { ...settings, desk: true })).toThrow(/free.*page/i);
    expect(() => scoreSong(s, { ...m, bpm: NaN }, 'X', settings)).toThrow(/tempo/);
    expect(() => scoreSong(s, { ...m, moments: [] }, 'X', settings)).toThrow(/sections/);
    expect(() => scoreSong(s, { ...m, moments: [m.moments[0], m.moments[0]] }, 'X', settings)).toThrow(
      /section 2/,
    );
    expect(() => scoreSong(s, m, 'X', { ...settings, variation: -1 })).toThrow(/variation/);
    for (const f of s.fixtures) f.enabled = false;
    expect(() => scoreSong(s, m, 'X', settings)).toThrow(/Enable/);
  });
});

const file = () => new File(['mock encoded audio'], 'Live.2026.wav');
function decoder(decode: () => Promise<Partial<AudioBuffer>>) {
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = decode;
    },
  );
}
afterEach(() => vi.unstubAllGlobals());

describe('silent local decoding and scanning', () => {
  it('feeds decoded PCM into the song analyzer, returning the pickup once without shifting cue times', async () => {
    const sampleRate = 24000,
      duration = 32,
      pickup = 0.175;
    const pcm = Float32Array.from({ length: duration * sampleRate }, (_, i) => {
      const t = i / sampleRate - pickup;
      if (t < 0) return 0;
      const phase = t % 0.5;
      return 0.86 * Math.sin(2 * Math.PI * 60 * phase) * Math.exp(-15 * phase);
    });
    decoder(async () => ({
      duration,
      sampleRate,
      length: pcm.length,
      numberOfChannels: 1,
      copyFromChannel(out, _, start = 0) {
        out.set(pcm.subarray(start, start + out.length));
      },
    }));
    const terminate = vi.fn(),
      sink = vi.fn();
    vi.stubGlobal('AudioContext', sink);
    vi.stubGlobal(
      'Worker',
      class {
        analyzer = new SongAnalyzer(sampleRate, pcm.length);
        terminate = terminate;
        onmessage!: (event: { data: object }) => void;
        postMessage({ channels, last }: { channels: Float32Array[]; last: boolean }) {
          this.analyzer.push(channels[0]);
          queueMicrotask(() =>
            this.onmessage({ data: last ? { map: this.analyzer.finish() } : { next: true } }),
          );
        }
      },
    );
    const progress: string[] = [];
    const input = file();
    const read = vi.spyOn(input, 'arrayBuffer');
    const result = await scoreFile(template(), input, settings, new AbortController().signal, (t) =>
      progress.push(t),
    );
    expect(reference(input).sha256).toHaveLength(64);
    expect(result.show.beatSha256).toBe(reference(input).sha256);
    expect(read).toHaveBeenCalledOnce();
    expect(result.show.name).toBe('Live.2026');
    expect(result.show.duration).toBe(duration);
    expect(result.show.bpm).toBeCloseTo(120, 0);
    expect(Math.abs(result.offset - pickup)).toBeLessThan(0.02);
    expect(result.show.cues[0].time).toBe(0);
    expect(progress.at(-1)).toContain('BPM');
    expect(terminate).toHaveBeenCalledOnce();
    expect(sink).not.toHaveBeenCalled();
  });
  it.each(['before', 'read', 'decode', 'worker'])('aborts during %s with no late results', async (when) => {
    const abort = new AbortController();
    const f = file();
    const pending = () => new Promise<never>(() => {});
    const read = vi.spyOn(f, 'arrayBuffer');
    if (when === 'before') abort.abort();
    if (when === 'read')
      read.mockImplementation(() => {
        queueMicrotask(() => abort.abort());
        return pending();
      });
    decoder(async () => {
      if (when === 'decode') {
        queueMicrotask(() => abort.abort());
        return pending();
      }
      return {
        sampleRate: 24000,
        duration: 1,
        length: 24000,
        numberOfChannels: 1,
        copyFromChannel: () => {},
      };
    });
    const stop = vi.fn();
    vi.stubGlobal(
      'Worker',
      class {
        terminate = stop;
        postMessage() {
          queueMicrotask(() => abort.abort());
        }
      },
    );
    await expect(scoreFile(template(), f, settings, abort.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    if (when === 'before') expect(read).not.toHaveBeenCalled();
    if (when === 'worker') expect(stop).toHaveBeenCalledOnce();
  });
  it('returns actionable file, decode and scan failures without an invented beat grid', async () => {
    const run = (f = file()) => scoreFile(template(), f, settings, new AbortController().signal);
    await expect(run(new File([], 'empty.mp3'))).rejects.toThrow(/empty/);
    decoder(async () => {
      throw Error('codec');
    });
    await expect(run()).rejects.toThrow(/WAV or MP3/);
    decoder(async () => ({ duration: 7201 }));
    await expect(run()).rejects.toThrow(/two hours/);
    decoder(async () => ({ duration: 1, sampleRate: 24000, length: 24000, numberOfChannels: 1 }));
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw Error('No worker');
        }
      },
    );
    await expect(run()).rejects.toThrow(/analysis failed/);
  });
});
