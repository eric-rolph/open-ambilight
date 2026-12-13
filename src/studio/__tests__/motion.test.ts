import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { rgbToHsv } from '../../driver/postProcess';
import { ShowEngine, type Playback } from '../engine';
import { fixture, createShow, makeLayer } from '../presets';
import { effects, validateShow, type Fixture, type Layer } from '../model';

const names = [
  'rainbow',
  'aurora',
  'tunnel',
  'fan',
  'cascade',
  'mirror',
  'vortex',
  'constellation',
  'impact',
] as const;
const rail = () => fixture('strip', 'center', 0.5, 0.5, 0.5, { ledCount: 24, width: 0.22 });
const signal = { ...EMPTY_AUDIO_ANALYSIS, active: true, beatPhase: 0.25, kickOnset: 0.78, bass: 0.8, treble: 0.9 };

function desk(units: Fixture[]) {
  const show = createShow('blank');
  show.master = 1;
  show.fixtures = units;
  const engine = new ShowEngine();
  engine.prepare(units);
  const layer = makeLayer({ level: 1, signal: 'off', colors: ['#ff0030', '#3d69ff', '#30ffd0'] });
  const cue = { ...show.cues[0], layers: [layer] };
  show.cues[0] = cue;
  const run = (options: Partial<Playback>) =>
    engine.render({
      time: 0,
      audio: EMPTY_AUDIO_ANALYSIS,
      mix: 1,
      show,
      cue,
      blackout: false,
      ...options,
    });
  function frame(effect: Layer['effect'], time: number, options: Partial<Playback> = {}) {
    layer.effect = effect;
    const result = run({ time, ...options });
    return Array.from(result.rgb.values()).flatMap((rgb) => Array.from(rgb));
  }
  return { show, layer, cue, run, frame };
}

function intensity(bytes: number[]) {
  return Array.from({ length: bytes.length / 3 }, (_, i) => Math.max(...bytes.slice(i * 3, i * 3 + 3)));
}

function difference(a: number[], b: number[]) {
  return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
}

describe('concert motion', () => {
  it.each(['strip', 'arena'])(
    'distinguishes every effect on the %s with both motion and a unique image',
    (template) => {
      const units = template === 'strip' ? [rail()] : createShow('arena').fixtures;
      const { show, frame } = desk(units);
      const scenes = new Map<string, number[]>();
      for (const effect of names) {
        const a = frame(effect, 0.22);
        const b = frame(effect, 0.93);
        expect(effects[effect]).toBeTruthy();
        expect(validateShow(show)).toBe(show);
        expect(difference(a, b), effect).toBeGreaterThan(5);
        expect(frame(effect, 0.22)).toEqual(a); // seeking is deterministic
        expect(frame(effect, 1.2, { blackout: true }).every((v) => v === 0)).toBe(true);
        const signature = a.concat(b);
        for (const [name, other] of scenes) {
          expect(difference(signature, other), name + ' vs ' + effect).toBeGreaterThan(12);
        }
        scenes.set(effect, signature);
      }
    },
  );

  it('covers the entire hue wheel on a short rail and starts on the chosen hue', () => {
    const { layer, frame } = desk([rail()]);
    layer.colors = ['#00ff00', '#000000', '#000000'];
    const rgb = frame('rainbow', 0);
    expect(rgb.slice(0, 3)).toEqual([0, 255, 0]);
    const hues = new Set<number>();
    for (let i = 0; i < rgb.length; i += 3) {
      const [h, s] = rgbToHsv(rgb[i], rgb[i + 1], rgb[i + 2]);
      expect(s).toBeGreaterThan(0.85);
      hues.add(Math.floor(6 * h));
    }
    expect(hues.size).toBe(6);
  });

  it('keeps palette-driven looks within their channels, including with live audio', () => {
    const { layer, frame } = desk([rail()]);
    layer.signal = 'bass';
    layer.colors = ['#ff0000', '#990000', '#660000'];
    for (const effect of names) {
      if (effect === 'rainbow') continue;
      const rgb = frame(effect, 0.23, { audio: signal });
      expect(rgb.some((v) => v > 0)).toBe(true);
      expect(rgb.every((v, i) => i % 3 === 0 || !v)).toBe(true);
    }
  });

  it('launches one symmetric crest on recall, then settles into kick-responsive ripples', () => {
    const { layer, cue, frame } = desk([rail()]);
    cue.time = 20;
    function crest(age: number) {
      const values = intensity(frame('impact', 91, { cueAge: age }));
      expect(values).toEqual([...values].reverse());
      return values.indexOf(Math.max(...values));
    }
    expect(crest(0)).toBe(11);
    expect(crest(0.36)).toBeGreaterThan(4);
    expect(crest(0.36)).toBeLessThan(9);
    expect(crest(0.8)).toBeLessThan(4);
    expect(frame('impact', 20.25)).toEqual(frame('impact', 20.25, { cueAge: 0.25 }));
    for (const age of [1, 1.5, 2, 7]) expect(Math.max(...frame('impact', age + 20))).toBeLessThan(70);
    layer.signal = 'bass';
    layer.amount = 1;
    const quiet = frame('impact', 25, { audio: { ...signal, kickOnset: 0 } });
    const kick = frame('impact', 25, { audio: signal });
    expect(Math.max(...kick)).toBeGreaterThan(Math.max(...quiet) + 20);
  });

  it('fans opposite heads together on the rise, preserves excluded fixtures and fades movement', () => {
    const left = fixture('moving_head', 'truss', 0.1);
    const right = fixture('moving_head', 'truss', 0.9);
    const masked = fixture('moving_head', 'floor', 0.9);
    const { layer, run, cue } = desk([left, right, masked]);
    layer.mask = [left.id, right.id];
    layer.effect = 'fan';
    const aim = run({ time: 2.7 }).aim;
    const pan = aim.get(right.id)!.pan;
    expect(pan).toBeGreaterThan(12);
    expect(aim.get(left.id)!.pan).toBeCloseTo(-pan);
    expect(aim.get(masked.id)).toEqual({ pan: 0, tilt: 0 });
    expect(aim.get(left.id)!.tilt).toBeGreaterThan(2);
    const previous = { ...cue, layers: [makeLayer({ effect: 'solid' })] };
    const faded = run({ previous, mix: 0.5, time: 2.7 });
    expect(faded.aim.get(right.id)!.pan).toBeCloseTo(pan / 2);
    expect(run({ time: 0 }).aim.get(left.id)!.tilt).toBeLessThan(-2);
    layer.signal = 'bass';
    const low = run({ time: 1, audio: signal }).aim.get(right.id)!.pan;
    const high = run({ time: 1, audio: { ...signal, buildTension: 1 } }).aim.get(right.id)!.pan;
    expect(high).toBeGreaterThan(low);
  });

  it('keeps the two impact ages separate when the director reuses the same layer', () => {
    const { frame, cue } = desk([rail()]);
    const previous = { ...cue, time: 2 };
    const old = frame('impact', 5, { cueAge: 3 });
    const fresh = frame('impact', 5, { cueAge: 0 });
    const fade = frame('impact', 5, { cueAge: 0, previous, mix: 0.5 });
    expect(fade).toEqual(old.map((v, i) => Math.round((v + fresh[i]) / 2)));
  });

  it('updates spatial maps on a geometry edit even when fixture identity stays the same', () => {
    const a = fixture('spot', 'center', 0.18, 0.32);
    const { show, layer } = desk([a]);
    layer.effect = 'vortex';
    const engine = new ShowEngine();
    const sample = () => {
      engine.prepare(show.fixtures);
      const frame = engine.render({ show, cue: show.cues[0], mix: 1, time: 1, audio: signal, blackout: false });
      return [...frame.rgb.get(a.id)!];
    };
    const start = sample();
    a.dmxChannel = 20;
    expect(sample()).toEqual(start);
    a.x = 0.74;
    expect(sample()).not.toEqual(start);
    expect(sample()).toEqual(desk([a]).frame('vortex', 1, { audio: signal }));
  });

  it('holds stage-space patterns together across fixtures regardless of wiring order', () => {
    const a = fixture('spot', 'center', 0.32, 0.6);
    const b = fixture('strip', 'truss', 0.32, 0.6, 0.8, { ledCount: 3 });
    const { frame } = desk([a, b]);
    for (const effect of names) {
      const result = frame(effect, 0.23);
      expect(result.slice(0, 3), effect).toEqual(result.slice(6, 9));
    }
  });

  it('keeps stars sparse and lets high frequencies lift them independently of the layer envelope', () => {
    const { layer, frame } = desk([rail()]);
    layer.amount = 1;
    layer.signal = 'bass';
    const stars = intensity(frame('constellation', 1.3, { audio: signal }));
    const quiet = intensity(frame('constellation', 1.3, { audio: { ...signal, treble: 0 } }));
    expect(stars.filter((v) => v > 65).length).toBeGreaterThan(0);
    expect(stars.filter((v) => v > 65).length).toBeLessThan(10);
    expect(Math.max(...stars)).toBeGreaterThan(Math.max(...quiet));
  });
});
