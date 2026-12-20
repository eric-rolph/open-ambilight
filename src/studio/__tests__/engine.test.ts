import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { computeFixtureLedCoords } from '../../engine/stageDesigner';
import { ShowEngine, type Playback } from '../engine';
import type { Fixture, Layer } from '../model';
import { createShow, fixture, makeLayer } from '../presets';

function solid(color: string, options: Partial<Layer> = {}) {
  return makeLayer({ effect: 'solid', colors: [color, color, color], level: 1, signal: 'off', ...options });
}

function rig(fixtures: Fixture[], layers: Layer[]) {
  const show = createShow('blank');
  show.fixtures = fixtures;
  show.master = 1;
  const cue = { ...show.cues[0], layers };
  const engine = new ShowEngine();
  engine.prepare(fixtures);
  const render = (overrides: Partial<Playback> = {}) =>
    engine.render({
      show,
      cue,
      mix: 1,
      time: 0,
      audio: EMPTY_AUDIO_ANALYSIS,
      blackout: false,
      ...overrides,
    });
  return { engine, render, show, cue };
}

it('quantizes a layer only for its current use, including masked bottoms and changing palette overrides', () => {
  const left = fixture('spot', 'center', 0.2);
  const right = fixture('spot', 'center', 0.8);
  const base = solid('#204080', { mask: [left.id] });
  const ink = solid('#fc6037', { blend: 'screen', level: .5 });
  const { cue, render } = rig([left, right], [ink, base]);
  const read = () => {
    const { rgb } = render();
    return [left, right].map(f => [...rgb.get(f.id)!]);
  };
  for (const level of [.5, .11, .93, 0]) {
    ink.level = level;
    const rgb = [252, 96, 55].map(channel => Math.fround(channel / 255) * level);
    expect(read()).toEqual([
      [32, 64, 128].map((v, i) => Math.round(v + (255 - v) * rgb[i])),
      rgb.map(v => Math.round(255 * v)),
    ]);
  }
  ink.level = 1;
  ink.blend = 'multiply';
  expect(read()[1]).toEqual([0, 0, 0]);
  ink.blend = 'normal';
  cue.arc = { palette: 'orchid', shape: 'steady', motion: 100, width: 100, level: 100 };
  const graded = read();
  expect(graded[0]).not.toEqual(graded[1]);
  ink.keepColor = true;
  expect(read()).toEqual([[252, 96, 55], [252, 96, 55]]);
  ink.keepColor = false;
  expect(read()).toEqual(graded);
});

it('matches scalar blending and fader rounding across large tile and gain changes', () => {
  const tile = fixture('matrix', 'center', 0.5, 0.5, 0.5, { ledCount: 10000 });
  const reference = fixture('spot', 'center');
  const glow = solid('#ffffff', { blend: 'add', level: 0.5 });
  const { render, show } = rig([tile, reference], [glow, solid('#716386')]);
  for (const level of [0.5, 0.02, 0.413, 0.5 - Number.EPSILON, 1]) {
    glow.level = level;
    for (const gain of [1, 0.913, 0.1, 0.913]) {
      show.master = gain;
      const { rgb } = render();
      const target = rgb.get(reference.id)!;
      expect(rgb.get(tile.id)!.every((v, i) => v === target[i % 3])).toBe(true);
    }
  }
});

describe('full-resolution spatial output', () => {
  it('maps the true serpentine row boundaries of a 100 × 100 tile, while keeping previews cheap', () => {
    const tile = fixture('matrix', 'center', 0.5, 0.5, 0.5, { width: 0.8, height: 0.8, ledCount: 10000 });
    expect(computeFixtureLedCoords(tile)).toHaveLength(300);
    const sample = [0, 1, 69, 99, 100, 169, 199, 200, 5099, 6225, 9900, 9999];
    const probes = sample.map((i) => {
      const row = Math.floor(i / 100);
      const column = row % 2 ? 99 - (i % 100) : i % 100;
      return fixture('spot', 'center', 0.1 + (0.8 * column) / 99, 0.1 + (0.8 * row) / 99);
    });
    const { render } = rig([tile, ...probes], [makeLayer({ effect: 'wash', signal: 'off', speed: 0 })]);
    const frame = render();
    const pixels = frame.rgb.get(tile.id)!;
    expect(pixels).toHaveLength(30000);
    expect(pixels.slice(0, 3)).not.toEqual(pixels.slice(297, 300));
    sample.forEach((pixel, i) => {
      expect(pixels.slice(pixel * 3, pixel * 3 + 3)).toEqual(frame.rgb.get(probes[i].id));
    });
  });

  it('keeps off-axis samples of a dense ring after a rotation', () => {
    const ring = fixture('ring', 'center', 0.5, 0.5, 0.5, {
      ledCount: 2048,
      width: 0.8,
      height: 0.4,
      rotation: 90,
    });
    const pixel = 337,
      angle = (pixel / 2048) * 2 * Math.PI;
    const probe = fixture('spot', 'center', 0.5 + 0.4 * Math.cos(angle), 0.5 + 0.2 * Math.sin(angle));
    const { render } = rig([ring, probe], [makeLayer({ effect: 'wash', signal: 'off', speed: 0 })]);
    const frame = render();
    expect(frame.rgb.get(ring.id)!.slice(pixel * 3, pixel * 3 + 3)).toEqual(frame.rgb.get(probe.id));
  });
});

describe('cue focus and movement', () => {
  it('crossfades both aim and sweep offsets between the actual endpoints', () => {
    const head = fixture('moving_head', 'truss', Math.PI / 14);
    const sweep = makeLayer({ effect: 'sweep', level: 1, signal: 'off', spread: 1, speed: 0 });
    const { render, cue } = rig([head], [solid('#0000ff')]);
    cue.focus[head.id] = { pan: -100, tilt: 30 };
    const previous = { ...cue, layers: [sweep], focus: { [head.id]: { pan: 175, tilt: -20 } } };
    // The outgoing cue spends its last degrees at the fixture's positive pan limit.
    expect(render({ previous, mix: 0 }).aim.get(head.id)).toEqual({ pan: 180, tilt: -20 });
    expect(render({ previous, mix: 0.25 }).aim.get(head.id)).toEqual({ pan: 110, tilt: -7.5 });
    expect(render({ cue: previous, previous: cue, mix: 0.25 }).aim.get(head.id)).toEqual({ pan: -30, tilt: 17.5 });
    expect(render({ blackout: true }).aim.get(head.id)).toEqual({ pan: -30, tilt: 17.5 });
    expect(render().aim.get(head.id)).toEqual({ pan: -100, tilt: 30 });
  });

  it.each(['constructor', 'toString', '__proto__'])('only reads own focus entries for ID %s', (id) => {
    const head = fixture('moving_head', 'wings', 0.5, 0.5, 0.5, { id, pan: -15, tilt: 20 });
    const { render, cue } = rig([head], [solid('#ffffff')]);
    expect(render().aim.get(id)).toEqual({ pan: -15, tilt: 20 });
    const saved = { ...cue, focus: { [id]: { pan: 55, tilt: -10 } } };
    expect(render({ previous: saved, mix: 0.5 }).aim.get(id)).toEqual({ pan: 20, tilt: 5 });
    expect(render({ cue: saved, previous: cue, mix: 0.5 }).aim.get(id)).toEqual({ pan: 20, tilt: 5 });
  });
});

describe('layer composition', () => {
  it.each([
    ['normal', [150, 75, 50]],
    ['add', [200, 100, 100]],
    ['screen', [161, 90, 100]],
    ['multiply', [89, 35, 50]],
  ] as const)('applies the top layer last at half opacity with %s blending', (blend, expected) => {
    const f = fixture('spot', 'center');
    const { render } = rig([f], [solid('#c86400', { level: 0.5, blend }), solid('#643264')]);
    expect([...render().rgb.get(f.id)!]).toEqual(expected);
  });

  it('honors group masks, music, master, solo, mute and blackout', () => {
    const a = fixture('spot', 'center');
    const b = fixture('spot', 'wings');
    const { render, show } = rig(
      [a, b],
      [
        solid('#ffffff', { enabled: false }),
        solid('#ff0000', { signal: 'bass', amount: 1, target: 'center' }),
        solid('#00ff00', { target: 'wings' }),
      ],
    );
    show.master = 0.5;
    show.levels.center = 0.5;
    const audio = { ...EMPTY_AUDIO_ANALYSIS, active: true, bass: 0.5 };
    expect([...render({ audio }).rgb.get(a.id)!]).toEqual([32, 0, 0]);
    expect([...render({ audio }).rgb.get(b.id)!]).toEqual([0, 128, 0]);
    expect([...render({ audio, solo: 'center' }).rgb.get(b.id)!]).toEqual([0, 0, 0]);
    a.enabled = false;
    expect([...render({ audio }).rgb.get(a.id)!]).toEqual([0, 0, 0]);
    expect([...render({ audio, blackout: true }).rgb.get(b.id)!]).toEqual([0, 0, 0]);
  });

  it('crossfades fixture colors without smearing into adjacent strips of different sizes', () => {
    const a = fixture('strip', 'truss');
    const b = fixture('spot', 'wings');
    const { render, cue } = rig([a, b], [solid('#0000ff')]);
    const previous = { ...cue, layers: [solid('#ff0000', { target: 'truss' }), solid('#00ff00')] };
    const frame = render({ previous, mix: 0.25 });
    expect([...frame.rgb.get(a.id)!.slice(-3)]).toEqual([191, 0, 64]);
    expect([...frame.rgb.get(b.id)!]).toEqual([0, 191, 64]);
  });
});
