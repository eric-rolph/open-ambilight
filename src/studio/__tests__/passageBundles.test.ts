import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { createShow } from '../presets';
import { embedPassage } from '../referencePassages';
import { compileStudy } from '../referenceScore';
import { filmStudy } from '../referenceStudies';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';

function scoredShow() {
  const study = filmStudy('cabin');
  const place = { start: 0, length: study.length };
  const show = compileStudy(createShow('theatre'), study, place);
  return embedPassage(show, study, place, 'cabin');
}

describe('reference passages in show exchange', () => {
  it('preserves the score and its cues in both ZIP recovery files, excluding standalone modules', async () => {
    const show = scoredShow();
    expect(show.referencePassages).toHaveLength(1);
    const bytes = productionZip(show);
    const files = unzipSync(bytes);
    const bundle = await readBundle(new Blob([bytes]));
    expect(importBundle(createShow('blank'), bundle)).toEqual(show);
    expect(JSON.parse(strFromU8(files['show.json']))).toEqual(show);
    for (const [path, data] of Object.entries(files)) {
      if (!path.startsWith('modules/')) continue;
      const part = parseBundle(strFromU8(data));
      expect(part).not.toHaveProperty('referencePassages');
      const injected = JSON.stringify({ ...part, referencePassages: show.referencePassages });
      expect(() => parseBundle(injected)).toThrow(/Unexpected field.*referencePassages/);
    }
  });

  it('keeps each set list score with its own song and leaves unscored shows unchanged', () => {
    const show = scoredShow();
    const plain = createShow('strip120');
    const set = { ...emptySet(), items: [createSetItem(show), createSetItem(plain)] };
    const { items } = parseSet(serializeSet(set));
    expect(items[0].show).toEqual(show);
    expect(items[1].show).toEqual(plain);
    expect(items[1].show).not.toHaveProperty('referencePassages');
  });

  it('rejects malformed passage data in whole productions and set lists', () => {
    const show = createShow('strip120');
    const bundle = JSON.parse(exportBundle(show, 'show'));
    const song = createSetItem(show);
    const referencePassages = [{}];
    expect(() => parseBundle(JSON.stringify({ ...bundle, referencePassages }))).toThrow();
    const items = [{ ...song, show: { ...show, referencePassages } }];
    expect(() => parseSet(JSON.stringify({ ...emptySet(), items }))).toThrow(/Song 1/);
  });
});
