import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askLyrics, directLyrics } from '../lyricDirection';
import { type LyricLine, validateLyrics } from '../lyrics';
import { localRequest } from '../directorRequest';
import { inks } from '../revision';

vi.mock('../directorRequest', () => ({ localRequest: vi.fn() }));
const request = vi.mocked(localRequest);
beforeEach(() => request.mockReset());
const lines: LyricLine[] = [
  { text: 'Little green light', time: 1 },
  { text: 'Unselected private note', time: 2 },
  { text: 'Little green light!', time: 4 },
  { text: 'Little green light' },
];
const ids = [3, 0, 2];
const edit = (brief: string) => directLyrics(lines, ids, brief, 120);
const ask = (brief: string, signal = new AbortController().signal) =>
  askLyrics(lines, ids, brief, 120, signal);

describe('Lyric directions', () => {
  it('scores literal colors, imagery and repeats in song order, including untimed lines', () => {
    const result = edit('score');
    expect(result).toEqual(edit('score'));
    expect(result[1]).toEqual(lines[1]);
    expect(result.map((l) => l.accent?.shape)).toEqual(['bloom', undefined, 'echo', 'sweep']);
    for (const i of ids) expect(result[i].accent?.color).toBe(inks.green);
    expect(result[3].time).toBeUndefined();
    expect(result[3].accent!.level).toBeGreaterThan(result[0].accent!.level);
    validateLyrics(result, 5);
    expect(directLyrics([{ text: 'Cold as glass' }], [0], 'score', 120)[0].accent?.color).toBe(inks.ice);
  });
  it('supports beat lengths, percentages, individual selection addresses and relative edits', () => {
    const result = edit(
      'gold sweep over 2 beats at 80% on truss\nfirst weaker\nline 2 echo 1.5s on wings\nlast stronger',
    );
    expect(result[0].accent).toEqual({
      color: inks.gold,
      shape: 'sweep',
      duration: 1,
      level: 0.65,
      target: 'truss',
    });
    expect(result[2].accent).toEqual({
      color: inks.gold,
      shape: 'echo',
      duration: 1.5,
      level: 0.8,
      target: 'wings',
    });
    expect(result[3].accent?.level).toBe(0.95);
    expect(directLyrics(result, ids, 'clear', 120)).toEqual(lines);
  });
  it('spreads a gradient only over selected lines, preserving prior edits', () => {
    const result = edit('blue to pink\nlast bloom\nline 2 floor');
    expect(result[0].accent?.color).toBe(inks.blue);
    expect(result[1]).toEqual(lines[1]);
    expect(result[2].accent?.color).toBe('#9355d4');
    expect(result[2].accent?.target).toBe('floor');
    expect(result[3].accent?.color).toBe(inks.pink);
    expect(result[3].accent?.shape).toBe('bloom');
  });
  it('rejects ambiguous edits, out-of-scope indices, invalid duration and level without partial writes', () => {
    const initial = structuredClone(lines);
    for (const command of [
      '',
      'gold blue',
      'red to potato',
      'line 4 pink',
      'line 0 echo',
      'gold 1',
      'gold over .01s',
      '25 beats',
      '101%',
      'gold\ncue 4 red',
      'blue'.repeat(401),
    ])
      expect(() => edit(command), command).toThrow();
    for (const scope of [[0, 0], [4], []]) expect(() => directLyrics(lines, scope, 'score', 120)).toThrow();
    expect(lines).toEqual(initial);
  });
  it('keeps recognized directions, bad values and oversized model selections local', async () => {
    expect((await ask('weaker')).lines).toEqual(edit('weaker'));
    await expect(ask('gold over 70 seconds')).rejects.toThrow('12 seconds');
    const full = Array.from({ length: 13 }, (_, i) => ({ text: 'Lyric ' + i, time: i }));
    await expect(
      askLyrics(
        full,
        full.map((_, i) => i),
        'Make the words shimmer',
        120,
        new AbortController().signal,
      ),
    ).rejects.toThrow('12 lines');
    expect(request).not.toHaveBeenCalled();
  });
  it('sends only selected lyrics, preserves the snapshot and replays the returned commands', async () => {
    const controller = new AbortController();
    const source = structuredClone(lines);
    const commands = ['line 2 #550066 echo 1.5s 40% wings', 'line 3 sweep'];
    request.mockResolvedValueOnce({ commands });
    const result = askLyrics(source, ids, 'Make the second voice feel distant', 120, controller.signal);
    source[0].text = 'Changed while waiting';
    const reply = await result;
    const [route, input, signal] = request.mock.calls[0];
    expect(route).toBe('direct');
    expect(signal).toBe(controller.signal);
    expect(input).toMatchObject({ task: 'plan' });
    const context = (input as { context: string }).context;
    expect(context.startsWith('Lyrics v1\n')).toBe(true);
    expect(context).not.toContain('private');
    expect(JSON.parse(context.split('\n')[1]).lines.map((x: LyricLine) => x.time)).toEqual([1, 4, null]);
    expect(reply.commands).toBe(commands.join('\n'));
    expect(reply.lines).toEqual(edit(reply.commands));
    expect(reply.lines[2].accent?.color).toBe('#550066');
    validateLyrics(reply.lines, 5);
  });
  it('discards canceled and malformed proposals without changing the source', async () => {
    const controller = new AbortController();
    request.mockResolvedValueOnce({ commands: ['line 1 #ccff00'] });
    const result = ask('Warm the verse', controller.signal);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    for (const commands of [
      [],
      ['all red'],
      ['line 4 gold'],
      ['line 1 gold', 'line 1 blue'],
      ['line 1 gold\nline 3 pink'],
      ['line 1 101%'],
      ['line 1 fx clear'],
      [false],
    ]) {
      request.mockResolvedValueOnce({ commands });
      await expect(ask('Warm the verse')).rejects.toThrow();
    }
    expect(lines.every((l) => !l.accent)).toBe(true);
  });
});
