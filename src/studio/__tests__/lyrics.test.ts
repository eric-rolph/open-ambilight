import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine, type Playback } from '../engine';
import { fitToTrack, validateShow } from '../model';
import { createShow, makeLayer } from '../presets';
import { lyricAt, validateLyrics, type LyricAccent, type LyricLine } from '../lyrics';

const hit: LyricAccent = { color: '#00ff00', duration: 1, target: 'all', level: 1, shape: 'hit' };
function setup() {
  const s = createShow('strip120');
  s.master = 0.8;
  s.levels.center = 0.5;
  const cue = s.cues[0];
  cue.layers = [
    makeLayer({ effect: 'solid', level: 1, signal: 'off', colors: ['#ff0000', '#ff0000', '#ff0000'] }),
  ];
  const engine = new ShowEngine();
  engine.prepare(s.fixtures);
  s.lyrics = [{ text: 'Green', time: 4, accent: { ...hit } }];
  const render = (time: number, props: Partial<Playback> = {}) =>
    engine
      .render({ show: s, cue, mix: 1, time, audio: EMPTY_AUDIO_ANALYSIS, blackout: false, ...props })
      .rgb.get(s.fixtures[0].id)!
      .slice();
  return { s, render };
}
describe('Timed lyric accents', () => {
  it('follows show time, leaves darkness intact and never bypasses the desk', () => {
    const { s, render } = setup();
    const read = (t: number, args?: Partial<Playback>) => [...render(t, args).slice(0, 3)];
    expect(read(4)).toEqual([0, 102, 0]);
    expect(read(4.5)).toEqual([77, 26, 0]);
    expect(read(5)).toEqual([102, 0, 0]);
    expect(read(3, { fxTime: 4 })).toEqual([0, 102, 0]);
    expect(read(4, { fxTime: -1 })).toEqual([102, 0, 0]);
    expect(read(4, { blackout: true })).toEqual([0, 0, 0]);
    expect(read(4, { solo: 'truss' })).toEqual([0, 0, 0]);
    s.lyrics![0].accent!.target = 'truss';
    expect(read(4)).toEqual([102, 0, 0]);
    s.lyrics![0].accent!.target = 'all';
    s.cues[0].layers[0].level = 0;
    expect(read(4)).toEqual([0, 0, 0]);
  });
  it('sweeps one strip from the first LED to the last', () => {
    const { s, render } = setup();
    s.lyrics![0].accent!.shape = 'sweep';
    const first = render(4 + 1 / 6),
      last = render(4 + 5 / 6);
    expect(first[1]).toBe(102);
    expect(first.at(-2)).toBe(0);
    expect(last[1]).toBe(0);
    expect(last.at(-2)).toBe(102);
  });
  it('selects the active line by time regardless of script order and handles simultaneous groups', () => {
    const { s, render } = setup();
    s.lyrics!.unshift(
      { text: 'Next', time: 4.25, accent: { ...hit, shape: 'bloom', color: '#0000ff' } },
      { text: 'Still untimed', accent: hit },
    );
    expect(lyricAt(s.lyrics!, 3)).toBe(-1);
    expect(lyricAt(s.lyrics!, 4)).toBe(2);
    expect(lyricAt(s.lyrics!, 4.75)).toBe(0);
    expect([...render(4.75).slice(0, 3)]).toEqual([0, 0, 102]);
    expect([...render(4).slice(0, 3)]).toEqual([0, 102, 0]);
  });
  it('preserves lyrics when stretching the same show and validates portable data', () => {
    const { s } = setup();
    s.lyrics!.push({ text: 'Not yet timed' });
    fitToTrack(s, 240);
    expect(s.lyrics![0]).toMatchObject({ time: 8, accent: { duration: 2 } });
    expect(s.lyrics![1].time).toBeUndefined();
    expect(() => validateShow(s)).not.toThrow();
    const a = { text: 'Test', time: 1, accent: hit };
    for (const lines of [
      [a, a],
      [null],
      [{ text: ' ' }],
      [{ ...a, time: 2 }],
      [{ ...a, time: NaN }],
      [{ ...a, anything: 1 }],
      ...[
        { color: 'green' },
        { target: 'missing' },
        { duration: 0 },
        { level: 2 },
        { shape: 'bad' },
        { extra: 'oops' },
      ].map((v) => [{ ...a, accent: { ...hit, ...v } }]),
    ]) {
      expect(() => validateLyrics(lines as LyricLine[], 2)).toThrow();
    }
  });
});
