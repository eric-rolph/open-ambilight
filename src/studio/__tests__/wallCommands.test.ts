import { afterEach, describe, expect, it, vi } from 'vitest';
import { assistantExamples } from '../assistantExamples';
import { cueAt, validateShow } from '../model';
import { recordingHash, nightfallRecordingShow } from '../nightfallRecording';
import { bindWall, projectWall } from '../projectWall';
import { createShow } from '../presets';
import { buildPlan, planContext, suggestPlan, UnchangedPlan } from '../showPlan';
import { guardWall, wallCommand, wallPhrase, wallSource, wantsWall } from '../wallCommands';
import { suggestWall, suggestWallTrack, wallRequestCount } from '../wallDirection';
import { wallFrame } from '../../walls/score';

const pos = { cue: 0, layer: 0, fixture: -1 };
const night = () => nightfallRecordingShow('arena');
function stored() {
  const s = night();
  const score = wallSource(s)!;
  Object.assign(score.scenes[2], { slot: 4, inPoint: 8, laser: 'off', flash: 1, power: 36 });
  score.events = [{ time: 1.09, kind: 2, strength: 0.65 }];
  score.mask = 1;
  s.wallScore = bindWall(s, score);
  return s;
}
const local = (response: object) => {
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
  const request = vi.fn(async () => Response.json(response));
  vi.stubGlobal('fetch', request);
  return request;
};
const decision = { look: 'Crown', palette: 'silver', speed: 125, gain: 80, transition: 'cut' };
afterEach(() => vi.unstubAllGlobals());

describe('Editable video wall steps', () => {
  it('allows moves and mutes but prevents assistant drafts from losing or reassigning locked panels', () => {
    const show = buildPlan(stored(), pos, 'add 2 matrix center 64').show;
    const panel = show.fixtures.at(-1)!;
    const address = 'fixtures ' + show.fixtures.length;
    show.wallScore!.mapping = [{ id: panel.id, uv: [0.25, 0.5, 0.5, 0, 0, 1] }];
    const moved = buildPlan(show, pos, address + ' position 30 20 80').show;
    expect(moved.fixtures.at(-1)!.x).toBe(0.3);
    moved.fixtures.at(-1)!.enabled = false;
    expect(() => guardWall(show, moved)).not.toThrow();
    expect(() => buildPlan(show, pos, address + ' remove')).toThrow(/locked video wall/);
    expect(() => buildPlan(show, pos, address + ' swap rivale-42')).toThrow(/locked video wall/);
    const dormant = { ...show, fixtures: show.fixtures.slice(0, -1) };
    expect(() => guardWall(dormant, show)).toThrow(/locked video wall/);
  });

  it('attaches a detached copy of the automatic score, reviews the real shot and leaves fixture programming alone', () => {
    const s = night();
    const p = buildPlan(
      s,
      pos,
      'wall 3 look crown colors teal amber gain 78 speed 120 response 92 detail 45 reverse transition cut',
    );
    const { wallScore, ...rest } = p.show;
    expect(rest).toEqual(s);
    expect(s.wallScore).toBeUndefined();
    expect(wallScore!.music).toBe(recordingHash);
    const shots = wallScore!.score.scenes;
    const { time } = shots[2];
    expect(shots[2]).toMatchObject({
      look: 15,
      ink: '#02d2bc',
      flare: '#ff970f',
      gain: 78,
      speed: 120,
      detail: 45,
      amount: 92,
      reverse: true,
      transition: 'cut',
    });
    expect(shots.filter((_, i) => i !== 2)).toEqual(wallSource(s)!.scenes.filter((_, i) => i !== 2));
    expect(p.position.cue).toBe(cueAt(s.cues, time + 0.85));
    expect(p.steps[0].previewTime).toBeCloseTo(time + 0.85);
    expect(p.changes.map((c) => c.type)).toEqual(['show', 'wall']);
    expect(p.changes[1].fields).toContainEqual({
      label: 'Fade out of shot 2',
      before: '500 ms',
      after: '0 ms',
    });
    expect(p.changes[1].fields).toContainEqual({ label: 'Generator', before: 'Vault', after: 'Crown' });
    expect(wallFrame(shots, time + 0.85).look).toBe(15);
    expect(validateShow(JSON.parse(JSON.stringify(p.show))).wallScore).toEqual(wallScore);
    expect(() => buildPlan(p.show, pos, 'wall 3 look crown')).toThrow(UnchangedPlan);
  });

  it('works on a custom recording, preserves all source fields and discloses a muted attachment', () => {
    const show = stored();
    show.beatSha256 = show.wallScore!.music = 'a'.repeat(64);
    const before = structuredClone(show.wallScore!.score);
    const plan = buildPlan(show, pos, 'wall 2-4 motion 23% gain 80%\ncue 2 fade 1.5');
    for (const shot of before.scenes.slice(1, 4)) Object.assign(shot, { speed: 23, gain: 80 });
    expect(plan.show.wallScore!.score).toEqual(before);
    expect(plan.steps[0].detail).toMatch(/offline media/);
    expect(plan.show.cues[1].fade).toBe(1.5);
    const detached = buildPlan(show, pos, 'duration 200');
    expect(detached.changes[0].fields).toContainEqual({
      label: 'Wall score',
      before: 'Saved · 9 shots',
      after: 'Detached · 9 shots',
    });
    expect(projectWall(detached.show)).toBeUndefined();
    expect(() => buildPlan(detached.show, pos, 'wall 2 look vault')).toThrow(/different recording/);
    show.beatSha256 = recordingHash;
    expect(wallSource(show)).toBeUndefined();
    expect(() => buildPlan(show, pos, 'wall 1 gain 64')).toThrow(/different recording/);
    expect(() => buildPlan(createShow('strip120'), pos, 'wall 2 look silk')).toThrow(/matching wall score/);
  });

  it('protects pinned image, fade and association on every step including combined plans and fail-closed ranges', () => {
    const initial = stored();
    const s = buildPlan(initial, pos, 'wall 2 pin').show;
    const old = structuredClone(s);
    for (const line of [
      'wall 2 look eclipse',
      'wall 3 transition cut',
      'wall 3 look arcade',
      'wall 2 unpin\nwall 2 gain 80',
      'start arena',
      'duration 240',
      'retime 240',
    ])
      expect(() => buildPlan(s, pos, line)).toThrow(/pinned|unpin/i);
    expect(() => buildPlan(initial, pos, 'wall 2 pin\nwall 2 look silk')).toThrow(/pinned/);
    expect(() => wallCommand(s, 0, 'wall 1-3 gain 43')).toThrow(/pinned/);
    const after = buildPlan(s, pos, 'wall 3 look crown\nrescore nocturne').show;
    expect(after.wallScore!.score.scenes[1]).toEqual(s.wallScore!.score.scenes[1]);
    expect(s).toEqual(old);
  });

  it('gives local language exact, editable addresses, with useful recipes on the same command path', () => {
    const show = stored();
    expect(wallPhrase(show, 3, 'Set wall shot 3 to Crown')).toBe('wall 3 look crown');
    expect(wallPhrase(show, 3, 'Make the video wall at the first drop teal and amber')).toBe(
      'wall 3 colors teal amber',
    );
    expect(wallPhrase(show, 0, 'Video wall, second drop, gold dust, detail 40%')).toBe(
      'wall 4 look gold-dust detail 40%',
    );
    expect(wallPhrase(show, 0, 'Wall shot 2 fade to hit')).toBe('wall 2 transition hit');
    expect(wallPhrase(show, 0, 'Wall shot 2 gain 42 speed 90')).toBe('wall 2 gain 42 speed 90');
    expect(wallPhrase(show, 0, 'Set the video wall on the last drop to Silk')).toBe('wall 7 look silk');
    expect(wallPhrase(show, 0, 'Make wall shots 2 through 4 reverse with cyan and ice')).toBe(
      'wall 2-4 reverse colors cyan ice',
    );
    expect(wallPhrase(show, 0, 'Crown, teal and amber, gain 75', 4)).toBe(
      'wall 5 look crown colors teal amber gain 75',
    );
    expect(wallPhrase(show, 0, 'Give the first drop a rose palette')).toBeUndefined();
    expect(wantsWall('Add a wall then align it to the back')).toBe(false);
    expect(wantsWall('First drop wall orbit ember speed 50')).toBe(false);
    expect(() => wallPhrase(show, 0, 'Make the video wall on the drop purple')).toThrow(/first drop/);
    expect(() => wallPhrase(show, 0, 'Set wall shot 3 to Crown and then delete the show')).toThrow();
    for (const [, script] of assistantExamples(show, pos)['Video wall']!)
      expect(buildPlan(show, pos, script).changes.some((c) => c.type === 'wall')).toBe(true);
  });

  it('does not let malformed or unrelated commands alter the score', () => {
    const show = stored();
    for (const item of [
      '0 pin',
      '01 pin',
      '10 pin',
      '1-0 pin',
      '2',
      '2 unpin',
      '2 laser tunnel',
      '2 flash 0',
      '2 gain -1',
      '2 gain 101',
      '2 gain 55 gain 88',
      '2 speed 201',
      '2 gain 50deg',
      '2 colors __proto__ cyan',
      '2 colors #fff blue',
      '2 colors navy',
      '2 look tunnel',
      '2 transition dissolve',
      '2 reverse forward',
    ])
      expect(() => buildPlan(show, pos, 'wall ' + item)).toThrow();
    expect(buildPlan(show, pos, 'cue 2 fade 1.5').show.wallScore).toEqual(show.wallScore);
  });

  it('permits a fade to a hit after a pin while protecting the trailing edge and signal attachment', () => {
    const show = buildPlan(stored(), pos, 'wall 1 pin').show;
    const source = projectWall(show)!;
    const next = projectWall(buildPlan(show, pos, 'wall 2 transition hit').show)!;
    const t = next.scenes[1].time;
    expect(wallFrame(source.scenes, t - 0.1)).toEqual(wallFrame(next.scenes, t - 0.1));
    expect(wallFrame(source.scenes, t).gain).toBe(0);
    expect(wallFrame(next.scenes, t).gain).toBe(next.scenes[1].gain);
    expect(() => buildPlan(night(), pos, 'wall 3 pin\nduration 220')).toThrow(/detached/);
  });
});

describe('Bounded wall directions', () => {
  it('keeps cabinet locks private and intact through direction, shot edits and a lighting rescore', async () => {
    const show = stored();
    show.wallScore!.mapping = [{ id: 'private-panel', uv: [0.2, 0.5, 0.4, 0, 0, 1] }];
    const before = structuredClone(show.wallScore);
    const request = local({ shots: [decision] });
    const prompt = 'Video wall shot 3';
    const suggest = () => suggestWall(show, 0, prompt, new AbortController().signal);
    const line = await suggest();
    expect(JSON.stringify(request.mock.calls)).not.toContain('private-panel');
    const next = buildPlan(show, pos, line + '\nwall 3 gain 68\nrescore nocturne').show;
    expect(projectWall(next)!.scenes[2].gain).toBe(68);
    expect(next.wallScore!.mapping).toEqual(before!.mapping);
    expect(next.wallScore!.mapping).not.toBe(show.wallScore!.mapping);
    expect(show.wallScore).toEqual(before);
    expect(() => buildPlan(show, pos, 'start arena')).toThrow(/locked video wall/);
    expect(() => buildPlan(show, pos, 'duration 240')).toThrow(/locked video wall/);
    const pending = suggest();
    show.wallScore!.mapping[0].uv[0] += 0.1;
    await expect(pending).rejects.toThrow(/changed/);
  });

  it('retains direct opening, ending and drop intentions even if the model drifts, without retargeting a pin', async () => {
    const show = buildPlan(stored(), pos, 'wall 1 pin').show;
    local({ shots: Array(8).fill({ ...decision, transition: 'hit' }) });
    const steps = await suggestWall(
      show,
      0,
      'Video wall for the whole song. Start with gold. Blue Vault architecture on the drops, then a gold horizon at the end.',
      new AbortController().signal,
    );
    const next = projectWall(buildPlan(show, pos, steps).show)!.scenes;
    expect(next[0]).toEqual(projectWall(show)!.scenes[0]);
    expect(next[1]).toMatchObject({ look: 15, ink: '#465b87', transition: 'hit' });
    for (const i of [2, 3, 6])
      expect(next[i]).toMatchObject({ look: 13, ink: '#2849ff', transition: 'hit' });
    expect(next[8]).toMatchObject({ look: 12, ink: '#cc5310', transition: 'hit' });
  });
  it('rehearses all 512 cuts in order through bounded requests without releasing hand edits', async () => {
    const show = stored();
    const scenes = projectWall(show)!.scenes;
    const raw = scenes[0];
    scenes.splice(
      0,
      scenes.length,
      ...Array.from({ length: 512 }, (_, i) => ({ ...raw, time: i * 0.25, pinned: i === 24 })),
    );
    const snapshot = JSON.stringify(show);
    const prompt = 'Video wall for the entire song';
    expect(wallRequestCount(show, 0, prompt)).toBe(22);
    const groups: number[] = [];
    local({});
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_: string, init: RequestInit) => {
        const { context } = JSON.parse(String(init.body));
        const { shots, sequence, previous } = JSON.parse(context.split('\n')[1]);
        expect(context.length).toBeLessThan(6000);
        expect(sequence).toEqual([groups.length * 24, 511]);
        if (groups.length) expect(previous).toEqual(['Crown', '#465b87', '#f4f9ff', 80, 125]);
        if (groups.length === 1) expect(shots[0][0]).toBe(26);
        groups.push(shots.length);
        return Response.json({ shots: shots.map(() => decision) });
      }),
    );
    const signal = new AbortController().signal;
    const progress = vi.fn();
    await expect(suggestWall(show, 0, prompt, signal)).rejects.toThrow(/24/);
    const result = await suggestWallTrack(show, 0, prompt, signal, undefined, progress);
    expect(groups).toEqual([...Array(21).fill(24), 7]);
    expect(progress).toHaveBeenLastCalledWith(22, 22);
    expect(result.split('\n')).toHaveLength(511);
    expect(result).not.toMatch(/^wall 25 /m);
    expect(result).toMatch(/^wall 512 /m);
    expect(JSON.stringify(show)).toEqual(snapshot);
  });

  it('abandons earlier model choices if another batch fails or the request is cancelled', async () => {
    const show = stored();
    const scenes = projectWall(show)!.scenes;
    scenes.splice(0, scenes.length, ...Array.from({ length: 25 }, (_, i) => ({ ...scenes[0], time: i })));
    const snapshot = JSON.stringify(show);
    const prompt = 'Video wall for all shots';
    const controller = new AbortController();
    const request = local({ shots: Array(24).fill(decision) });
    await expect(suggestWallTrack(show, 0, prompt, controller.signal)).rejects.toThrow(/treatment/);
    expect(request).toHaveBeenCalledTimes(2);
    await expect(
      suggestWallTrack(show, 0, prompt, controller.signal, undefined, (done) => {
        if (done) controller.abort();
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(request).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(show)).toEqual(snapshot);
  });

  it('includes measured analysis, avoids private names, compiles only model choices and allows a hand adjustment', async () => {
    const show = stored();
    show.wallScore!.score.scenes[2].name = 'Private clip name';
    show.cues[6].notes = 'Confidential stage manager instruction';
    const brief = 'Make the video wall at the first drop a silver crown.';
    const context = planContext(show, pos, '', brief);
    expect(context).toMatch(/^Wall shots v1/);
    expect(context).not.toMatch(/Private|Confidential|Nightfall/);
    expect(context).not.toContain(recordingHash);
    const input = JSON.parse(context.split('\n')[1]).shots;
    expect(input).toHaveLength(1);
    expect(input[0].slice(0, 5)).toEqual([3, 30205, 29996, 'drop', 'Vault']);
    expect(input[0].at(-1)).toHaveLength(4);
    const request = local({ shots: [decision] });
    const line = await suggestPlan(brief, show, pos, '', new AbortController().signal);
    expect(line).toBe('wall 3 look crown colors #465b87 #f4f9ff gain 80 speed 125 transition cut');
    expect(request).toHaveBeenCalledTimes(1);
    const next = buildPlan(show, pos, line + '\nwall 3 gain 55 pin').show;
    expect(projectWall(next)!.scenes[2]).toMatchObject({
      gain: 55,
      pinned: true,
      slot: 4,
      laser: 'off',
      power: 36,
    });
    expect(projectWall(show)!.scenes[2].pinned).toBeUndefined();
  });

  it('holds pinned boundaries, omits pins in a broad pass and uses the prior exact shot for follow-ups', async () => {
    const show = buildPlan(stored(), pos, 'wall 2 pin').show;
    const controller = new AbortController();
    const call = local({ shots: [decision, decision] });
    await expect(suggestWall(show, 0, 'wall shot 2', controller.signal)).rejects.toThrow(/pinned/);
    expect(call).not.toHaveBeenCalled();
    const steps = await suggestWall(show, 0, 'wall shots 1-3', controller.signal);
    expect(steps.split('\n')).toHaveLength(2);
    expect(steps.split('\n')[1]).toMatch(/^wall 3 /);
    expect(steps.split('\n')[1]).not.toContain('transition');
    expect(projectWall(buildPlan(show, pos, steps).show)!.scenes[1]).toEqual(projectWall(show)!.scenes[1]);
    local({ shots: [decision] });
    const prior = 'wall 7 gain 22';
    const result = await suggestPlan('Make it brighter', show, pos, prior, controller.signal);
    expect(result).toMatch(/^wall 7 gain 22\nwall 7 /);
    expect(await suggestWall(show, 0, 'rework this one', controller.signal, 6)).toMatch(/^wall 7 /);
  });

  it('rejects untrusted output, overbroad and stale requests including commands where choices should be', async () => {
    const show = stored();
    const run = () => suggestWall(show, 0, 'wall shot 3', new AbortController().signal);
    for (const response of [
      {},
      { shots: [] },
      { commands: ['start blank'] },
      { shots: [decision], extras: [] },
      ...[
        { gain: true },
        { speed: 250 },
        { slot: 1 },
        { transition: 'pulse' },
        { look: 'Blades\nmaster 70%' },
        { palette: 'theatre' },
        { flash: 7 },
        { pinned: false },
      ].map((patch) => ({ shots: [{ ...decision, ...patch }] })),
    ]) {
      local(response);
      await expect(run()).rejects.toThrow(/wall/);
    }
    local({ shots: [decision] });
    const pending = run();
    show.wallScore!.score.scenes[2].gain = 0;
    await expect(pending).rejects.toThrow(/changed/);
    const abort = new AbortController();
    abort.abort();
    await expect(suggestWall(show, 0, 'wall shot 3', abort.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});
