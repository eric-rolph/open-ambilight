import { describe, it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { CueStack, nextRecall } from '../cueStack';
import { ShowEngine, type Playback } from '../engine';
import { createShow, fixture, makeLayer } from '../presets';
import type { Cue } from '../model';

const hold = { start: 0, end: 1, ease: 'hold' as const };
function desk() {
  const show = createShow('blank');
  const strip = fixture('strip', 'center', 0.2, 0.5, 0.5, { ledCount: 120 });
  const head = fixture('moving_head', 'truss', 0.7, 0.1, 0.7, { pan: 5, tilt: 15 });
  show.fixtures = [strip, head];
  show.bpm = 120;
  show.master = show.levels.truss = show.levels.center = 1;
  const cues: Cue[] = ['#ff0000', '#00ff00', '#0000ff', '#ffffff'].map((color, i) => ({
    id: String(i),
    name: color,
    notes: '',
    time: i * 10,
    fade: 4,
    layers: [
      makeLayer({
        effect: 'solid',
        signal: 'off',
        level: 1,
        movement: 'hold',
        speed: 0,
        colors: [color, color, color],
        zoom: 5 * (1 + i),
        gobo: i ? 'bars' : 'dots',
      }),
    ],
    focus: { [head.id]: { pan: i * 40, tilt: i * 10 } },
  }));
  show.cues = cues;
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const stack = new CueStack(cues);
  function render(options: Partial<Playback> = {}) {
    const frame = engine.render({
      show,
      cue: cues[stack.current],
      previous: cues[stack.previous],
      time: stack.time,
      cueAge: stack.age,
      previousAge: stack.previousAge,
      mix: stack.mix,
      audio: EMPTY_AUDIO_ANALYSIS,
      blackout: false,
      recall: stack.recall,
      ...options,
    });
    return {
      rgb: [...frame.rgb.get(strip.id)!.slice(0, 3)],
      pixels: frame.rgb.get(strip.id)!.slice(),
      head: [...frame.rgb.get(head.id)!],
      preview: frame.aim.get(head.id),
      output: engine.outputAim.get(head.id),
    };
  }
  return { stack, cues, show, engine, head, strip, render };
}

describe('live GO continuity', () => {
  it('restarts from the visible red look when green is still held, without flashing green', () => {
    const { stack, cues, render } = desk();
    cues[1].transition = { color: hold, position: hold, beam: hold };
    const red = render();
    stack.go(0, 1);
    stack.tick(1000, 120);
    expect(render()).toEqual(red);
    stack.go(1000, 2);
    expect(render()).toEqual(red);
    stack.tick(3000, 120);
    const halfway = render();
    expect(halfway.rgb).toEqual([128, 0, 128]);
    expect(halfway.output).toMatchObject({ pan: 40, tilt: 10, zoom: 10 });
    stack.tick(5000, 120);
    expect(render().rgb).toEqual([0, 0, 255]);
  });
  it('continues through a stack of back, repeat, pause and auto GO commands without quantizing prior levels', () => {
    const { stack, cues, render } = desk();
    stack.go(0, 1);
    stack.tick(1000, 120);
    const p = render();
    expect(p.rgb).toEqual([191, 64, 0]);
    stack.pause();
    stack.go(30000, 2);
    expect(render()).toEqual(p);
    stack.tick(32000, 120);
    const q = render();
    expect(q.rgb).toEqual([96, 32, 128]);
    stack.back(32000);
    expect(render()).toEqual(q);
    stack.tick(33000, 120);
    const again = render();
    expect(again.rgb).toEqual([72, 88, 96]);
    stack.go(33000, 1);
    expect(render()).toEqual(again);
    expect(stack.finish()).toBe(true);
    stack.go(33000, 3);
    expect(render().rgb).toEqual([0, 255, 0]);
    expect(cues[1].fade).toBe(4);
  });
  it('carries a split fade into an automatic recall under changing group faders', () => {
    const { cues, show, render, head } = desk();
    cues[1].transition = { groups: { truss: { start: 0.8, end: 1 } } };
    cues[2].trigger = { kind: 'time', value: 1 };
    const stack = new CueStack(cues);
    const run = () =>
      render({
        cue: cues[stack.current],
        previous: cues[stack.previous],
        mix: stack.mix,
        recall: stack.recall,
      });
    stack.go(0, 1);
    stack.tick(900, 120);
    const a = run();
    expect(a.head).toEqual([255, 0, 0]);
    expect(a.rgb).toEqual([198, 57, 0]);
    expect(stack.tick(1000, 120)).toBe(true);
    expect(run()).toEqual(a);
    show.levels[head.group] = 0.5;
    expect(run().head).toEqual([128, 0, 0]);
  });
  it('does not carry executor intensity, motor overrides, media writes, blackout, or master into the main fade', () => {
    const { show, stack, cues, engine, strip, render } = desk();
    show.master = 0.25;
    cues[0].balance = { all: { gain: 2, hue: 0, saturation: 1 } };
    stack.go(0, 1);
    stack.tick(1000, 120);
    const overlay = render({
      executors: [{ cue: cues[3], mix: 1, cueAge: 0, time: 0, motion: true, level: 1, blend: 'replace' }],
    });
    expect(overlay.rgb).toEqual([64, 64, 64]);
    expect(overlay.output?.pan).toBe(120);
    engine.frame.rgb.get(strip.id)!.fill(0);
    stack.go(1000, 2);
    show.master = 0.5;
    const raw = render();
    expect(raw.output?.pan).toBe(10);
    expect(raw.rgb).toEqual([191, 32, 0]);
    expect(render({ blackout: true }).rgb).toEqual([0, 0, 0]);
    stack.go(1000, 3);
    expect(render()).toEqual(raw);
  });
  it('keeps a manual GO snapshot separate from ordinary timeline seeks and from the physical house focus', () => {
    const { cues, render, head } = desk();
    cues[1].focus = {};
    cues[1].layers[0].movement = 'canopy';
    const first = nextRecall();
    const before = render({ cue: cues[1], previous: cues[0], recall: first, mix: 0.75 });
    expect(before.preview!.tilt).toBeGreaterThan(40);
    expect(before.output!.tilt).toBeCloseTo(head.tilt * 0.75);
    const second = nextRecall(first);
    const step = { cue: cues[2], previous: cues[1], recall: second, mix: 0 };
    expect(render(step)).toEqual(before);
    expect(render({ ...step, recall: undefined }).rgb).toEqual([0, 255, 0]);
    expect(render({ ...step, recall: nextRecall() }).rgb).toEqual([0, 255, 0]);
  });
  it('keeps both original looks animated until an interruption and retains incoming choreography after it', () => {
    const { stack, cues, render } = desk();
    for (const c of cues)
      c.layers[0].choreography = {
        beats: 8,
        loop: true,
        keys: [
          { at: 0, level: 0, ease: 'linear' },
          { at: 8, level: 1, ease: 'linear' },
        ],
      };
    stack.go(0, 1);
    stack.tick(1000, 120);
    const a = render();
    expect(a.rgb).toEqual([48, 16, 0]);
    stack.tick(2000, 120);
    const b = render();
    expect(b.rgb).toEqual([64, 64, 0]);
    stack.go(2000, 2);
    expect(render()).toEqual(b);
    stack.tick(4000, 120);
    expect(render().rgb).toEqual([32, 32, 64]);
  });
  it('does not expose a destination skipped by two GO commands within one display interval', () => {
    const { stack, render } = desk();
    const before = render();
    stack.go(0, 1);
    stack.go(3, 2);
    expect(render()).toEqual(before);
  });
});
