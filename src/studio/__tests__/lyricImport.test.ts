import { describe, expect, it } from 'vitest';
import { lyricLrc, parseLyricText } from '../lyricImport';

describe('Lyric timing interchange', () => {
  it('expands repeat stamps, ignores metadata and applies the global offset once', () => {
    const result = parseLyricText(
      '\uFEFF[ar:A]\r\n[ti:Test]\r\n[01:00.25][00:00.150] Chorus\r\n[00:10.2]Verse\r\n[offset:+150]',
      70,
    );
    expect(result.lines).toEqual([
      { time: 0, text: 'Chorus' },
      { time: 10.05, text: 'Verse' },
      { time: 60.1, text: 'Chorus' },
    ]);
    expect(result.warnings.join(' ')).toContain('150 ms earlier');
    expect(parseLyricText('[offset: -50]\n[00:05] line', 6).lines).toEqual([{ time: 5.05, text: 'line' }]);
  });
  it('retains the LRC line start or falls back to the first enhanced word timestamp', () => {
    const result = parseLyricText(
      '[00:02.25]<00:02.31>Take <00:02.80>me <00:03.10>home<00:03.90>\n<00:05.123>Now',
      8,
    );
    expect(result.lines).toEqual([
      { time: 2.25, text: 'Take me home' },
      { time: 5.123, text: 'Now' },
    ]);
    expect(result.warnings.join(' ')).toContain('whole lines');
  });
  it('combines simultaneous parts in reading order and ignores exact duplicate copies', () => {
    const result = parseLyricText('[00:03.00]Call\n[00:03.000]Reply\n[00:03]Call\n[00:03.001]Echo', 5);
    expect(result.lines).toEqual([
      { time: 3, text: 'Call / Reply' },
      { time: 3.001, text: 'Echo' },
    ]);
    expect(result.warnings).toHaveLength(1);
  });
  it('skips empty stamps and out-of-song lines after offset and reports dropped starts', () => {
    const result = parseLyricText(
      '[00:00.100]Early\n[00:05]\n[00:10.249]Last\n[00:10.250]End\n[offset:250]',
      10,
    );
    expect(result.lines).toEqual([{ time: 9.999, text: 'Last' }]);
    expect(result.warnings.join(' ')).toContain('Skipped 2');
    expect(() => parseLyricText('[00:01]Too late', 1)).toThrow(/outside/);
  });
  it('lets the operator time repeated bare lines and places untimed notes after timed entries', () => {
    expect(parseLyricText('[Chorus: Company]', 5).lines).toEqual([{ text: '[Chorus: Company]' }]);
    const plain = parseLyricText('  Mañana  \r\r次の言葉\rMañana', 5);
    expect(plain).toEqual({
      lines: [{ text: 'Mañana' }, { text: '次の言葉' }, { text: 'Mañana' }],
      warnings: [],
    });
    const mixed = parseLyricText('Untimed\n[00:01]In time', 5);
    expect(mixed.lines).toEqual([{ time: 1, text: 'In time' }, { text: 'Untimed' }]);
    expect(mixed.warnings.join(' ')).toContain('untimed');
  });
  it('reads SRT counters, comma milliseconds, hours, multiline text and formatting', () => {
    const srt =
      '1\r\n01:01:20,357 --> 01:01:22,000\r\n{\\an8}<i>Sing</i>\r\nit &amp; go\r\n \r\n2\r\n01:01:20,357 --> 01:01:23,000\r\nAgain';
    expect(parseLyricText(srt, 4000).lines).toEqual([{ time: 3680.357, text: 'Sing it & go / Again' }]);
  });
  it('ignores WebVTT header metadata, style and note blocks, cue IDs and settings', () => {
    const vtt = [
      'WEBVTT - song\nLanguage: en',
      'STYLE\n::cue {color:red}',
      'NOTE on timing\nNo lyrics here',
      'chorus\n00:04.123 --> 00:09.000 align:start line:80%\n<v Voice><c.red>Use</c> <00:04.420>the &lt;light&gt;',
      '01:10:00.500 --> 01:10:04.000\nLast<br>word',
    ].join('\n\n');
    expect(parseLyricText(vtt, 4201).lines).toEqual([
      { time: 4.123, text: 'Use the <light>' },
      { time: 4200.5, text: 'Last word' },
    ]);
  });
  it('reports invalid timing and formatting without guessing a time', () => {
    for (const sample of [
      '[01:61]No',
      '[00:03.0524]No',
      '[00:03.05',
      '[offset:bad]\nText',
      '00:01.000 --> 00:01.000\nNo',
      '00:01.000 --> 00:02.000\nHi\n00:03.000 --> 00:04.000\nAgain',
      'WEBVTT\n\n00:60:01.001 --> 01:00:09.000\nNo',
      '\0bad',
      '[ar:A]\n[00:02]',
      '  ',
    ]) {
      expect(() => parseLyricText(sample, 4000), sample).toThrow();
    }
    expect(() => parseLyricText('OK', NaN)).toThrow(/duration/);
  });
  it('bounds source, cue count, repeats and combined line length', () => {
    expect(parseLyricText('x\n'.repeat(1024), 5).lines).toHaveLength(1024);
    expect(() => parseLyricText('x'.repeat(2 * 1024 * 1024 + 1), 5)).toThrow(/2 MB/);
    expect(() => parseLyricText('[00:01]'.repeat(1025) + 'Again', 5)).toThrow(/1,024/);
    expect(() => parseLyricText('line\n'.repeat(1025), 5)).toThrow(/1,024/);
    expect(() => parseLyricText('[00:01]' + 'x'.repeat(240) + '\n[00:01]also', 5)).toThrow(/240/);
  });
  it('round trips chronological LRC to the millisecond and omits untimed lines without changing the draft', () => {
    const draft = [
      { time: 6000.023, text: 'Tail' },
      { text: 'Untimed' },
      { time: 59.9999, text: 'Carry' },
      { time: 0, text: 'First' },
    ];
    const text = lyricLrc(draft);
    expect(text).toBe('[00:00.000]First\n[01:00.000]Carry\n[100:00.023]Tail\n');
    expect(parseLyricText(text, 6010).lines).toEqual([
      { time: 0, text: 'First' },
      { time: 60, text: 'Carry' },
      draft[0],
    ]);
    expect(draft[0].text).toBe('Tail');
    expect(() => lyricLrc([{ text: 'Untimed' }])).toThrow(/Time/);
    expect(() => lyricLrc([{ text: 'Bad', time: NaN }])).toThrow(/times/);
    expect(() => lyricLrc([{ text: 'Two\nlines', time: 1 }])).toThrow(/240/);
  });
});
