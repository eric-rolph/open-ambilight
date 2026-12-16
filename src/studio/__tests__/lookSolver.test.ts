import { describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { neutralArc, type ArcPalette } from '../arcLook';
import { alterArc, arcOf } from '../arcPlan';
import { solveLook, lookTimes, type LookGoal } from '../lookSolver';
import { cueAt, type Show } from '../model';
import { createShow } from '../presets';
import { setKept } from '../programFields';
import type { RehearsalCamera, RehearsalRenderer } from '../rehearsalRender';
import { buildPlan } from '../showPlan';

function production(level = 70) {
  const show = createShow('strip120');
  show.cues[0].arc = { ...neutralArc(), level, width: 72, motion: 35, shape: 'swell' };
  return show;
}
const goal: LookGoal = { cue: 1, delta: -6, cameras: ['front'], wall: 'show' };
const anchor = { cue: 0, layer: 0, fixture: 0 };

// Use synthetic camera responses through the actual pairedFrame -> frameEvidence
// chain. Eight gray pixels encode a fractional percent with <0.05 pt rounding.
type Response = (level: number, camera: RehearsalCamera, palette: ArcPalette, t: number, s: Show) => number;
function camera(response: Response = level => level / 2, tint = false) {
  const pair = vi.fn<RehearsalRenderer['pair']>((a, b, t, view) => {
    function image(s: Show) {
      const arc = arcOf(s.cues[cueAt(s.cues, t)]);
      const luminance = response(arc.level, view, arc.palette, t, s);
      const data = new Uint8ClampedArray(32);
      for (let i = 0; i < 8; i++) {
        const value = Math.floor(luminance * 2.55 + i / 8);
        const blue = tint && arc.palette === 'glacier' ? 1 : 0;
        data.set([value - 10 * blue, value, value + 29 * blue, 255], i * 4);
      }
      return { getContext: () => ({ getImageData: () => ({ data, width: 8, height: 1 }) }) } as unknown as HTMLCanvasElement;
    }
    return { before: image(a), after: image(b), source: 'fixture pixels' };
  });
  return { pair } as unknown as RehearsalRenderer & { pair: typeof pair };
}

describe('measured look search', () => {
  it('returns a bounded editable command and preserves layers, motion, shape, width and the source show', async () => {
    const s = production(), saved = structuredClone(s);
    const renderer = camera(level => level * level / 100);
    const answer = await solveLook(renderer, s, { ...goal, delta: -13 });
    expect(answer.status).toBe('met');
    expect(Math.abs(answer.delta + 13)).toBeLessThanOrEqual(answer.tolerance);
    expect(answer.level).toBe(60);
    expect(answer.line).toBe('cue 1 arc level 60');
    expect(answer.previousLevel).toBe(70);
    expect(answer.trials).toBeLessThanOrEqual(6);
    expect(renderer.pair).toHaveBeenCalledTimes(answer.trials * 3);
    expect(s).toEqual(saved);
    const result = buildPlan(s, anchor, answer.line!).show;
    expect(result.cues[0].arc).toEqual({ ...s.cues[0].arc, level: 60 });
    expect(result.cues[0].layers).toEqual(s.cues[0].layers);
    expect(result.cues.slice(1)).toEqual(s.cues.slice(1));
    expect(result.fixtures).toEqual(s.fixtures);
  });

  it('changes palette while preserving apparent level and validates the command through the real planner', async () => {
    const s = production();
    const renderer = camera((level, _, palette) => level / 2 + (palette === 'glacier' ? 8 : 0), true);
    const result = await solveLook(renderer, s, { ...goal, delta: 0, palette: 'glacier' });
    expect(result.status).toBe('met');
    expect(result.line).toBe('cue 1 arc glacier level 54');
    expect(Math.abs(result.delta)).toBeLessThan(.1);
    expect(buildPlan(s, anchor, result.line!).show.cues[0].arc).toEqual({
      ...s.cues[0].arc, level: 54, palette: 'glacier',
    });
  });

  it('changes color with no luma drift when the measured hues are distinct', async () => {
    const s = production(), renderer = camera(undefined, true);
    const result = await solveLook(renderer, s, { ...goal, delta: 0, palette: 'glacier' });
    expect(result.status).toBe('met');
    expect(result.level).toBe(result.previousLevel);
    expect(result.palette).toBe('glacier');
  });

  it('never hides a wrong camera behind a better average', async () => {
    const s = production(), cameras: RehearsalCamera[] = ['side', 'front'];
    const result = await solveLook(camera((level, view) => view === 'front' ? level * .4 : level * .2),
      s, { ...goal, cameras });
    expect(result.status).toBe('partial');
    expect(result.views.map(v => v.camera)).toEqual(cameras);
    expect(result.views.every(v => v.delta < 0 && Math.abs(v.error) < 6)).toBe(true);
    expect(result.views.some(v => Math.abs(v.error) > result.tolerance)).toBe(true);
    expect(result.samples).toHaveLength(6);
    const opposed = await solveLook(camera((level, view) => view === 'front' ? level : 100 - level / 4),
      s, { ...goal, cameras });
    expect(opposed).toMatchObject({ status: 'unreachable', level: 70, delta: 0 });
    expect(opposed.line).toBeUndefined();
  });

  it('returns the smallest measured adjustment on a plateau rather than forcing a hard limit', async () => {
    const s = production(40);
    const result = await solveLook(camera(level => Math.min(level, 50)), s, { ...goal, delta: 17 });
    expect(result.status).toBe('partial');
    expect(result.level).toBeLessThan(100);
    expect(result.level).toBeGreaterThanOrEqual(50);
    expect(result.delta).toBeCloseTo(10, 1);
  });

  it('keeps probing after a marginal boundary fit and avoids extinguishing a cue behind a bright wall', async () => {
    const renderer = camera(level => 20 + level * .02);
    const proposal = await solveLook(renderer, production(), { ...goal, delta: -1 });
    expect(proposal.status).toBe('met');
    expect(proposal.level).toBeGreaterThan(15);
    expect(Math.abs(proposal.delta + 1)).toBeLessThan(.1);
    expect(renderer.pair.mock.calls.every(([, s]) => arcOf(s.cues[0]).level > 0)).toBe(true);
  });

  it('never fabricates a change when blanked, masked, at a bound or facing a near-black view', async () => {
    for (const response of [() => 0, () => 13, () => 100]) {
      const result = await solveLook(camera(response), production(), goal);
      expect(result.status).toBe('unreachable');
      expect(result.line).toBeUndefined();
    }
    const noHeadroom = await solveLook(camera(), production(100), { ...goal, delta: 5 });
    expect(noHeadroom.status).toBe('unreachable');
    const masked = await solveLook(camera(), production(), { ...goal, delta: 0, palette: 'ember' });
    expect(masked.status).toBe('unreachable');
    expect(masked.line).toBeUndefined();
  });

  it('uses the original timeline as the reference for edits during a fade from another changed cue', async () => {
    const baseline = production(), s = alterArc(baseline, [0], { level: 60 });
    const renderer = camera((level, _, __, ___, input) => (level + arcOf(input.cues[0]).level) / 2);
    const result = await solveLook(renderer, s, { ...goal, cue: 2, delta: -12 }, { baseline });
    expect(result.status).toBe('met');
    expect(result.level).toBe(arcOf(s.cues[1]).level - 14);
    expect(result.delta).toBeCloseTo(-12, 1);
    for (const [i, [left, right]] of renderer.pair.mock.calls.entries()) {
      expect(left).toBe(i < 3 ? baseline : s);
      expect(right.cues[0].arc?.level).toBe(60);
    }
    const stale = structuredClone(baseline);
    stale.cues[1].time += .1;
    await expect(solveLook(renderer, s, goal, { baseline: stale })).rejects.toThrow(/reference timeline/);
  });

  it('does not credit a change in the previous cue to a hidden palette edit', async () => {
    const baseline = production(), s = alterArc(baseline, [0], { level: 60 });
    const renderer = camera((_, __, ___, ____, input) => arcOf(input.cues[0]).level);
    const result = await solveLook(renderer, s, { ...goal, cue: 2, delta: -10, palette: 'moon' }, { baseline });
    expect(result.status).toBe('unreachable');
    expect(result.line).toBeUndefined();
    expect(result.reason).toMatch(/palette/);
    expect(result.delta).toBeCloseTo(-10, 1);
    expect(result.samples.every(sample => sample.after < sample.before)).toBe(true);
    const inherited = await solveLook(renderer, s, { ...goal, cue: 2, delta: -10 }, { baseline });
    expect(inherited.status).toBe('unchanged');
    expect(inherited.line).toBeUndefined();
  });

  it('refuses a new blackout even if mean luma is nominally on target', async () => {
    const renderer = camera(level => level < 60 ? 0 : 10);
    const result = await solveLook(renderer, production(), { ...goal, delta: -10 });
    expect(result.status).toBe('unreachable');
    expect(result.line).toBeUndefined();
    expect(result.samples.every(s => s.after > 0)).toBe(true);
  });

  it('samples each interior position once for audio and reuses it in every trial, including a short final hit', async () => {
    const s = production();
    s.duration = s.cues.at(-1)!.time + .0025;
    const cue = s.cues.length;
    const times = lookTimes(s, cue);
    expect(times).toHaveLength(3);
    expect(times.every(t => t > s.cues.at(-1)!.time && t < s.duration && cueAt(s.cues, t) === cue - 1)).toBe(true);
    expect(() => lookTimes(s, 0)).toThrow(/cue/);
    const probe = { ...EMPTY_AUDIO_ANALYSIS };
    const audio = vi.fn((t: number) => Object.assign(probe, { bass: t / s.duration }));
    const progress = vi.fn(), renderer = camera();
    const result = await solveLook(renderer, s, { ...goal, cue, cameras: ['wide', 'side'], wall: 'patch' },
      { audio, progress });
    expect(audio).toHaveBeenCalledTimes(3);
    for (const [, , t, , , input, wall] of renderer.pair.mock.calls) {
      expect(input?.bass).toBe(t / s.duration);
      expect(wall).toBe('patch');
    }
    expect(progress.mock.calls[0]).toEqual([0, 36]);
    expect(progress.mock.calls.at(-1)).toEqual([36, 36]);
    expect(result.samples.map(m => m.time)).toEqual([...times, ...times]);
  });

  it('leaves operator ownership intact, allows explicitly released controls and ignores unrelated locks', async () => {
    const s = production(), cue = s.cues[0], renderer = camera();
    cue.arc!.locked = true;
    expect((await solveLook(renderer, s, goal)).status).toBe('locked');
    delete cue.arc!.locked;
    cue.program = { fields: { 'arc.level': 'operator' } };
    expect((await solveLook(renderer, s, goal)).status).toBe('locked');
    setKept(cue, 'arc.level', false);
    setKept(cue, 'arc.palette', true);
    expect((await solveLook(renderer, s, { ...goal, palette: 'glacier' })).status).toBe('locked');
    expect(renderer.pair).not.toHaveBeenCalled();
    const result = await solveLook(renderer, s, goal);
    expect(result.status).toBe('met');
    expect(result.line).not.toContain('source');
    expect(buildPlan(s, anchor, result.line!).show.cues[0].arc?.palette).toBe('source');
  });

  it('cancels before rendering and during a trial without changing the production', async () => {
    const s = production(), renderer = camera(), saved = structuredClone(s);
    await expect(solveLook(renderer, s, goal, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(renderer.pair).not.toHaveBeenCalled();
    const controller = new AbortController();
    await expect(solveLook(renderer, s, goal, { signal: controller.signal, progress: n => {
      if (n === 2) controller.abort();
    } })).rejects.toMatchObject({ name: 'AbortError' });
    expect(renderer.pair).toHaveBeenCalledTimes(2);
    expect(s).toEqual(saved);
  });

  it('rejects invalid or ambiguous input before launching the renderer', async () => {
    const s = production(), renderer = camera();
    for (const patch of [{ cue: 0 }, { cue: 1.2 }, { cue: 99 }, { delta: 31 }, { delta: NaN }, { delta: -Infinity },
      { wall: 'invalid' }, { palette: 'constructor' }, { cameras: [] }, { cameras: ['rear', 'rear'] },
      { cameras: ['front', 'wide', 'side', 'rear'] }, { cameras: ['invalid'] }, { cameras: ['toString'] }])
      await expect(solveLook(renderer, s, { ...goal, ...patch } as LookGoal)).rejects.toThrow();
    const same = await solveLook(renderer, s, { ...goal, delta: 0 });
    expect(same.status).toBe('unchanged');
    expect(renderer.pair).not.toHaveBeenCalled();
  });
});
