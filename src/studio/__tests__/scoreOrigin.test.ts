import { expect, it } from 'vitest';
import { exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { applyCueCommand } from '../cueCommands';
import { makeExecutor } from '../executorDesign';
import { serializeNative } from '../fixtureStorage';
import { History } from '../history';
import { fitToTrack, validateShow } from '../model';
import { createShow } from '../presets';
import { fieldKept, fieldSource } from '../programFields';
import { sceneNames, styles } from '../score';
import { validateScoreOrigin, type ScoreOrigin } from '../scoreOrigin';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { buildPlan } from '../showPlan';

const original: ScoreOrigin = {
  style: 'velvet',
  author: 'model',
  scene: 'breakdown',
  analysis: 'stems',
  from: 90.197685,
  to: 105.195845,
  section: 'Tour 3 · downstage/2',
};

it('accepts every generator token and historical cue IDs without assigning defaults to older shows', () => {
  const show = createShow();
  const saved = serializeNative(show);
  expect(serializeNative(validateShow(JSON.parse(saved)))).toBe(saved);
  expect(show.cues[0]).not.toHaveProperty('scoreOrigin');
  for (const style of Object.keys(styles) as ScoreOrigin['style'][])
    for (const scene of Object.keys(sceneNames) as ScoreOrigin['scene'][])
      validateScoreOrigin({ ...original, style, scene });
  show.cues[1].scoreOrigin = {
    ...original, author: 'local', analysis: 'mix', section: 'x'.repeat(128), from: 0, to: 86400,
  };
  fitToTrack(show, 60);
  const savedCue = validateShow(JSON.parse(serializeNative(show))).cues[1];
  expect(savedCue.scoreOrigin).toEqual(show.cues[1].scoreOrigin);
  expect(savedCue.scoreOrigin?.to).toBe(86400);
});

it('rejects missing, malformed or undeclared values, including provider and prompt data', () => {
  const show = createShow();
  const check = (value: unknown) => {
    show.cues[0].scoreOrigin = value as ScoreOrigin;
    expect(() => validateShow(show)).toThrow(/section score origin/);
  };
  for (const value of [null, false, '', 1, [], {}, Object.create(original)]) check(value);
  for (const key of Object.keys(original) as (keyof ScoreOrigin)[]) {
    const { [key]: _, ...partial } = original;
    check(partial);
  }
  for (const patch of [
    { style: 'keep' }, { style: '__proto__' }, { style: ['candy'] },
    { scene: 'constructor' }, { scene: ['drop'] }, { scene: 'unknown' },
    { author: 'assistant' }, { analysis: 'recording' }, { from: -1 }, { from: NaN },
    { from: null }, { from: '0' }, { to: original.from }, { to: original.from - 1 },
    { to: Infinity }, { to: 86400.1 }, { section: 1 }, { section: ' ' }, { section: '\t' },
    { section: 'cue\nname' }, { section: 'x'.repeat(129) }, { prompt: 'Dance' }, { model: 'abc' },
    { path: 'production.wav' }, { name: 'Production' }, { released: ['layers'] },
  ]) check({ ...original, ...patch });
});

it('survives undo, redo and invalid commit rollback without changing authorship or unlocking protected edits', () => {
  const history = new History(createShow());
  history.show.cues[0].layers[0].speed = 0.07;
  history.commit('operator');
  const before = structuredClone(history.show);
  history.show.cues[0].scoreOrigin = { ...original, author: 'operator', analysis: 'estimated' };
  history.commit('assistant');
  const after = structuredClone(history.show);
  expect(after).toEqual({
    ...before,
    cues: [{ ...before.cues[0], scoreOrigin: after.cues[0].scoreOrigin }, ...before.cues.slice(1)],
  });
  expect(fieldSource(after.cues[0].layers[0], 'speed')).toBe('operator');
  expect(fieldKept(after.cues[0].layers[0], 'speed')).toBe(true);
  expect(() => buildPlan(after, { cue: 0, layer: 0, fixture: -1 }, 'cue 1 layer 1 speed 2'))
    .toThrow(/protected.*speed/i);
  history.show.cues[0].scoreOrigin!.from = NaN;
  expect(() => history.commit()).toThrow(/section score origin/);
  expect(history.show).toEqual(after);
  history.move(false);
  expect(history.show).toEqual(before);
  history.move(true);
  expect(history.show).toEqual(after);
});

it('retains the historical section through duplication, cut, retiming, partial import and append', () => {
  const show = createShow();
  show.cues[1].scoreOrigin = { ...original, section: show.cues[1].id };
  const stamp = structuredClone(show.cues[1].scoreOrigin);
  applyCueCommand(show, 'cue 2 duplicate 0:25', 0, 0);
  applyCueCommand(show, 'insert cue at 0:20.125 Lights up', 0, 0);
  fitToTrack(show, 42);
  expect(show.cues.slice(1, 4).map(c => c.scoreOrigin)).toEqual([stamp, stamp, stamp]);
  expect(show.cues[2].scoreOrigin).not.toBe(show.cues[1].scoreOrigin);
  const packet = parseBundle(exportBundle(show, 'cues', { first: 3, last: 4 }));
  const standalone = importBundle(show, packet);
  expect(standalone.cues.map(c => c.scoreOrigin)).toEqual([stamp, stamp]);
  expect(standalone.cues.some(c => c.id === stamp.section)).toBe(false);
  const merged = importBundle(show, packet, { mode: 'append' });
  expect(merged.cues.slice(-2).map(c => c.scoreOrigin)).toEqual([stamp, stamp]);
  expect(merged.cues.at(-1)?.id).not.toBe(show.cues[3].id);
});

it('round trips complete projects, set lists and stored playback steps and checks nested metadata', async () => {
  const show = createShow('strip120');
  show.cues[0].scoreOrigin = { ...original };
  show.executors = [makeExecutor(1, [show.cues[0]])];
  const zip = await readBundle(new Blob([productionZip(show)]));
  expect(importBundle(createShow('blank'), zip)).toEqual(show);
  const set = { ...emptySet(), items: [createSetItem(show)] };
  expect(parseSet(serializeSet(set)).items[0].show).toEqual(show);
  const playback = exportBundle(show, 'playbacks');
  const source = { ...show, executors: [] };
  const result = importBundle(source, parseBundle(playback));
  expect(result.executors![0].steps[0].scoreOrigin).toEqual(original);
  const packet = JSON.parse(playback);
  packet.executors[0].steps[0].scoreOrigin.prompt = 'extra';
  expect(() => parseBundle(JSON.stringify(packet))).toThrow(/section score origin/);
  const cues = JSON.parse(exportBundle(show, 'cues'));
  cues.cues[0].scoreOrigin = null;
  expect(() => parseBundle(JSON.stringify(cues))).toThrow(/section score origin/);
});
