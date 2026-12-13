import { describe, expect, it } from 'vitest';
import { createShow } from '../presets';
import { cueAt, type Show } from '../model';
import { makeStudy, compileStudy } from '../referenceScore';
import { editPoint, trackStudy } from '../referenceTrack';
import { rehearse } from '../referenceRehearsal';
import { measure } from '../referenceMetrics';
const place = { start: 0, length: 5 };
const gray = (level: number) => measure(new Uint8ClampedArray([level, level, level, 255]), 1, 1);
const source = createShow('strip120');
function setup() {
  const points = [50, 100, 150, 200, 250].map((level, time) => ({
    time,
    visual: gray(level),
    cut: false,
    label: 'Frame',
    view: 'stage' as const,
  }));
  return trackStudy(makeStudy([points[0], points[4]], 'concert', 'Ramp', 5), points);
}
const linear = async (show: Show, t: number) => {
  if (show === source) return gray(80);
  const i = cueAt(show.cues, t),
    c = show.cues[i];
  if (!i) return gray(50);
  return gray(50 + 200 * Math.min(1, (t - c.time) / c.fade));
};
describe('Between-cue render checks', () => {
  it('lowers drift on a known ramp and preserves cue arrival, trigger and input', async () => {
    const s = setup(),
      draft = compileStudy(source, s, place),
      before = structuredClone(s);
    const out = await rehearse(source, draft, s, place, true, linear, () => {}, new AbortController().signal);
    expect(out.updates).toEqual([1]);
    expect(out.rows).toHaveLength(3);
    expect(out.rows.every((r) => r.after < r.draft)).toBe(true);
    const q = compileStudy(source, out.revised, place).cues[1];
    expect(q.fade + q.time).toBeCloseTo(4);
    expect(q.trigger).toMatchObject({ kind: 'time', value: q.time });
    expect(s).toEqual(before);
  });
  it('measures camera edits but never fits across them or a locked endpoint', async () => {
    const s = setup(),
      locked = setup();
    locked.frames[0].locked = true;
    for (const example of [editPoint(s, 1, { cut: true }), editPoint(s, 2, { view: 'detail' }), locked]) {
      const result = await rehearse(
        source,
        compileStudy(source, example, place),
        example,
        place,
        true,
        linear,
        () => {},
        new AbortController().signal,
      );
      expect(result.updates).toEqual([]);
      expect(result.rows.length).toBe(3);
      expect(result.rows.every((r) => !r.safe)).toBe(true);
    }
  });
  it('rejects an improved midpoint that worsens the arrival', async () => {
    const s = setup(),
      draft = compileStudy(source, s, place);
    const result = await rehearse(
      source,
      draft,
      s,
      place,
      true,
      (show, t) => (t === 4 && show !== draft ? Promise.resolve(gray(5)) : linear(show, t)),
      () => {},
      new AbortController().signal,
    );
    expect(result.updates).toEqual([]);
  });
  it('does not publish partial changes after a stop', async () => {
    const s = setup(),
      stop = new AbortController();
    await expect(
      rehearse(
        source,
        compileStudy(source, s, place),
        s,
        place,
        true,
        linear,
        () => stop.abort(),
        stop.signal,
      ),
    ).rejects.toHaveProperty('name', 'AbortError');
  });
});
