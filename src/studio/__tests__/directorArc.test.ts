import { afterEach, describe, it, expect, vi } from 'vitest';
import { Director } from '../director';
import { StudioAudio } from '../audio';
import * as request from '../directorRequest';
import * as connections from '../modelConnection';
import * as scan from '../songScan';
import * as music from '../arcMusic';
import { moment } from '../listen';
import { builtIn, initialDirection, type Direction } from '../score';
import { createShow } from '../presets';
import { validateShow } from '../model';
import type { ArcLook } from '../arcLook';

// Keep the Director, phrase orchestration, AI batching, validation and history
// real. Only the recording, worker results and local model transport are fakes.
type Batch = {
  task: 'arc';
  style: string;
  brief: string;
  bpm: number;
  duration: number;
  targets: number[];
  cues: Array<{ n: number; start: number; end: number; energy: number; bass: number; repeat?: number }>;
};
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function look(n: number): ArcLook {
  return {
    level: 40 + n,
    motion: 64,
    width: 88,
    palette: n === 2 ? 'rainbow' : 'orchid',
    shape: 'echo',
    reason: 'Model cue ' + n,
  };
}
function answer(batch: Batch) {
  return {
    title: 'Skyline',
    story: 'Bring back the opening motif on the second drop.',
    looks: batch.targets.map((n) => ({ n, ...look(n) })),
  };
}
type Reply = ReturnType<typeof answer>;
type Options = {
  direction?: Partial<Direction>;
  brief?: string;
  hosted?: boolean;
  reply?: (batch: Batch, signal: AbortSignal) => Promise<Reply> | Reply;
};
const directors: Director[] = [];
let sequence = 0;
afterEach(() => {
  for (const d of directors.splice(0)) {
    d.dispose();
    d.audio.dispose();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function file(options: Options = {}) {
  vi.stubGlobal('location', {
    origin: options.hosted ? 'https://example.github.io' : 'http://127.0.0.1:5191',
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw Error('Unexpected network access');
    }),
  );
  const audio = new StudioAudio();
  audio.source = 'file';
  // Production caches concepts by track identity. Give each test its own file.
  audio.title = 'Director file ' + ++sequence;
  audio.playing = false;
  vi.spyOn(audio, 'seek').mockImplementation(() => {});
  const scenes: scan.Scene[] = [
    'intro',
    'groove',
    'build',
    'drop',
    'breakdown',
    'build',
    'suspense',
    'drop',
    'groove',
    'build',
    'breakdown',
    'groove',
    'build',
    'suspense',
    'drop',
    'groove',
    'finale',
    'outro',
  ];
  const map: scan.SongMap = {
    bpm: 144,
    duration: 36,
    offset: 0.125,
    moments: scenes.map((scene, i) => moment(scene, i * 2, 'Phrase ' + i)),
  };
  const buffer = {
    duration: map.duration,
    sampleRate: 48000,
    length: map.duration * 48000,
    numberOfChannels: 2,
  } as AudioBuffer;
  vi.spyOn(audio, 'fileBuffer', 'get').mockReturnValue(buffer);
  vi.spyOn(audio, 'duration', 'get').mockReturnValue(map.duration);
  vi.spyOn(scan, 'scanTrack').mockResolvedValue(map);
  const readings = vi.spyOn(music, 'scanArc').mockImplementation(async (_buffer, s) =>
    s.cues.map((_, i) => ({
      energy: 12 + i,
      bass: 90 - i,
      attacks: 55,
      tone: 38,
      rise: 10,
      air: 33,
      reason: 'Synthetic attack',
      ...(i === 7 ? { repeat: 3 } : {}),
    })),
  );
  const batches: Batch[] = [];
  const model = vi.spyOn(request, 'localRequest').mockImplementation(async (_route, body, signal) => {
    if (!('task' in body)) return stripScore('velvet', 'test-model');
    if (body.task !== 'arc') throw Error('Unexpected model task');
    const batch = body as Batch;
    batches.push(batch);
    return options.reply ? options.reply(batch, signal) : answer(batch);
  });
  const d = new Director(audio, createShow('strip120'), vi.fn(), {
    direction: { ...initialDirection, ...options.direction },
    automatic: true,
    variation: 0,
    brief: options.brief ?? 'Open on the snare.',
  });
  directors.push(d);
  return { d, model, batches, readings, map, buffer };
}
function stripScore(style: Parameters<typeof builtIn>[0], model: string) {
  const score = builtIn(style);
  for (const look of score.looks) look.lead = 'center';
  return { ...score, model };
}
const waitUntil = (ready: () => boolean) =>
  vi.waitFor(() => expect(ready()).toBe(true), { interval: 5, timeout: 2000 });
const idle = (d: Director) => waitUntil(() => d.ready && !d.pending);
const looks = (d: Director) => d.cues.map((c) => c.arc);
const settle = () => new Promise<void>((done) => setTimeout(done, 0));

describe('Automatic local recording direction', () => {
  it('rejects leads outside the active rig before replacing a complete score or requesting arc decisions', async () => {
    const { d, batches, model } = file();
    await idle(d);
    expect(d.groupCount).toBe(1);
    const before = d.snapshot, concept = structuredClone(d.concept), count = batches.length;
    const invalid = stripScore('ice', 'wrong-rig');
    invalid.looks[4].lead = 'truss';
    model.mockResolvedValueOnce(invalid);
    await d.design(true);
    expect(d.problem).toMatch(/Drop.*unavailable lead group.*truss/);
    expect(d.snapshot).toEqual(before);
    expect(d.concept).toEqual(concept);
    expect(batches).toHaveLength(count);
  });
  it('reconsults a selected model on a track cached with the default connection', async () => {
    const { d, model } = file({ direction: { quality: 'quick' } });
    await idle(d);
    const count = () => model.mock.calls.filter(([, body]) => !('task' in body)).length;
    expect(count()).toBe(1);
    vi.spyOn(connections, 'session').mockReturnValue({
      route: 'new-session', choices: [{ provider: 'lmstudio', model: 'chosen', local: true }],
    });
    await d.design();
    await d.design();
    expect(count()).toBe(3);
  });
  it('uses measured cue evidence and publishes the full score only after both model batches validate', async () => {
    const last = pending<Reply>();
    const { d, batches, model, readings, map, buffer } = file({
      direction: { quality: 'deep', style: 'lagoon' },
      reply: (b) => (b.targets[0] === 17 ? last.promise : answer(b)),
    });
    await waitUntil(() => batches.length === 2);
    expect(d.ready).toBe(true);
    expect(d.pending).toBe(true);
    expect(d.canStop).toBe(true);
    expect(d.scoringFile).toBe(true);
    expect(model.mock.calls[0][1]).toMatchObject({
      deep: true,
      live: false,
      bpm: 144,
      brief: 'Open on the snare.',
    });
    expect(readings).toHaveBeenCalledOnce();
    expect(readings.mock.calls[0][0]).toBe(buffer);
    expect(readings.mock.calls[0][1]).toMatchObject({ duration: 36, bpm: 144, beatOffset: 0.125 });
    expect(batches.map((b) => b.targets.length)).toEqual([16, 2]);
    expect(batches.flatMap((b) => b.targets)).toEqual(map.moments.map((_, i) => i + 1));
    expect(batches[0]).toMatchObject({ style: 'tide', brief: 'Open on the snare.', duration: 36, bpm: 144 });
    expect(batches[0].cues.find((c) => c.n === 8)).toMatchObject({
      start: 14,
      end: 16,
      energy: 19,
      bass: 83,
      repeat: 4,
    });
    expect(d.arcStory).toBe('');
    expect(looks(d).every((a) => a?.palette === 'source')).toBe(true);
    last.resolve(answer(batches[1]));
    await idle(d);
    expect(d.problem).toBe('');
    expect(d.arcStory).toBe(answer(batches[0]).story);
    expect(looks(d)).toEqual(map.moments.map((_, i) => look(i + 1)));
    expect(d.cues.map((c) => c.time)).toEqual(map.moments.map((m) => m.time));
    expect(d.cue).toBe(d.cues[0]);
    const snapshot = d.snapshot;
    expect(validateShow({ ...d.show, ...snapshot, bpm: d.bpm })).toBeTruthy();
    snapshot.cues[0].arc!.level = 0;
    expect(d.cue.arc).toEqual(look(1));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('allows explicit harmony and rainbow overrides without losing the model choices on rebuild', async () => {
    const { d, model } = file();
    await idle(d);
    const scored = structuredClone(looks(d));
    expect(scored[1]).toEqual(look(2));
    const original = structuredClone(d.cues);
    d.direction.rule = 'arc';
    d.rebuild();
    expect(d.cues.map(c => c.time)).toEqual(original.map(c => c.time));
    expect(d.cues.map(c => c.layers)).not.toEqual(original.map(c => c.layers));
    expect(looks(d).every(a => a?.palette === 'source')).toBe(true);
    d.direction.rule = 'auto';
    d.rebuild();
    expect(d.cues).toEqual(original);
    d.direction.rule = 'triad';
    d.rebuild();
    expect(looks(d).every((a) => a?.palette === 'source' && a.reason === undefined)).toBe(true);
    expect(d.cues[1].arc).toMatchObject({ level: 42, motion: 64, shape: 'echo' });
    d.direction.rule = 'auto';
    d.direction.rainbow = 'none';
    d.rebuild();
    expect(d.cues[1].arc?.palette).toBe('source');
    expect(d.cues[3].arc).toEqual(look(4));
    expect(d.cues.every((c) => c.layers.every((l) => l.effect !== 'rainbow'))).toBe(true);
    d.direction.rainbow = 'finale';
    d.rebuild();
    expect(d.cues[3].arc).toEqual(look(4));
    expect(d.cues[16].arc?.palette).toBe('source');
    d.direction.rainbow = 'peaks';
    d.rebuild();
    expect(d.cues[3].arc?.palette).toBe('source');
    expect(d.cues[3].layers.some((l) => l.effect === 'rainbow')).toBe(true);
    expect(d.cues[0].arc).toEqual(look(1));
    d.direction.rainbow = 'story';
    d.rebuild();
    expect(looks(d)).toEqual(scored);
    expect(model).toHaveBeenCalledTimes(3);
  });

  it('keeps decisions on their original moments through hold, seek and a manual cue insertion', async () => {
    const { d } = file();
    await idle(d);
    d.seek(3);
    expect(d.cue.arc).toEqual(look(4));
    d.trigger('intro');
    expect(d.pinned).toBe(true);
    expect(d.cue.arc?.palette).toBe('source');
    d.toggleHold();
    expect(d.cue.arc).toEqual(look(4));
    const previousIds = d.cues.map(c => c.id);
    d.seconds = 7;
    d.trigger('breakdown', false);
    const added = d.cues.findIndex((c) => c.time === 7);
    expect(added).toBe(4);
    expect(previousIds).not.toContain(d.cues[added].id);
    expect(d.cues.filter((_, i) => i !== added).map(c => c.id)).toEqual(previousIds);
    expect(d.cues[added].arc?.palette).toBe('source');
    expect(d.cues[added + 1]).toMatchObject({ time: 8, arc: look(5) });
    d.rebuild();
    expect(d.cues.at(-1)?.arc).toEqual(look(18));
  });

  it('retains all section looks on an invalid final batch of the first automatic pass', async () => {
    const { d, batches } = file({
      reply: (b) => (b.targets[0] === 17 ? { ...answer(b), looks: [] } : answer(b)),
    });
    await idle(d);
    expect(batches).toHaveLength(2);
    expect(d.concept.model).toBe('test-model');
    expect(d.problem).toMatch(/section/i);
    expect(d.arcStory).toBe('');
    expect(looks(d).every((a) => a?.palette === 'source')).toBe(true);
  });
  it('cancels a pending batch on a manual marker and ignores the late response', async () => {
    const gate = pending<Reply>();
    const { d, batches, model } = file({ reply: () => gate.promise });
    await waitUntil(() => batches.length === 1);
    d.seconds = 7;
    d.trigger('drop', false);
    const kept = d.snapshot;
    expect(kept.cues.some((c) => c.time === 7)).toBe(true);
    expect(model.mock.calls.at(-1)![2].aborted).toBe(true);
    expect(d.pending).toBe(false);
    gate.resolve(answer(batches[0]));
    await settle();
    expect(batches).toHaveLength(1);
    expect(d.snapshot).toEqual(kept);
  });
  it.each(['stop', 'failure'] as const)(
    'keeps the last complete concept and arc on regeneration %s',
    async (cancel) => {
      const gate = pending<Reply>();
      let fresh = false;
      const { d, batches, model, readings } = file({
        reply: (b) => (fresh && b.targets[0] === 17 ? gate.promise : answer(b)),
      });
      await idle(d);
      const before = d.snapshot,
        story = d.arcStory,
        concept = structuredClone(d.concept);
      expect(before.cues[1].arc).toEqual(look(2));
      fresh = true;
      model.mockResolvedValueOnce(stripScore('ice', 'replacement'));
      const revision = d.design(true);
      await waitUntil(() => batches.length === 4);
      expect(readings).toHaveBeenCalledOnce();
      expect(d.canStop).toBe(true);
      expect(d.arcStory).toBe(story);
      expect(d.concept).toEqual(concept);
      expect(d.snapshot).toEqual(before);
      const response = answer(batches[3]);
      if (cancel === 'stop') {
        d.stopScoring();
        expect(d.pending).toBe(false);
        expect(model.mock.calls.at(-1)![2].aborted).toBe(true);
      } else response.looks[0].width = 101;
      gate.resolve(response);
      await revision;
      expect(d.problem).not.toBe('');
      expect(d.canStop).toBe(false);
      expect(d.pending).toBe(false);
      expect(d.arcStory).toBe(story);
      expect(d.concept).toEqual(concept);
      expect(d.snapshot).toEqual(before);
      d.rebuild();
      expect(looks(d)).toEqual(before.cues.map((c) => c.arc));
    },
  );
  it('publishes a replacement score and ignores an older response that arrives after it', async () => {
    const gate = pending<Reply>();
    let take = 0;
    const story = 'Close the beam on each snare hit.';
    const { d, batches, model, readings } = file({
      reply: (batch) => {
        if (take === 1) return gate.promise;
        const result = answer(batch);
        if (take === 2) {
          result.story = story;
          for (const a of result.looks) a.width = 35;
        }
        return result;
      },
    });
    await idle(d);
    take = 1;
    model.mockResolvedValueOnce(stripScore('ice', 'older'));
    const older = d.design(true);
    await waitUntil(() => batches.length === 3);
    const staleSignal = model.mock.calls.at(-1)![2];
    take = 2;
    model.mockResolvedValueOnce(stripScore('chrome', 'replacement'));
    await d.design(true);
    expect(staleSignal.aborted).toBe(true);
    expect(d.problem).toBe('');
    expect(d.arcStory).toBe(story);
    expect(d.concept.model).toBe('replacement');
    expect(looks(d)).toEqual(d.cues.map((_, i) => ({ ...look(i + 1), width: 35 })));
    expect(readings).toHaveBeenCalledOnce();
    const latest = d.snapshot;
    gate.resolve(answer(batches[2]));
    await older;
    expect(batches).toHaveLength(5);
    expect(d.pending).toBe(false);
    expect(d.problem).toBe('');
    expect(d.snapshot).toEqual(latest);
    expect(d.arcStory).toBe(story);
    d.rebuild();
    expect(looks(d)).toEqual(latest.cues.map((c) => c.arc));
  });
  it('discards delayed cue measurements when a style change switches to browser-only scoring', async () => {
    const gate = pending<music.ArcEvidence[]>();
    const { d, batches, readings } = file();
    readings.mockReturnValueOnce(gate.promise);
    await waitUntil(() => readings.mock.calls.length === 1);
    d.direction.quality = 'offline';
    d.styleChanged();
    const kept = d.snapshot;
    expect(readings.mock.calls[0][2].aborted).toBe(true);
    gate.resolve([]);
    await settle();
    expect(d.problem).toBe('');
    expect(d.pending).toBe(false);
    expect(d.scoringFile).toBe(false);
    expect(batches).toEqual([]);
    expect(d.snapshot).toEqual(kept);
  });
  it('uses only the concept request for section-only direction', async () => {
    const { d, model, readings } = file({ direction: { articulation: 'sections' } });
    await idle(d);
    expect(d.scoringFile).toBe(false);
    expect(model).toHaveBeenCalledOnce();
    expect(d.concept.model).toBe('test-model');
    expect(readings).not.toHaveBeenCalled();
    expect(d.arcStory).toBe('');
  });
  it('never reserves the local model from a hosted file session', async () => {
    const { d, model, readings } = file({ hosted: true });
    await idle(d);
    expect(d.scoringFile).toBe(false);
    expect(d.count).toBe(18);
    expect(d.direction.quality).toBe('offline');
    expect(model).not.toHaveBeenCalled();
    expect(readings).not.toHaveBeenCalled();
  });
});
