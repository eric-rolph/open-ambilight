import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { nextRecall } from '../cueStack';
import { ShowEngine, type Playback } from '../engine';
import { isolatedBackground } from '../executorRuntime';
import type { ExecutorFrame } from '../executors';
import { planMarks } from '../marks';
import type { Cue } from '../model';
import { encodeDmx } from '../patch';
import { PlayerCore } from '../playerCore';
import { createShow, fixture, makeLayer } from '../presets';
import { editTracking } from '../tracking';

const move = <T extends string | number | null>(value: T) =>
  ({ value, kind: 'move', owner: 'operator' }) as const;
const lamp = () => fixture('spot', 'center', 0.5, 0.5, 0.5, { id: 'key' });
const solid = (color: string) =>
  makeLayer({ effect: 'solid', signal: 'off', level: 1, target: 'all', colors: [color, color, color] });
function desk(fixtures = [lamp()]) {
  const show = createShow('blank');
  show.master = show.levels.center = 1;
  show.fixtures = fixtures;
  show.duration = 12;
  show.cues = ['#ff0000', '#00ff00', '#0000ff'].map((color, index): Cue => ({
    name: color,
    id: 'q' + index,
    layers: [solid(color)],
    time: index * 4,
    notes: '',
    focus: {},
    fade: index ? 2 : 0,
  }));
  const engine = new ShowEngine();
  engine.prepare(fixtures);
  const render = (index: number, options: Partial<Playback> = {}) =>
    engine.render({
      show,
      cue: show.cues[index],
      time: 0,
      audio,
      mix: 1,
      blackout: false,
      ...options,
    });
  const read = (index: number, options?: Partial<Playback>) =>
    Array.from(render(index, options).rgb.get('key')!);
  return { show, render, read };
}

describe('Main stack fixture tracking', () => {
  it('resolves direct recalls independently of playback history and restores a cue-only change', () => {
    const { show, read } = desk();
    show.cues[0].tracking = { key: { level: move(0.4) } };
    show.cues = editTracking(show.cues, {
      index: 1,
      id: 'key',
      attr: 'level',
      operation: 'only',
      value: 0.7,
      owner: 'operator',
    });
    expect(read(2)).toEqual([0, 0, 102]);
    expect(read(1)).toEqual([0, 179, 0]);
    expect(read(0)).toEqual([102, 0, 0]);
    show.cues[0].tracking = { key: { level: move(0.2) } };
    expect(read(0)).toEqual([51, 0, 0]);
    expect(read(2)).toEqual([0, 0, 102]);
  });

  it('keeps the final graded peak on a color change without modifying shared samples', () => {
    const twin = { ...lamp(), id: 'twin' };
    const { show, render } = desk([lamp(), twin]);
    const q = show.cues[0];
    q.balance = { center: { gain: 1.6, saturation: 1, hue: 120 } };
    show.master = 0.5;
    q.tracking = { key: { color: move('#400080') } };
    const original = structuredClone(q);
    for (let pass = 0; pass < 2; pass++) {
      const frame = render(0);
      expect(Array.from(frame.rgb.get('key')!)).toEqual([102, 0, 204]);
      expect(Array.from(frame.rgb.get('twin')!)).toEqual([0, 204, 0]);
    }
    expect(q).toEqual(original);
  });

  it('can light a masked-out head by dimmer, release attributes independently and respect desk gates', () => {
    const { show, read } = desk();
    for (const q of show.cues) q.layers[0].mask = [];
    show.cues[0].tracking = { key: { level: move(0.8) } };
    show.cues[1].tracking = { key: { color: move('#302000') } };
    show.cues[2].tracking = { key: { level: move(null) } };
    show.master = show.levels.center = 0.5;
    expect(read(0)).toEqual([51, 51, 51]);
    expect(read(1)).toEqual([51, 34, 0]);
    expect(read(2)).toEqual([0, 0, 0]);
    expect(read(1, { solo: 'wings' })).toEqual([0, 0, 0]);
    expect(read(1, { blackout: true })).toEqual([0, 0, 0]);
    show.fixtures[0].enabled = false;
    expect(read(1)).toEqual([0, 0, 0]);
  });

  it('plans move-in-black against the actual tracked dimmer, including a return to layers', () => {
    const { show, read } = desk();
    show.cues[1].tracking = { key: { level: move(0) } };
    show.cues[2].tracking = { key: { level: move(null) } };
    show.cues[2].marks = {
      key: { mode: 'early', delay: 0, duration: 1, settle: 0, lanes: ['pan', 'tilt'] },
    };
    expect(planMarks(show)[0]).toMatchObject({ status: 'ready', dark: 1, blackAt: 6 });
    expect(read(1, { time: 7 })).toEqual([0, 0, 0]);
    expect(read(2, { time: 8 })).toEqual([0, 0, 255]);
    show.cues[1].layers[0].mask = [];
    show.cues[1].tracking = { key: { level: move(0.1) } };
    expect(planMarks(show)[0]).toMatchObject({ status: 'blocked', reason: 'Still lit in the previous cue' });
  });

  it('preserves the animated pixel envelope on large indexed and stacked strip images', () => {
    const { show, render } = desk([{ ...fixture('strip', 'center'), id: 'key', ledCount: 20000 }]);
    const q = show.cues[0];
    Object.assign(q.layers[0], { effect: 'pulse', speed: 1, spread: 1 });
    for (const stacked of [false, true]) {
      if (stacked) q.layers.unshift({ ...solid('#00ff00'), level: 0.2, blend: 'add' });
      delete q.tracking;
      const src = render(0).rgb.get('key')!.slice();
      q.tracking = { key: { color: move('#000080') } };
      const output = render(0).rgb.get('key')!;
      expect(output.some(Boolean)).toBe(true);
      if (!stacked) expect(output.some((v, i) => i % 3 === 2 && !v)).toBe(true);
      expect(
        output.every((v, i) => (i % 3 === 2 ? v === Math.max(src[i - 2], src[i - 1], src[i]) : v === 0)),
      ).toBe(true);
    }
  });

  it('resolves individual dimmer and color clocks before executor mix without tracking executor copies', () => {
    const { show, read } = desk();
    const [a, b] = show.cues;
    a.tracking = { key: { level: move(0.4) } };
    b.tracking = { key: { level: move(0.8) } };
    b.transition = {
      individual: {
        key: {
          up: { start: 0, end: 0.5, ease: 'linear' },
          color: { start: 0.5, end: 1, ease: 'linear' },
        },
      },
    };
    expect(read(1, { previous: a, mix: 0.25 })).toEqual([153, 0, 0]);
    expect(read(1, { previous: a, mix: 0.5 })).toEqual([204, 0, 0]);
    const step: ExecutorFrame = {
      cue: { ...b, layers: [solid('#0000ff')], tracking: undefined },
      level: 0.5,
      mix: 1,
      time: 0,
      cueAge: 0,
      blend: 'htp',
      motion: false,
    };
    expect(read(1, { previous: a, mix: 0.5, executors: [step] })).toEqual([204, 0, 128]);
    expect(read(1, { cue: isolatedBackground(b), executors: [step] })).toEqual([0, 0, 128]);
  });

  it('captures an interrupted GO exactly once and retains real matrix pixels until their fade ends', () => {
    const { show, read, render } = desk([{ ...fixture('matrix', 'center'), id: 'key', ledCount: 4 }]);
    const [a, b] = show.cues;
    a.tracking = { key: { level: move(0.4), color: move('#008080') } };
    b.tracking = { key: { level: move(null), color: move(null) } };
    expect(render(0).matrixImage).toBe(true);
    const recall = nextRecall(undefined, 0);
    const halfway = read(1, { previous: a, mix: 0.5, recall });
    expect(halfway.slice(0, 3)).toEqual([0, 179, 51]);
    const interrupted = { previous: b, mix: 0, recall: nextRecall(recall, 1) };
    const frame = render(2, interrupted);
    expect(frame.matrixImage).toBe(true);
    expect(Array.from(frame.rgb.get('key')!)).toEqual(halfway);
    expect(render(2).matrixImage).toBe(false);
  });

  it('emits identical tracked RGB through the standalone timeline player and its DMX encoder', () => {
    const { show, read } = desk();
    show.cues[0].tracking = { key: { level: move(0.4), color: move('#800040') } };
    const player = new PlayerCore(show, 'timeline', () => audio);
    player.command('go', 0);
    const frame = player.tick(7000);
    const rgb = read(1);
    expect(rgb).toEqual([102, 0, 51]);
    expect(Array.from(frame.rgb.get('key')!)).toEqual(rgb);
    expect(Array.from(encodeDmx(player.patch, frame.rgb, false, frame.aim).slice(10, 13))).toEqual(rgb);
    player.command('blackout', 7100);
    expect(Array.from(player.tick(7200).rgb.get('key')!)).toEqual([0, 0, 0]);
  });
});
