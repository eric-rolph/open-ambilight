import { it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { createShow, fixture, makeLayer } from '../presets';
import { showTravel, showTravelCsv } from '../showTravel';

const signal = new AbortController().signal;
function rig() {
  const s = createShow('blank');
  const f = fixture('moving_head', 'truss');
  Object.assign(f, { panRate: 60, settleSeconds: 0.2 });
  s.fixtures = [f];
  s.duration = 15;
  s.cues = [-60, 60, 0, -30].map((pan, i) => ({
    ...s.cues[i],
    time: i * 4,
    fade: i ? 1 : 0,
    layers: [makeLayer({ movement: 'hold', signal: 'off' })],
    focus: { [f.id]: { pan, tilt: 0 } },
  }));
  return { s, f };
}

it('skips the opener, preserves native ordinals in sparse checks, and reports progress as it runs', async () => {
  const { s } = rig();
  const saved = structuredClone(s);
  const progress: number[][] = [];
  let last = -1;
  const rows = await showTravel(
    s,
    [3, 0, 1, 1],
    signal,
    (t) => {
      expect(t).toBeGreaterThan(last);
      last = t;
      return EMPTY_AUDIO_ANALYSIS;
    },
    (done, total) => progress.push([done, total]),
  );
  expect(rows.map((r) => r.index)).toEqual([1, 3]);
  expect(rows[0]).toMatchObject({ go: 4, at: 5, interrupted: false, measured: 1, issues: 1 });
  expect(rows[0].checks[0]).toMatchObject({ index: 1, fixture: 0, pan: 120, rateSeconds: 2, window: 1 });
  expect(rows[0].late).toBeCloseTo(1.2);
  expect(rows[1].checks[0]).toMatchObject({ index: 3, startPan: 0, targetPan: -30 });
  expect(progress).toEqual([
    [0, 2],
    [1, 2],
    [2, 2],
  ]);
  expect(s).toEqual(saved);
});

it('rehearses the delayed position part and applies individual timing inside its own clock', async () => {
  const { s, f } = rig();
  s.cues[1].transition = {
    parts: [
      {
        name: 'Pan prep',
        number: 1,
        fixtures: [f.id],
        lanes: ['pan'],
        delay: 1,
        duration: 2,
        ease: 'linear',
      },
    ],
    individual: { [f.id]: { pan: { start: 0.25, end: 0.75, ease: 'linear' } } },
  };
  const [row] = await showTravel(s, [1], signal);
  expect(row).toMatchObject({ go: 4, at: 7, interrupted: false });
  expect(row.checks[0].window).toBeCloseTo(1);
  expect(row.late).toBeCloseTo(1);
  expect(row.checks[0].pan).toBeCloseTo(120);
});

it('samples the outgoing fade before a hard cut and distinguishes an interrupted fade from a full one', async () => {
  const { s } = rig();
  s.cues[1].fade = 8;
  s.cues[2].fade = 0;
  s.cues[2].focus[s.fixtures[0].id].pan = -100;
  s.cues[3].fade = 5;
  const [short, cut, last] = await showTravel(s, [1, 2, 3], signal);
  expect(short.interrupted).toBe(true);
  expect(short.at).toBeLessThan(8);
  expect(short.checks[0].targetPan).toBeCloseTo(0);
  expect(cut).toMatchObject({ at: 8, go: 8, interrupted: false, issues: 1 });
  expect(cut.checks[0].startPan).toBeCloseTo(0);
  expect(cut.checks[0].targetPan).toBe(-100);
  // The previous positive pan was still catching up at the interruption.
  // Its remaining error places the yoke closer to the new negative target.
  expect(cut.lag).toBeCloseTo(100 - short.lag, 4);
  expect(cut.lag).toBeGreaterThan(95);
  expect(last).toMatchObject({ at: 15, interrupted: true });
  s.cues[1].fade = 4;
  const [full] = await showTravel(s, [1], signal);
  expect(full.interrupted).toBe(false);
  expect(full.at).toBeLessThan(8);
  expect(full.checks[0].targetPan).toBeCloseTo(60);
});

it('recognizes an already positioned mover after a native mark in black', async () => {
  const { s, f } = rig();
  s.cues[1].fade = 0;
  s.cues[1].layers[0].level = 0;
  s.cues[2].fade = 0;
  s.cues[2].marks = {
    [f.id]: { mode: 'early', delay: 0, duration: 1, settle: 0.25, lanes: ['pan', 'tilt'] },
  };
  const [reveal] = await showTravel(s, [2], signal);
  expect(reveal).toMatchObject({ at: 8, go: 8, issues: 0 });
  expect(reveal.checks[0]).toMatchObject({ pan: 0, required: 0, targetPan: 0 });
});

it('exports both versions with native cue and fixture IDs and escaped labels', async () => {
  const { s, f } = rig();
  s.cues[2].name = '=test "this", please';
  s.cues[2].id = '@cue2';
  f.name = '+Head';
  const draft = await showTravel(s, [2], signal);
  s.cues[2].fade = 10;
  const proposal = await showTravel(s, [2], signal);
  const data = showTravelCsv(s, draft, proposal);
  expect(data.match(/\uFEFF/g)).toHaveLength(1);
  const lines = data.split('\r\n');
  expect(lines[0]).toContain('"Version","Cue","Name"');
  expect(lines[0]).toContain('"Cue ID","Interrupted"');
  expect(lines[1]).toContain('"Draft",3,"\'=test ""this"", please",1,"' + f.id + '","\'+Head"');
  expect(lines[1]).toMatch(/"'@cue2","No"$/);
  expect(lines[2]).toContain('"Proposal",3,');
  expect(lines[2]).toMatch(/"'@cue2","Yes"$/);
});

it('cancels before more cues run and keeps empty motor reports aligned to native cues', async () => {
  const { s } = rig();
  const job = new AbortController();
  const done: number[] = [];
  await expect(
    showTravel(s, [1, 2, 3], job.signal, undefined, (n) => {
      done.push(n);
      if (n === 1) job.abort();
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(done).toEqual([0, 1]);
  s.fixtures[0].enabled = false;
  const rows = await showTravel(s, [1, 3], signal);
  expect(rows.map((r) => [r.index, r.checks])).toEqual([
    [1, []],
    [3, []],
  ]);
  expect(await showTravel(s, [0], signal)).toEqual([]);
  await expect(showTravel(s, [4], signal)).rejects.toThrow(/existing cues/);
});

it('bounds retained reports by active motor count before preparing an oversized rehearsal', async () => {
  const { s, f } = rig();
  s.fixtures = Array.from({ length: 1024 }, (_, n) => ({ ...f, id: 'mover-' + n }));
  s.cues = Array.from({ length: 258 }, (_, n) => ({ ...s.cues[0], id: 'cue-' + n, time: n }));
  s.duration = 300;
  await expect(
    showTravel(
      s,
      s.cues.map((_, i) => i),
      signal,
    ),
  ).rejects.toThrow(/256 cues/);
});
