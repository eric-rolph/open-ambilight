import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { bundleSummary, exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { compareRehearsals, filterChanges } from '../changeBook';
import { parseLyricText } from '../lyricImport';
import { createShow } from '../presets';
import { demoMap } from '../score';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { scoreSong } from '../setlistScore';

function song() {
  const show = createShow('strip120');
  show.lyrics = [
    { time: 0, text: 'On the first beat' },
    { text: 'Keep me in the script' },
    {
      time: 17.038,
      text: 'The question',
      accent: { color: '#aaffcc', level: 0.8, duration: 1.2, shape: 'sweep', target: 'center' },
    },
    { time: 82.1, text: 'The question' },
  ];
  return show;
}

describe('lyric exchange', () => {
  it('restores the full script and accents from a production ZIP and exports only timed text to LRC', async () => {
    const original = song();
    const archive = productionZip(original);
    const parts = unzipSync(archive);
    const production = await readBundle(new Blob([archive]));
    expect(bundleSummary(production)).toContain('4 lyric lines');
    expect(importBundle(createShow('blank'), production)).toEqual(original);
    expect(JSON.parse(strFromU8(parts['show.json']))).toEqual(original);
    expect(strFromU8(parts['README.txt'])).toContain('untimed lines');
    const lrc = strFromU8(parts['music/lyrics.lrc']);
    expect(parseLyricText(lrc, original.duration).lines).toEqual([
      { time: 0, text: 'On the first beat' },
      { time: 17.038, text: 'The question' },
      { time: 82.1, text: 'The question' },
    ]);
    for (const [path, data] of Object.entries(parts)) {
      if (path.startsWith('modules/')) expect(JSON.parse(strFromU8(data))).not.toHaveProperty('lyrics');
    }
  });

  it('keeps drafts without producing an empty LRC and replaces prior lyrics on whole-show import', () => {
    const draft = song();
    draft.lyrics = [{ text: 'No time yet' }];
    const parts = unzipSync(productionZip(draft));
    expect(parts['music/lyrics.lrc']).toBeUndefined();
    const production = parseBundle(strFromU8(parts['production.json']));
    expect(importBundle(song(), production).lyrics).toEqual(draft.lyrics);
    const instrumental = parseBundle(exportBundle(createShow('strip120'), 'show'));
    expect(importBundle(song(), instrumental)).not.toHaveProperty('lyrics');
  });

  it('round-trips a set, leaving all lyric data off a freshly scored sibling song', () => {
    const original = song();
    const sibling = scoreSong(original, demoMap(75, 135), 'Instrumental', {
      style: 'prism',
      variation: 0,
      desk: false,
      fx: false,
    });
    const list = { ...emptySet(), items: [createSetItem(original), createSetItem(sibling)] };
    const saved = parseSet(serializeSet(list));
    expect(saved.items[0].show.lyrics).toEqual(song().lyrics);
    expect(saved.items[1].show).not.toHaveProperty('lyrics');
  });

  it('validates lyric data in both production and set-list files', () => {
    const show = song();
    const list = { ...emptySet(), items: [createSetItem(show)] };
    const production = JSON.parse(exportBundle(show, 'show'));
    production.lyrics[2].accent.unsupported = true;
    expect(() => parseBundle(JSON.stringify(production))).toThrow();
    list.items[0].show.lyrics![0].time = show.duration;
    expect(() => parseSet(JSON.stringify(list))).toThrow();
  });

  it('shows a single inserted line and resolves retimed and repainted repeats by line', () => {
    const original = song(),
      next = structuredClone(original);
    next.lyrics![2].accent!.level = 0.45;
    next.lyrics![3].time = 82.45;
    next.lyrics!.splice(2, 0, { time: 15, text: 'The question' });
    const { rows } = compareRehearsals(original, next);
    expect(rows).toHaveLength(3);
    expect(filterChanges(rows, 'Lyrics', 'Added', 'question')).toHaveLength(1);
    expect(filterChanges(rows, 'Lyrics', 'Changed', 'question')).toMatchObject([
      { item: 'Line 4 · The question', field: 'Accent · Level', before: '80%', after: '45%' },
      { item: 'Line 5 · The question', field: 'Time', before: '82.1 s', after: '82.45 s' },
    ]);
    expect(compareRehearsals(next, original).rows.filter((r) => r.kind === 'Removed')).toHaveLength(1);
  });

  it('aligns a full script of repeated lines without turning a correction into a sequence of changes', () => {
    const original = song();
    original.lyrics = Array.from({ length: 1024 }, (_, i) => ({ text: 'Echo', time: i / 10 }));
    const next = structuredClone(original);
    next.lyrics![511].text = 'Answer';
    const { rows } = compareRehearsals(original, next);
    expect(rows).toMatchObject([
      { area: 'Lyrics', item: 'Line 512 · Answer', field: 'Text', before: 'Echo', after: 'Answer' },
    ]);
  });
});
