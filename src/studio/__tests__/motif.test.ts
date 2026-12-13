import { describe, expect, it, vi, afterEach } from 'vitest';
import { SongAnalyzer } from '../songScan.worker';
import { envelopeMap, type Moment, type SongMap } from '../songScan';
import { arrangeMap, motifParts } from '../motif';
import { createShow } from '../presets';
import { scoreSong } from '../setlistScore';
import { Director } from '../director';
import { StudioAudio } from '../audio';
import { leadOf } from '../figures';

const rate = 12000,
  pickup = 0.183;
// Every phrase uses exactly the same pitches and kick envelope. B permutes
// the middle notes, so spectral averages do not separate these sections.
function loops(bpm: number, drums = false, constant = false) {
  const beat = 60 / bpm;
  const length = Math.floor(rate * (pickup + 160 * beat));
  const a = drums ? [1, 3, 1, 2] : [440, 550, 660, 330];
  const b = drums ? [1, 2, 1, 3] : [440, 660, 330, 550];
  const pcm = new Float32Array(length);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate - pickup;
    if (t < 0) continue;
    const pos = t / beat,
      phase = (pos % 1) * beat;
    const sequence = !constant && Math.floor(pos / 32) % 2 === 1 ? b : a;
    const step = sequence[Math.floor(pos) % 4];
    const kick = (drums ? 0.72 : 0.35) * Math.sin(2 * Math.PI * 60 * phase) * Math.exp(-phase * 24);
    const tick = phase - (step * beat) / 4;
    pcm[i] =
      kick +
      (drums
        ? tick < 0
          ? 0
          : 0.34 * Math.sin(2 * Math.PI * tick * 3900) * Math.exp(-tick * 31)
        : 0.14 * Math.sin(2 * Math.PI * t * step));
  }
  const scan = new SongAnalyzer(rate, length);
  for (let i = 0; i < length; i += 32768) scan.push(pcm.subarray(i, i + 32768));
  return scan.finish();
}
const moment = (time: number, scene: Moment['scene'], phrase?: number): Moment => ({
  time,
  scene,
  phrase,
  confidence: 0.8,
  energy: 0.72,
  brightness: 0.51,
  bass: 0.6,
  reason: 'Measured texture',
  motif: phrase ?? 0,
});
const mapFor = (...rows: Moment[]): SongMap => ({ bpm: 120, offset: pickup, duration: 36, moments: rows });
const settings = { style: 'prism', desk: false, fx: true, variation: 0 } as const;

describe('ordered musical phrases', () => {
  it.each([102, 120, 128, 160])(
    'recognizes A–B–A–B–A on beat boundaries at %i BPM without manufacturing a drop',
    (bpm) => {
      const map = loops(bpm);
      expect(Math.abs(map.bpm - bpm)).toBeLessThan(0.2);
      expect(Math.abs(map.offset - pickup)).toBeLessThan(0.015);
      const parts = motifParts(map);
      const changes = map.moments.flatMap((m, i) => (m.reason === 'Recurring melody changes' ? [i] : []));
      expect(changes).toHaveLength(4);
      for (const [n, i] of changes.entries()) {
        expect(Math.abs(map.moments[i].time - pickup - ((n + 1) * 32 * 60) / bpm)).toBeLessThan(0.02);
      }
      const row = [0, ...changes];
      expect(row.map((i) => parts[i]?.family)).toEqual([0, 1, 0, 1, 0]);
      expect(row.map((i) => parts[i]?.visit)).toEqual([0, 0, 1, 1, 2]);
      expect(row.map((i) => parts[i]?.total)).toEqual([3, 2, 3, 2, 3]);
      expect(row.map((i) => parts[i]?.first)).toEqual([0, row[1], 0, row[1], 0]);
      expect(map.moments.every((m) => m.scene === 'intro' || m.scene === 'groove')).toBe(true);
      expect(map.moments[0].motif).not.toBe(map.moments[changes[0]].motif);
      expect(map.moments[0].motif).toBe(map.moments[changes[1]].motif);
    },
  );

  it('hears syncopation changes over a steady kick without claiming pitch evidence', () => {
    const map = loops(120, true);
    const parts = motifParts(map);
    const changes = map.moments.flatMap((m, i) => (m.reason === 'Repeated drum figure changes' ? [i] : []));
    expect(changes.map((i) => parts[i]?.family)).toEqual([1, 0, 1, 0]);
    expect(changes.map((i) => parts[i]?.visit)).toEqual([0, 1, 1, 2]);
  });

  it.each([24000, 44100, 48000])(
    'recognizes a two-note-per-beat hook under three different hi-hat patterns at %i Hz',
    (sampleRate) => {
      // All three sections use the same pitches. B reorders the pairs,
      // and the returning A has a different offbeat accent on every beat.
      const a = [440, 550, 660, 330];
      const melody = [a, [440, 660, 330, 550], a];
      const hats = [
        [1, 3, 1, 2],
        [1, 2, 1, 3],
        [3, 2, 3, 1],
      ];
      const beat = 60 / 125,
        start = 0.16;
      const length = Math.floor(sampleRate * (start + 48 * beat));
      const pcm = new Float32Array(length);
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate - start;
        if (t < 0) continue;
        const pos = t / beat,
          phase = (pos % 1) * beat,
          section = Math.floor(pos / 16),
          step = Math.floor(pos) % 4;
        const pitch = melody[section][step] * (phase < beat / 2 ? 1 : 0.75);
        const kick = 0.58 * Math.sin(2 * Math.PI * 60 * phase) * Math.exp(-phase * 24);
        const tick = phase - (hats[section][step] * beat) / 4;
        const hat = tick < 0 ? 0 : 0.34 * Math.sin(2 * Math.PI * tick * 3900) * Math.exp(-tick * 31);
        pcm[i] = kick + 0.13 * Math.sin(2 * Math.PI * t * pitch) + hat;
      }
      const scan = new SongAnalyzer(sampleRate, length);
      scan.push(pcm);
      const map = scan.finish();
      expect(map.bpm).toBeCloseTo(125, 1);
      expect(map.offset).toBeCloseTo(start, 2);
      const parts = motifParts(map);
      const entries = [0, start + 16 * beat, start + 32 * beat].map(
        (at) => parts[map.moments.findIndex((m) => Math.abs(m.time - at) < 0.02)],
      );
      expect(entries.map((part) => part?.family)).toEqual([0, 1, 0]);
      expect(entries[2]).toMatchObject({ visit: 1, first: 0, total: 2 });
    },
  );

  it.each(['strip120', 'amphitheatre'])(
    'carries a distinct accent and timed movement through the same hook in %s',
    (rig) => {
      const map = loops(120);
      const show = scoreSong(createShow(rig), map, 'Two hooks', settings);
      const leads = show.cues.map((c) => c.layers[leadOf(c)]);
      const ids = map.moments.flatMap((m, i) => (m.reason === 'Recurring melody changes' ? [i] : []));
      const [firstB, returnA, returnB, againA] = ids;
      expect(show.cues[0].notes).toContain('Phrase A');
      expect(show.cues[1].notes).toContain('Continuation');
      expect(show.cues[firstB].notes).toContain('Phrase B');
      expect(show.cues[returnA].notes).toContain('Return 1 from cue 1');
      expect(show.cues[againA].notes).toContain('Return 2 from cue 1');
      expect(leads[firstB].colors[1]).not.toBe(leads[0].colors[1]);
      expect(leads[returnA].colors[1]).toBe(leads[0].colors[1]);
      expect(leads[returnB].colors[1]).toBe(leads[firstB].colors[1]);
      expect(leads[returnA].choreography).toBeDefined();
      expect(leads[returnA].choreography?.keys.map((k) => k.level)).toEqual(
        leads[againA].choreography?.keys.map((k) => k.level),
      );
      expect(leads[returnA].choreography?.keys.map((k) => k.level)).not.toEqual(
        leads[firstB].choreography?.keys.map((k) => k.level),
      );
      expect(show.cues.map((c) => c.time)).toEqual(map.moments.map((m) => m.time));
    },
  );
  it('keeps actual silence as a breakdown instead of a changed drum loop', () => {
    const length = Math.floor((pickup + 32) * rate);
    const pcm = Float32Array.from({ length }, (_, i) => {
      const t = i / rate - pickup;
      if (t < 0 || t >= 16) return 0;
      return 0.72 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-24 * (t % 0.5));
    });
    const scan = new SongAnalyzer(rate, length);
    scan.push(pcm);
    const map = scan.finish();
    expect(map.moments.find((m) => Math.abs(m.time - 16 - pickup) < 0.02)?.scene).toBe('breakdown');
    expect(map.moments.some((m) => m.reason === 'Repeated drum figure changes')).toBe(false);
  });
  it('ignores continuous loops, volume-only approximations and unsupported manual entries', () => {
    const continuous = loops(120, false, true);
    expect(motifParts(continuous).every((v) => v === undefined)).toBe(true);
    const fallback = envelopeMap(new Float32Array(400).fill(0.5), 50, 120);
    expect(motifParts(fallback).every((v) => v === undefined)).toBe(true);
    expect(motifParts(mapFor(moment(0, 'intro'), moment(4, 'groove'), moment(8, 'groove')))).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
  it('makes the contrasting B in A–B–A distinct, counts a sustained A once and skips transitions', () => {
    const map = mapFor(
      moment(0, 'intro', 5),
      moment(2, 'groove', 5),
      moment(4, 'groove', 8),
      moment(7, 'build', 5),
      moment(8, 'suspense', 5),
      moment(9, 'drop', 5),
      moment(30, 'outro', 5),
    );
    const parts = motifParts(map);
    expect(parts[1]).toEqual(parts[0]);
    expect(parts[2]).toEqual({ family: 1, first: 2, visit: 0, total: 1 });
    expect(parts[3]).toBeUndefined();
    expect(parts[4]).toBeUndefined();
    expect(parts[5]).toEqual({ family: 0, first: 0, visit: 1, total: 2 });
    expect(parts[6]).toBeUndefined();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe('a shared final return for Director and set list tracks', () => {
  it('leaves raw scans intact and respects explicit finales and single drops', () => {
    const single = mapFor(moment(0, 'intro'), moment(8.17, 'drop'));
    expect(arrangeMap(single)).toBe(single);
    const raw = mapFor(...single.moments, moment(20.123, 'drop'));
    const saved = structuredClone(raw),
      map = arrangeMap(raw);
    expect(map.moments[2]).toMatchObject({
      ...raw.moments[2],
      scene: 'finale',
      reason: expect.stringContaining('Final bass return'),
    });
    expect(raw).toEqual(saved);
    expect(arrangeMap(map)).toBe(map);
    const existing = mapFor(...raw.moments, moment(28, 'finale'));
    expect(arrangeMap(existing)).toBe(existing);
  });
  it('keeps the same attack times and cue roles in both paths with an audible pickup', async () => {
    const raw = mapFor(
      moment(0, 'intro', 5),
      moment(8.175, 'drop', 3),
      moment(14.185, 'breakdown', 5),
      moment(22.183, 'drop', 3),
    );
    const base = createShow('strip120');
    vi.stubGlobal('location', { origin: 'https://example.github.io' });
    vi.stubGlobal(
      'Worker',
      class {
        onmessage!: (event: { data: { map: SongMap } }) => void;
        postMessage() {
          queueMicrotask(() => this.onmessage({ data: { map: raw } }));
        }
        terminate() {}
      },
    );
    const audio = new StudioAudio();
    audio.source = 'file';
    vi.spyOn(audio, 'fileBuffer', 'get').mockReturnValue({
      length: 36000,
      sampleRate: 12000,
      duration: raw.duration,
      numberOfChannels: 1,
      copyFromChannel: () => {},
    } as unknown as AudioBuffer);
    const director = new Director(audio, base, () => {});
    try {
      await vi.waitFor(() => expect(director.ready).toBe(true));
      expect(director.scanIssue).toBeFalsy();
      const show = scoreSong(base, raw, 'Reprise', settings);
      expect(show.beatOffset).toBe(pickup);
      for (const cues of [director.snapshot.cues, show.cues]) {
        expect(cues.map((c) => c.time)).toEqual(raw.moments.map((m) => m.time));
        expect(cues[1].notes).toMatch(/^Drop/);
        expect(cues[3].notes).toMatch(/^Climax/);
        expect(cues[1].fade).toBe(0);
        expect(cues[3].fade).toBe(0);
      }
      expect(show.effects?.some((f) => f.start === 22.183)).toBe(true);
      expect(raw.moments[3].scene).toBe('drop');
      expect(() => scoreSong(base, mapFor(moment(0, 'intro', -1)), 'Invalid', settings)).toThrow(/analysis/);
    } finally {
      director.dispose();
      audio.dispose();
    }
  });
});
