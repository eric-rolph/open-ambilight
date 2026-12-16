import { expect, it } from 'vitest';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { embedPassage, cuesInside, recordedPassage } from '../referencePassages';
import { recordEdits, templateSources } from '../programFields';
import { compileStudy, readStudy, referenceCompiler } from '../referenceScore';
import { filmStudy, films, type Film } from '../referenceStudies';

function sample(key: Film = 'cabin') {
  const s = filmStudy(key);
  const place = { start: 2, length: 18 };
  const built = compileStudy(createShow('theatre'), s, place);
  const show = validateShow(JSON.parse(JSON.stringify(embedPassage(built, s, place, key))));
  const passage = show.referencePassages![0];
  const link = { study: readStudy(passage.score), passage };
  const study = structuredClone(link.study);
  const live = cuesInside(show, place);
  const rebuild = () => compileStudy(show, study, place, link);
  return { show, study, link, place, live, rebuild };
}
it('downloads the same programming origins as Apply without modifying drafts or the undo source', () => {
  const source = createShow('theatre');
  templateSources(source);
  const study = filmStudy('play');
  const place = { start: 0, length: 18 };
  const built = embedPassage(compileStudy(source, study, place), study, place);
  const prior = structuredClone([source, built]);
  const downloaded = recordedPassage(source, built);
  const applied = structuredClone(built);
  recordEdits(source, applied, 'operator');
  expect(downloaded).toEqual(applied);
  expect(downloaded.cues[0].layers[0].program?.origin).toBe('operator');
  expect([source, built]).toEqual(prior);
  expect(recordedPassage(downloaded, downloaded)).toEqual(downloaded);
});
it.each(Object.keys(films) as Film[])('reopens %s without changing a native cue or carrying a URL', (key) => {
  const { show, rebuild, link } = sample(key);
  expect(link.passage.score).not.toContain('https:');
  expect(rebuild()).toEqual(show);
});
it('reuses cue, layer and resume identities through previews and history within one draft', () => {
  const base = createShow('theatre'),
    place = { start: 1, length: 24 };
  const study = filmStudy('cabin'),
    compile = referenceCompiler(base);
  const original = compile(study, place);
  const revised = structuredClone(study);
  revised.frames[3].design.fade = 0.12;
  revised.frames[2].colors = ['#000011', '#cc5522', '#77bbcc'];
  const next = compile(revised, place);
  expect(next.cues.map((c) => [c.id, ...c.layers.map((l) => l.id)])).toEqual(
    original.cues.map((c) => [c.id, ...c.layers.map((l) => l.id)]),
  );
  expect(compile(study, place)).toEqual(original);
  expect(compile(revised, place)).toEqual(next);
  expect(referenceCompiler(base)(study, place).cues[1].id).not.toBe(original.cues[1].id);
});
it('keeps operator edits and identities when changing a label and palette', () => {
  const { show, live, study, rebuild, place } = sample();
  live[0].notes = 'Standby LX';
  live[0].layers[0].level = 0.263;
  live[1].name = 'Manual name';
  study.frames[0].colors = ['#ccddee', '#aabbff', '#ff5522'];
  study.frames[0].label = 'Opening';
  const changed = cuesInside(rebuild(), place);
  expect(changed[0].layers.map((l) => l.id)).toEqual(live[0].layers.map((l) => l.id));
  expect(changed[0].name).toBe('Opening');
  expect(changed[0].notes).toBe('Standby LX');
  expect(changed[0].layers[0].level).toBe(0.263);
  expect(changed.slice(1)).toEqual(live.slice(1));
  expect(show.cues.find((c) => c.id === changed[0].id)?.name).not.toBe('Opening');
});
it('keeps a locked look on its absolute GO after a new fade changes the preceding wait', () => {
  const { live, study, rebuild, place } = sample();
  study.frames[4].locked = true;
  study.frames[3].design.fade = live[3].fade === 0 ? 0.1 : 0;
  const changed = cuesInside(rebuild(), place);
  expect(changed[3].time).not.toBe(live[3].time);
  const { trigger, ...cue } = changed[4];
  const { trigger: previous, ...original } = live[4];
  expect(cue).toEqual(original);
  expect(trigger).not.toEqual(previous);
  expect(trigger).toEqual({ kind: 'time', value: +(cue.time - changed[3].time).toFixed(5) });
});
it('tracks a cue by its frame when changing fade or dropping another frame', () => {
  const { live, study, rebuild, place } = sample();
  study.frames[1].design.fade = 0;
  if (live[1].fade === 0) study.frames[1].design.fade = 0.1;
  study.frames.splice(2, 1);
  const after = cuesInside(rebuild(), place);
  expect(after[1].time).not.toBe(live[1].time);
  expect(after.map((c) => c.id)).toEqual(live.filter((_, i) => i !== 2).map((c) => c.id));
});
it('blocks conflicting operator edits, removing an edited look and retimed cues', () => {
  const { live, study, rebuild } = sample();
  live[1].name = 'Standby LX';
  study.frames[1].label = 'AI suggestion';
  expect(rebuild).toThrow(/Studio edits to name/);
  study.frames.splice(1, 1);
  expect(rebuild).toThrow(/Studio edits/);
  live[1].time += 0.00001;
  expect(rebuild).toThrow(/timing changed/);
});
it('rejects untrusted metadata inside and outside the score', () => {
  const { show, link } = sample();
  const p = link.passage;
  for (const patch of [
    { film: '__proto__' },
    { film: 'https://localhost' },
    { ids: ['missing'] },
    { ids: p.ids.map(() => p.ids[0]) },
    { url: 'file:///' },
    { score: p.score.replace('"study":', '"path":"private","study":') },
  ]) {
    expect(() => validateShow({ ...show, referencePassages: [{ ...p, ...patch }] })).toThrow();
  }
});
it('retains adjacent scores and removes only overlapping scores on opt out', () => {
  const { show, study, place } = sample();
  const b = { start: 20, length: 12 };
  const next = embedPassage(compileStudy(show, study, b), study, b);
  expect(next.referencePassages?.map((p) => p.start)).toEqual([2, 20]);
  expect(embedPassage(next, study, place, undefined, false).referencePassages?.map((p) => p.start)).toEqual([
    20,
  ]);
});
