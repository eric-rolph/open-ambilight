/**
 * Offline CPU benchmark. Run with npx --no-install jiti scripts/bench.ts
 * after installing this repo's locked dependencies. No audio, DOM, network or device I/O.
 * Timings are observations, never pass/fail thresholds.
 */
import { ShowEngine, type Frame, type Playback } from '../src/studio/engine';
import { cueAt, type Show } from '../src/studio/model';
import { Nightfall } from '../src/studio/nightfall';
import { buildPatch, encodeDmx, type Patch } from '../src/studio/patch';
import { createShow, makeLayer } from '../src/studio/presets';

const warmup = 60;
const samples = 180;
const score = new Nightfall();

function check(condition: unknown, msg: string): asserts condition {
  if (!condition) throw new Error(msg);
}

function playback(show: Show, time: number, blackout = false): Playback {
  const i = cueAt(show.cues, time);
  const cue = show.cues[i];
  const mix = cue.fade ? Math.min(1, (time - cue.time) / cue.fade) : 1;
  return {
    show,
    time,
    cue,
    previous: mix < 1 ? show.cues[i - 1] : undefined,
    mix,
    audio: score.analysis(time, 1),
    blackout,
  };
}

// Read the sparse frame independently from the encoder's compiled spans.
// A steady solid reference ensures an omitted pixel can't look like a deliberate dark pixel.
function verify(show: Show, patch: Patch, engine: ShowEngine) {
  const p = playback(show, 50);
  const reference = makeLayer({
    effect: 'solid',
    target: 'all',
    signal: 'off',
    level: 1,
    colors: ['#d37936', '#d37936', '#d37936'],
  });
  const lit = engine.render({ ...p, cue: { ...p.cue, layers: [reference] } });
  const data = encodeDmx(patch, lit.rgb, false, lit.aim);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = view.getUint16(4);
  check(view.getUint32(0) === 0x4f414431 && count === patch.universes.length, 'Bad DMX header');
  check(data.length === 8 + 514 * count + 4 * patch.headCount, 'Bad packet size');
  const start = new Map<number, number>();
  for (let i = 0; i < count; i++) start.set(view.getUint16(8 + 514 * i), 10 + 514 * i);

  function inspect(frame: Frame, bytes: Uint8Array, dark: boolean) {
    check(frame.rgb.size === show.fixtures.length, 'Missing fixture');
    let pixels = 0;
    for (const f of show.fixtures) {
      const rgb = frame.rgb.get(f.id);
      check(rgb?.length === 3 * f.ledCount, 'Truncated RGB frame');
      check(f.profile === 'rgb' || f.profile === 'head', 'Unexpected benchmark fixture');
      let u = f.dmxUniverse,
        slot = f.dmxChannel - 1;
      const width = f.profile === 'head' ? 8 : 3;
      for (let i = 0; i < rgb.length; i += 3) {
        if (slot + width > 512) {
          slot = 0;
          u++;
        }
        const base = start.get(u);
        check(base !== undefined, 'Missing universe');
        const at = base + slot;
        const level = Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
        check(dark ? !level : level > 0, 'Unexpected pixel intensity');
        if (width === 3) {
          for (let k = 0; k < 3; k++) check(bytes[at + k] === rgb[i + k], 'Mismatched RGB slot');
        } else {
          check(bytes[at + 4] === level, 'Wrong head dimmer');
          for (let k = 0; k < 3; k++) {
            const color = level ? Math.round((255 * rgb[i + k]) / level) : 0;
            check(bytes[at + 5 + k] === color, 'Wrong head color');
          }
          if (dark) for (let k = 0; k < 4; k++) check(bytes[at + k] === data[at + k], 'Blackout moved head');
        }
        slot += width;
        pixels++;
      }
    }
    check(pixels === patch.pixels, 'Pixel count mismatch');
  }
  inspect(lit, data, false);
  const dark = engine.render(playback(show, 51, true));
  inspect(dark, encodeDmx(patch, dark.rgb, true, dark.aim), true);

  const demo = (t: number) => {
    const f = engine.render(playback(show, t));
    check(
      [...f.rgb.values()].some((rgb) => rgb.some((v) => v > 0)),
      'Demo went dark',
    );
    return encodeDmx(patch, f.rgb, false, f.aim);
  };
  const a = demo(48),
    b = demo(49);
  check(
    a.some((v, i) => v !== b[i]),
    'Demo output is static',
  );
  return data;
}

const round = (value: number) => +value.toFixed(3);
const mean = (values: number[]) => round(values.reduce((a, b) => a + b, 0) / values.length);
const results = [];
for (const template of ['four', 'desk', 'arena', 'wall']) {
  const show = createShow(template);
  const engine = new ShowEngine();
  const start = performance.now();
  const patch = buildPatch(show.fixtures);
  check(patch.valid, patch.errors.join(' '));
  if (template === 'wall') check(patch.pixels === 200000, 'Expected 200,000 wall pixels');
  engine.prepare(show.fixtures);
  const setup = round(performance.now() - start);
  let packet = verify(show, patch, engine);
  console.log(
    `${template}   ${patch.pixels} pixels   ${patch.universes.length} universes   ${packet.length} bytes   ${setup} ms setup   checks passed`,
  );

  for (const scene of ['steady', 'crossfade']) {
    // Three seconds of the Drop, then the three-second fade into Breakdown.
    const origin = scene === 'steady' ? 48 : 75;
    const audio: number[] = [],
      composition: number[] = [],
      encoding: number[] = [],
      total: number[] = [];
    for (let i = -warmup; i < samples; i++) {
      const time = origin + (i < 0 ? i + warmup : i) / 60;
      const t0 = performance.now();
      const p = playback(show, time);
      const t1 = performance.now();
      const f = engine.render(p);
      const t2 = performance.now();
      packet = encodeDmx(patch, f.rgb, false, f.aim, packet);
      const t3 = performance.now();
      check((scene === 'crossfade') === !!p.previous, 'Benchmark no longer matches the cue sheet');
      if (i < 0) continue;
      audio.push(t1 - t0);
      composition.push(t2 - t1);
      encoding.push(t3 - t2);
      total.push(t3 - t0);
    }
    total.sort((a, b) => a - b);
    const percentile = (p: number) => round(total[Math.ceil(p * total.length) - 1]);
    results.push({
      template,
      scene,
      'score + cue': mean(audio),
      compose: mean(composition),
      encode: mean(encoding),
      mean: mean(total),
      p50: percentile(0.5),
      p95: percentile(0.95),
    });
  }
}
console.log(
  `CPU milliseconds per frame, ${warmup} warmup + ${samples} timed samples per row. Stage means and total time, excluding UI and transport.`,
);
console.table(results);
