import { it, describe, expect, vi, afterEach } from 'vitest';
import { rankTours, recommendTour } from '../tourRank';
import { createShow } from '../presets';
import { freshTransfer } from '../tourData';
import type { TourOption } from '../tourOptions';

const first: TourOption = {
  title: 'Private original',
  commands: '',
  assigned: 192,
  matched: 88,
  motion: 88,
  changes: 8,
  error: 11.2,
  quiet: 1.3,
  types: 0,
  unused: 208,
  lost: 0,
  looks: 20,
};
const second: TourOption = {
  ...first,
  title: 'Private alternative',
  commands: 'match capability\nfill all from rim',
  assigned: 400,
  types: 12,
  changes: 2,
  unused: 0,
  quiet: 9.8,
};
const options = [first, second];
afterEach(() => vi.unstubAllGlobals());
describe('Rank measured maps', () => {
  it('supports independent goals without changing comparison order or hiding lost light', () => {
    const lost = { ...second, changes: 1, lost: 1, quiet: 0 };
    const sample = [first, second, lost];
    expect(rankTours(sample, 'quiet').map((x) => x.i)).toEqual([0, 1, 2]);
    expect(rankTours(sample, 'assigned').map((x) => x.i)).toEqual([1, 0, 2]);
    expect(rankTours(sample, 'changes').map((x) => x.i)).toEqual([1, 0, 2]);
    expect(sample).toEqual([first, second, lost]);
  });
  it('keeps names, score and plan commands out of model context and accepts only a measured index', async () => {
    const t = freshTransfer(createShow('sandstone'), createShow('amphitheatre'));
    const call = vi.fn(async (_url: string, _opts: RequestInit) => Response.json({ commands: ['option 2'] }));
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
    vi.stubGlobal('fetch', call);
    const signal = new AbortController().signal;
    expect(await recommendTour('Protect the quiet sections', options, t, signal)).toBe(1);
    const context = JSON.parse(String(call.mock.calls[0][1].body)).context;
    expect(context).not.toMatch(/Private|fixture|universe|match capability|fill all|address/);
    const rows = JSON.parse(context.split('\n')[1]);
    expect(rows[0]).toMatchObject({ donor: '', mode: 'capability', assigned: 192 });
    expect(rows[1]).toMatchObject({ donor: 'rim', quiet: 9.8, assigned: 400 });
    for (const commands of [
      ['option 3'],
      ['option 1', 'clone 1 to 2'],
      ['option 0'],
      ['clone 1 to 2'],
      [2],
    ]) {
      call.mockResolvedValueOnce(Response.json({ commands }));
      await expect(recommendTour('Keep the moving heads', options, t, signal)).rejects.toThrow(/measured/);
    }
    expect(t.rules.pins).toEqual({});
  });
});
