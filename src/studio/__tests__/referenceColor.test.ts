import { afterEach, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { createShow } from '../presets';
import { filmStudy } from '../referenceStudies';
import { compileStudy, sourceColors, type Study } from '../referenceScore';
import { alignMusic } from '../referenceTiming';
import { directReference } from '../referenceDirector';
import { embedPassage } from '../referencePassages';
import {
  brightest,
  colorSequence,
  directColors,
  resolveColors,
  selectedLooks,
  colorNames,
} from '../referenceColor';
import { harmony } from '../harmony';
import type { Colors, Show } from '../model';

const swatches: Colors = ['#ff0000', '#ffff00', '#ffffff'];
const signal = () => new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());
function respond(rows: unknown) {
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json(rows));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
  return request;
}
it('uses original score positions through a locked range, sharing no paths, labels or notes', async () => {
  const study = filmStudy('cabin');
  study.frames[2].locked = true;
  study.frames[1].label = 'Hidden filename';
  study.frames[1].design.reason = 'Operator note';
  const req = respond({
    colors: [
      { n: 2, choice: 'rainbow' },
      { n: 4, choice: 'white' },
    ],
  });
  const rows = await directColors(study, 1, 3, 'two contrasting colors', signal());
  expect(rows.map((r) => r.index)).toEqual([1, 3]);
  expect(rows[0]).toEqual(colorSequence(study, 0, 6, 'rainbow', swatches)[1]);
  expect(rows[1].colors[1]).toBe('#ffffff');
  const body = String(req.mock.calls[0][1].body);
  expect(body).not.toMatch(/Hidden filename|Operator note|youtube|grid|source|zones/);
  expect(JSON.parse(body).frames.map((r: { number: number }) => r.number)).toEqual([2, 4]);
  expect(JSON.parse(body).frames[0].palette).toEqual(study.frames[1].colors);
});
it('rejects missing, locked, reordered or invalid proposals and respects cancellation', async () => {
  const study = filmStudy('play');
  const a = { n: 1, choice: 'keep' },
    b = { n: 2, choice: 'gold' };
  for (const colors of [
    [a],
    [b, a],
    [a, a],
    [a, { ...b, choice: 'constructor' }],
    [a, { ...b, n: 3 }],
    [a, { ...b, level: 1 }],
  ]) {
    respond({ colors });
    await expect(directColors(study, 0, 1, '', signal())).rejects.toThrow(/invalid palette/);
  }
  const req = respond({});
  study.frames[0].locked = true;
  expect(() => selectedLooks(study, 3, 1)).toThrow();
  await expect(directColors(study, 0, 0, '', signal())).rejects.toThrow(/Unlock/);
  await expect(directColors(study, 0, 1, '', AbortSignal.abort())).rejects.toThrow();
  expect(req).not.toHaveBeenCalled();
});
it('marks the same unlocked peak as the provider, including percentage ties', () => {
  const s = filmStudy('halo');
  for (const [i, f] of s.frames.entries()) {
    f.visual = { ...f.visual, level: i === 2 ? 1 : i === 5 ? 0.532 : 0.53, coverage: i === 4 ? 0.82 : 0.4 };
    f.locked = i === 2;
  }
  expect(brightest(s, 0, 10)).toBe(4);
  expect(
    colorSequence(s, 0, 10, 'rise', swatches)
      .filter((r) => r.name === 'Gold')
      .map((r) => r.index),
  ).toEqual([4]);
});
it('uses aligned drops for model and offline color and excludes locked or out of range marks', async () => {
  const study = filmStudy('cabin'),
    place = { start: 4, length: study.length };
  const next = alignMusic(study, place, [{ kind: 'drop', confidence: 0.81, index: 3, at: 19.183 }]);
  expect(brightest(next, 0, 6)).not.toBe(3);
  const rows = colorSequence(next, 0, 6, 'drop', swatches);
  expect(rows[2].name).toBe('Midnight');
  expect(rows[3].name).toBe('Gold');
  expect(() => colorSequence(next, 0, 2, 'drop', swatches)).toThrow(/Align/);
  const request = respond({ colors: [{ n: 4, choice: 'gold' }] });
  await directColors(next, 3, 3, 'gold on the drop', signal(), place);
  expect(JSON.parse(String(request.mock.calls[0][1].body)).frames[0].music).toEqual({
    kind: 'drop',
    at: 19.183,
    confidence: 0.81,
  });
  next.frames[3].locked = true;
  expect(() => colorSequence(next, 0, 6, 'drop', swatches)).toThrow(/Align/);
});
it('retains unrelated cue notes if the AI changes only the reason string', async () => {
  const study = filmStudy('cabin');
  const d = study.frames[0].design;
  respond({ designs: [{ ...d, n: 1, reason: 'Rewritten by provider' }] });
  const result = await directReference(
    'fan at the drop',
    [study.frames[0]],
    [d],
    'concert',
    signal(),
    [1],
    [{ kind: 'drop', confidence: 0.9, at: 1 }],
  );
  expect(result[0]).toEqual(d);
});
it('builds a peak, returns to the opening color, and supports single-cue harmonies', () => {
  const study = filmStudy('halo');
  study.frames[2].visual = { ...study.frames[2].visual, level: 1, coverage: 1, peak: 1 };
  const seq = colorSequence(study, 0, 5, 'rise', swatches);
  expect(seq[2].name).toBe('Gold');
  expect(seq[0].colors).toEqual(seq[5].colors);
  expect(colorSequence(study, 2, 2, 'tide', swatches)[0].name).toBe('Ice');
  expect(colorSequence(study, 1, 1, 'harmony-split', swatches)[0].colors).toEqual(harmony(0, 'split'));
  expect(colorSequence(study, 1, 1, 'ember', swatches)[0].colors).not.toEqual(harmony(0, 'ember'));
  for (const key of Object.keys(colorNames) as (keyof typeof colorNames)[]) {
    const colors = resolveColors(study, 1, key).colors;
    expect(colors.every((c) => /^#[a-f0-9]{6}$/i.test(c))).toBe(true);
  }
});
function render(patch: Show, study: Study) {
  const show = compileStudy(patch, study, { start: 0, length: study.length });
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const output = engine.render({
    show,
    cue: show.cues[0],
    time: 0.1,
    mix: 1,
    audio: EMPTY_AUDIO_ANALYSIS,
    blackout: false,
  });
  return { cue: show.cues[0], rgb: output.rgb };
}
it.each(['strip120', 'theatre'] as const)(
  'alters rendered RGB on %s, protects theatre keys, and restores the measured color map',
  (patch) => {
    const source = createShow(patch);
    const study = filmStudy('play');
    study.frames[0].design = { ...study.frames[0].design, style: 'hold', gain: 1 };
    const before = render(source, study);
    study.frames[0].colors = resolveColors(study, 0, 'limePink').colors;
    const after = render(source, study);
    expect(after.rgb).not.toEqual(before.rgb);
    if (patch === 'theatre') {
      const key = after.cue.layers.find((l) => l.name.startsWith('Key'))!.mask![0];
      expect(after.rgb.get(key)).toEqual(before.rgb.get(key));
    }
    study.frames[0].colors = resolveColors(study, 0, 'source').colors;
    expect(study.frames[0].colors).toEqual(sourceColors(study.frames[0].visual));
    expect(render(source, study).rgb).toEqual(before.rgb);
    study.frames[0].design.style = 'blackout';
    study.frames[0].colors = swatches;
    expect([...render(source, study).rgb.values()].every((px) => !px.some(Boolean))).toBe(true);
  },
);
it('does not silently overwrite a color changed by hand in Studio', () => {
  const study = filmStudy('cabin'),
    place = { start: 0, length: study.length };
  const show = embedPassage(compileStudy(createShow('strip120'), study, place), study, place);
  show.cues[0].layers[0].colors = swatches;
  const next = structuredClone(study);
  next.frames[0].colors = resolveColors(next, 0, 'blue').colors;
  expect(() => compileStudy(show, next, place, { study, passage: show.referencePassages![0] })).toThrow(
    /Studio edits to colors/,
  );
});
