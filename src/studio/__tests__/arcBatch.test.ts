import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildArcBatch } from '../arcBatch';
import { measureDemo } from '../arcDemo';
import { neutralArc } from '../arcLook';
import { ArcAnalyzer, type ArcSetup } from '../arcMusic.worker';
import { localRequest } from '../directorRequest';
import { createShow } from '../presets';
import { createSetItem, emptySet, type SetItem, type SetList } from '../setlist';
import { fileKey, filesForSet, reference } from '../audioIdentity';

vi.mock('../directorRequest', () => ({ localRequest: vi.fn() }));
vi.mock('../arcDemo', () => ({ measureDemo: vi.fn() }));

const browser = { mode: 'browser', style: 'festival' } as const;
const ai = { mode: 'ai', style: 'noir', brief: 'Hold back until the second entrance.' } as const;
const signal = () => new AbortController().signal;

function item(audio: SetItem['audio'] = 'demo') {
  const s = createShow('arena');
  s.duration = 3;
  s.cues = s.cues.slice(0, 3);
  s.cues.forEach((c, i) => {
    c.time = i;
    c.notes = 'Private production note';
    c.name = ['Opening', 'Drop', 'Climax'][i];
  });
  s.beatOffset = 0.25;
  return createSetItem(s, audio);
}
function set(...items: SetItem[]): SetList {
  return { ...emptySet(), items };
}
function linked(name: string) {
  const song = item('file');
  song.offset = 0.125;
  const file = new File(['test PCM'], name + '.wav');
  song.file = reference(file);
  filesForSet.set(fileKey(song.file), file);
  return song;
}

const readings = [12, 61, 90].map((energy) => ({
  energy,
  bass: 40,
  air: 24,
  attacks: 25,
  tone: 50,
  rise: 30,
  reason: 'Measured',
}));

function offline(decode: () => Promise<Partial<AudioBuffer>>) {
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = decode;
    },
  );
}

afterEach(() => {
  filesForSet.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('Set list Song arc scoring', () => {
  it('runs each linked file through the signal analyzer before decoding the next one', async () => {
    const base = set(linked('Opening'), linked('Encore'));
    base.items[0].show.cues[2].arc = { ...neutralArc(), locked: true };
    base.items[0].show.cues[1].layers[0].keepColor = true;
    const prior = structuredClone(base);
    const events: string[] = [],
      pickups: number[] = [];
    const sink = vi.fn();
    vi.stubGlobal('AudioContext', sink);
    const rate = 24000;
    const pcm = Float32Array.from({ length: rate * 3 }, (_, i) =>
      i < rate ? 0 : 0.5 * Math.sin((2 * Math.PI * 65 * i) / rate),
    );
    offline(async () => {
      events.push('decode');
      return {
        duration: 3,
        sampleRate: rate,
        numberOfChannels: 1,
        length: pcm.length,
        copyFromChannel(target, _, offset = 0) {
          target.set(pcm.subarray(offset, offset + target.length));
        },
      };
    });
    vi.stubGlobal(
      'Worker',
      class {
        onmessage!: (event: { data: object }) => void;
        terminate() {
          events.push('release');
        }
        postMessage({ setup, channels }: { setup: ArcSetup; channels: Float32Array[] }) {
          events.push('scan');
          pickups.push(setup.offset);
          const analyzer = new ArcAnalyzer(setup);
          analyzer.push(channels);
          queueMicrotask(() => this.onmessage({ data: { evidence: analyzer.finish() } }));
        }
      },
    );
    const plan = await buildArcBatch(base, browser, signal());
    expect(events).toEqual(['decode', 'scan', 'release', 'decode', 'scan', 'release']);
    expect(pickups).toEqual([0.125, 0.125]);
    expect(sink).not.toHaveBeenCalled();
    expect(localRequest).not.toHaveBeenCalled();
    expect(plan.steps[0]).toMatch(
      /Local recording.*2 cues changed.*1 locked cue skipped.*1 layer color kept/,
    );
    expect(plan.moments.map((m) => m.cue)).toEqual([0, 1, 0, 1, 2]);
    const [first, second] = plan.list.items;
    expect(first.show.cues[0].arc?.level).toBe(0);
    expect(first.show.cues[1].arc!.level).toBeGreaterThan(0);
    expect(first.show.cues[0].program?.fields?.['arc.level']).toBe('director');
    expect(first.show.cues[1].layers).toEqual(prior.items[0].show.cues[1].layers);
    expect(first.show.cues[2]).toEqual(prior.items[0].show.cues[2]);
    expect(second.show.beatOffset).toBe(0.25);
    expect(base).toEqual(prior);
  });

  it('reports skipped slots, ignores unselected files and keeps set order', async () => {
    const base = set(item('file'), item('clock'), item('file'), item(), item('file'), item());
    base.items[0].skip = true;
    for (const c of base.items[2].show.cues) c.arc = { ...neutralArc(), locked: true };
    vi.mocked(measureDemo).mockResolvedValue(readings);
    const settings = { ...browser, songs: [5, 3, 3, 2, 1, 0] };
    const draft = await buildArcBatch(base, settings, signal());
    expect(draft.steps).toHaveLength(5);
    expect(draft.steps[0]).toMatch(/Skipped in the set/);
    expect(draft.steps[1]).toMatch(/silent show clock/);
    expect(draft.steps[2]).toMatch(/all cues locked/);
    expect(draft.steps[3]).toMatch(/Song 4.*Synth study/);
    expect(draft.steps[4]).toMatch(/Song 6.*Synth study/);
    expect(measureDemo).toHaveBeenCalledTimes(2);
    expect(vi.mocked(measureDemo).mock.calls[0][0].beatOffset).toBe(0);
    expect(draft.list.items[4]).toEqual(base.items[4]);
    expect(draft.moments[0].song).toBe(base.items[3].id);
    await expect(buildArcBatch(draft.list, settings, signal())).rejects.toThrow(/unchanged/);
  });

  it('checks every link before measuring and refuses estimates on a duration mismatch or worker failure', async () => {
    const base = set(item(), item('file'));
    await expect(buildArcBatch(base, browser, signal())).rejects.toThrow(/Song 2.*Relink/);
    expect(measureDemo).not.toHaveBeenCalled();
    base.items[1] = linked('Wrong version');
    const original = structuredClone(base);
    vi.mocked(measureDemo).mockResolvedValue(readings);
    offline(async () => ({ duration: 3.18 }));
    await expect(buildArcBatch(base, browser, signal())).rejects.toThrow(/Song 2.*length/);
    expect(base).toEqual(original);
    vi.mocked(measureDemo).mockRejectedValueOnce(Error('Worker failed'));
    await expect(buildArcBatch(base, browser, signal())).rejects.toThrow(/Song 1.*Worker failed/);
    expect(base).toEqual(original);
  });

  it('cancels a pending decode promptly and never visits the next song', async () => {
    const cancel = new AbortController();
    const base = set(linked('First'), item());
    const original = structuredClone(base);
    offline(async () => {
      queueMicrotask(() => cancel.abort());
      return new Promise(() => {});
    });
    await expect(buildArcBatch(base, browser, cancel.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(measureDemo).not.toHaveBeenCalled();
    expect(base).toEqual(original);
  });

  it('sends the measured cue context to local AI, excluding private notes and locked targets', async () => {
    const base = set(item());
    base.items[0].name = 'Private track title';
    base.items[0].show.cues[0].program = { fields: { 'arc.motion': 'operator' } };
    base.items[0].show.cues[1].arc = { ...neutralArc(), locked: true };
    vi.mocked(measureDemo).mockResolvedValue(readings);
    vi.mocked(localRequest).mockResolvedValue({
      title: 'Restraint',
      story: 'Leave a space before the turn.',
      looks: [1, 3].map((n) => ({ ...neutralArc(), n, palette: 'jade', motion: 10 * n, reason: 'Tension' })),
    });
    const updates: string[] = [];
    const abort = signal();
    const draft = await buildArcBatch(base, ai, abort, (t) => updates.push(t));
    expect(localRequest).toHaveBeenCalledTimes(1);
    const [route, body, seenSignal] = vi.mocked(localRequest).mock.calls[0];
    expect(route).toBe('direct');
    expect(body).toMatchObject({
      task: 'arc',
      style: 'noir',
      brief: ai.brief,
      targets: [1, 3],
      cues: [{ energy: 12 }, { energy: 61, locked: true }, { energy: 90 }],
    });
    expect(JSON.stringify(body)).not.toMatch(/Private/);
    expect(seenSignal).toBe(abort);
    expect(updates.at(-1)).toContain('Local AI · 1/1');
    expect(draft.steps[0]).toMatch(/Local AI.*Restraint.*Leave a space/);
    expect(draft.moments.map((m) => m.cue)).toEqual([0, 2]);
    expect(draft.list.items[0].show.cues[2].arc?.motion).toBe(30);
    expect(draft.list.items[0].show.cues[2].program?.fields?.['arc.motion']).toBe('assistant');
    const opening = draft.list.items[0].show.cues[0];
    expect(opening.arc?.motion).toBe(neutralArc().motion);
    expect(opening.program?.fields).toMatchObject({ 'arc.motion': 'operator', 'arc.palette': 'assistant' });
  });

  it('rejects the whole draft if a later local AI response is invalid', async () => {
    const base = set(item(), item()),
      original = structuredClone(base);
    vi.mocked(measureDemo).mockResolvedValue(readings);
    vi.mocked(localRequest)
      .mockResolvedValueOnce({
        title: 'Build',
        story: 'More movement.',
        looks: [1, 2, 3].map((n) => ({ ...neutralArc(), n, motion: 40, reason: 'Tension' })),
      })
      .mockResolvedValueOnce({ looks: [] });
    await expect(buildArcBatch(base, ai, signal())).rejects.toThrow(/Song 2.*Incomplete/);
    expect(base).toEqual(original);
  });

  it('rejects empty scopes, out-of-range slots, silent-only sets and missing AI instructions', async () => {
    const base = set(item('clock'));
    await expect(buildArcBatch(base, browser, signal())).rejects.toThrow(/enabled song/);
    for (const songs of [[], [1], [-1], [0.5]]) {
      await expect(buildArcBatch(base, { ...browser, songs }, signal())).rejects.toThrow(/Choose one/);
    }
    await expect(buildArcBatch(base, { ...ai, brief: ' ' }, signal())).rejects.toThrow(/direction/);
    expect(localRequest).not.toHaveBeenCalled();
    expect(measureDemo).not.toHaveBeenCalled();
  });
});
