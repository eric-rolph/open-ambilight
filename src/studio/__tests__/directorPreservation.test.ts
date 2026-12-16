import { afterEach, expect, it, vi } from 'vitest';
import { StudioAudio } from '../audio';
import { Director } from '../director';
import * as requests from '../directorRequest';
import * as scan from '../songScan';
import * as music from '../arcMusic';
import * as connections from '../modelConnection';
import { moment } from '../listen';
import { builtIn, initialDirection } from '../score';
import { createShow } from '../presets';
import { neutralArc } from '../arcLook';
import { setKept } from '../programFields';
import { assertProgramKept } from '../programming';
import { fitToTrack, validateShow } from '../model';
import { productionNightfall } from '../nightfallRig';

type Batch = {
  task: 'arc';
  targets: number[];
  cues: Array<{ n: number; locked: boolean; level: number }>;
};
function score() {
  const concept = builtIn('prism');
  for (const look of concept.looks) look.lead = 'center';
  return { ...concept, model: 'local' };
}
function reply(batch: Batch) {
  return { title: 'Night', story: 'Hold the chorus.', looks: batch.targets.map(n => ({
    ...neutralArc(), n, level: 74, reason: 'New section ' + n,
  })) };
}
const sessions: Director[] = [];
let uid = 0;
afterEach(() => {
  for (const d of sessions.splice(0)) {
    d.dispose();
    d.audio.dispose();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function local() {
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
  const audio = new StudioAudio();
  audio.playing = false;
  audio.title = 'Track ' + ++uid;
  return audio;
}
function recording() {
  const audio = local();
  audio.source = 'file';
  const show = createShow('strip120');
  const map: scan.SongMap = {
    bpm: 125, duration: show.duration, offset: 0,
    moments: show.cues.map((cue, i) => moment(i ? 'groove' : 'intro', cue.time, 'Part ' + i)),
  };
  show.cues[0].arc = { ...neutralArc(), level: 12, locked: true };
  show.cues[1].arc = { ...neutralArc(), level: 37 };
  setKept(show.cues[1], 'arc.level', true);
  const layer = show.cues[1].layers[0];
  layer.level = .21;
  setKept(layer, 'level', true);
  vi.spyOn(audio, 'fileBuffer', 'get').mockReturnValue({ duration: show.duration } as AudioBuffer);
  vi.spyOn(scan, 'scanTrack').mockResolvedValue(map);
  vi.spyOn(music, 'scanArc').mockResolvedValue(map.moments.map(() => ({
    energy: 70, bass: 80, air: 30, attacks: 55, tone: 44, rise: 11, reason: 'Attacks',
  })));
  const batches: Batch[] = [];
  const model = vi.spyOn(requests, 'localRequest').mockImplementation(async (_route, body) => {
    if (!('task' in body)) return score();
    const batch = body as Batch;
    batches.push(batch);
    return reply(batch);
  });
  const d = new Director(audio, show, () => {});
  sessions.push(d);
  return { d, batches, model, show };
}
async function ready(d: Director) {
  await vi.waitFor(() => expect(d.ready && !d.pending).toBe(true), { interval: 5 });
}
it('gives every retry the original locked cue and protected arc fields as context only', async () => {
  const { d, batches, show } = recording();
  const original = structuredClone(show);
  await ready(d);
  await d.design(true);
  expect(d.problem).toBe('');
  expect(batches).toHaveLength(2);
  for (const batch of batches) {
    expect(batch.targets).not.toContain(1);
    expect(batch.cues[0]).toMatchObject({ locked: true, level: 12 });
    expect(batch.cues[1]).toMatchObject({ locked: false, level: 37 });
  }
  const candidate = d.snapshot;
  assertProgramKept(original.cues, candidate.cues, show.duration, candidate.duration);
  expect(candidate.cues[0]).toEqual(original.cues[0]);
  expect(candidate.cues[1].layers.find(l => l.id === original.cues[1].layers[0].id)?.level).toBe(.21);
  expect(candidate.cues[1].arc?.level).toBe(37);
  expect(candidate.cues[2].arc?.level).toBe(74);
  expect(validateShow({ ...show, ...candidate })).toBeTruthy();
  expect(show).toEqual(original);
});
it.each(['brief', 'program', 'rig', 'connection', 'tempo'] as const)(
  'rejects a delayed cue batch after a %s change, preserving the previous complete draft',
  async (kind) => {
    const { d, model, show } = recording();
    await ready(d);
    const before = d.snapshot;
    let finish!: () => void;
    model.mockResolvedValueOnce(score()).mockImplementationOnce((_route, body) =>
      new Promise(resolve => {
        finish = () => resolve({ ...reply(body as Batch), story: 'Late response' });
      }),
    );
    const request = d.design(true);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'), { interval: 5 });
    if (kind === 'brief') d.brief = 'Replace the accents with silence.';
    if (kind === 'program') show.cues[1].layers[0].level = .18;
    if (kind === 'rig') show.fixtures[0].enabled = false;
    if (kind === 'tempo') d.audio.setBpm(83);
    if (kind === 'connection')
      vi.spyOn(connections, 'session').mockReturnValue({ route: 'changed', choices: [] });
    finish();
    await request;
    expect(d.pending).toBe(false);
    expect(d.problem).toMatch(/changed/i);
    expect(d.arcStory).toBe('Hold the chorus.');
    expect(d.snapshot).toEqual(before);
  },
);
it('rejects an outdated section concept and reconsults the model when the beat grid changes', async () => {
  const { d, model } = recording();
  await ready(d);
  d.direction.articulation = 'sections';
  d.styleChanged();
  const previous = d.snapshot;
  let finish!: () => void;
  model.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(score()); }));
  const pending = d.design(true);
  d.brief = 'Keep the first verse unlit';
  finish();
  await pending;
  expect(d.problem).toMatch(/changed/i);
  expect(d.snapshot).toEqual(previous);
  await d.design();
  const count = model.mock.calls.length;
  await d.design();
  expect(model).toHaveBeenCalledTimes(count);
  d.audio.setBpm(109);
  await d.design();
  expect(model).toHaveBeenCalledTimes(count + 1);
  expect(model.mock.calls.at(-1)![1]).toMatchObject({ bpm: 109 });
});
it('accepts natural changes in a live source while the model is working', async () => {
  const audio = local();
  audio.source = 'system';
  const d = new Director(audio, createShow('strip120'), vi.fn(), {
    automatic: true, brief: 'Separate each hit', variation: 0, direction: { ...initialDirection },
  });
  sessions.push(d);
  d.trigger('intro', false);
  let finish!: () => void;
  vi.spyOn(requests, 'localRequest').mockImplementationOnce(() =>
    new Promise(resolve => { finish = () => resolve(score()); }));
  const pending = d.design(true);
  d.seconds = 13;
  d.trigger('drop', false);
  d.listener.bpm = 156;
  finish();
  await pending;
  expect(d.problem).toBe('');
  expect(d.concept.model).toBe('local');
  expect(d.active.scene).toBe('drop');
});

it('rechecks Nightfall demo eligibility after a single protected wheel edit', async () => {
  const show = productionNightfall();
  delete show.beatSha256;
  fitToTrack(show, 112);
  const audio = local();
  await audio.standby('clock', show.duration, show.bpm, 0);
  const d = new Director(audio, show, () => {});
  sessions.push(d);
  expect(d.freshWheels).toBe(true);
  expect(d.snapshot.cues.some(c => c.tracking)).toBe(false);
  const wheel = show.cues[0].tracking![show.fixtures[0].id].fixedGobo!;
  wheel.protected = true;
  expect(d.freshWheels).toBe(false);
  d.rebuild();
  const next = d.snapshot;
  expect(next.cues[0].tracking).toEqual(show.cues[0].tracking);
  assertProgramKept(show.cues, next.cues, show.duration, next.duration);
});

it('rejects a stale cue scan before starting any model batch', async () => {
  const { d, batches } = recording();
  let finish!: () => void;
  vi.mocked(music.scanArc).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve([]);
  }));
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'), { interval: 5 });
  d.direction.contrast = .33;
  d.rebuild();
  const before = d.snapshot;
  finish();
  await ready(d);
  expect(d.problem).toMatch(/changed/i);
  expect(batches).toEqual([]);
  expect(d.snapshot).toEqual(before);
});
