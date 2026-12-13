import { describe, expect, it } from 'vitest';
import { balanceDemo } from '../balanceTools';
import { importBundle, productionZip, readBundle } from '../bundle';
import { fitToTrack, validateShow } from '../model';
import { packageDemo } from '../patchDesk';
import { createShow } from '../presets';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { createStackDemo } from '../stackRecipes';
import {
  atCode,
  codeAtSeconds,
  convertRate,
  defaultClock,
  getClock,
  readClock,
  saveClock,
  validateClock,
} from '../syncClock';
import {
  deltaCounts,
  eventAt,
  events,
  moveEvent,
  markSections,
  markerBase,
  nearestTransient,
  syncCsv,
  syncStudy,
  withClock,
  withMarker,
} from '../syncDesk';
import { draftSync, editSync, syncTargets, type SyncOptions } from '../syncEdit';
import { fps, framesPerDay, parseCode, rates } from '../timecode';

const marker = { name: 'First chorus', at: 10.0123456789, color: '#ffAb38' };
const clock = { ...defaultClock(), markers: [marker] };
const linked: SyncOptions = { rate: '30', origin: 108000, ripple: false, linkFx: true, linkTake: true };
const strip = () => syncStudy(createStackDemo('strip120'));
const venue = () => syncStudy(packageDemo(balanceDemo().show));

describe('Song references', () => {
  it('pins each section change once without replacing existing marks', () => {
    const s = strip(),
      mapped = markSections(s);
    expect(mapped.timecode!.markers.length).toBeGreaterThan(5);
    expect(markSections(mapped)).toBe(mapped);
    expect(mapped.timecode!.markers.slice(0, 5)).toEqual(s.timecode!.markers);
    const moved = withMarker(mapped, 1, 'Build speeds up', 38, '#223344');
    const marks = moved.timecode!.markers.slice(1);
    expect(markerBase(s, marks[0])?.at).toBe(37.5);
    expect(markerBase(s, marks[1])?.name).toBe('Drop A');
    expect(markerBase(s, marks.at(-1)!)).toBeUndefined();
  });
  it('aligns distinct targets to their own markers or attacks and rejects partial edits', () => {
    const s = strip(),
      options = { ...linked, linkFx: false, linkTake: false };
    const early = editSync(s, [8, 17], 'shift selected -2 frames', options);
    const exact = editSync(early, [8, 17], draftSync('Align the selected cues to markers'), options);
    expect(exact.cues).toEqual(s.cues);
    const prompt = draftSync('Snap peaks to the nearest transients');
    expect(prompt).toBe('snap peaks attack');
    expect(() => editSync(early, [], prompt, options)).toThrow(/music file/);
    expect(() =>
      editSync(early, [], prompt, {
        ...options,
        findAttack: (t) => {
          if (t > 90) throw Error('silent');
          return t + 0.02;
        },
      }),
    ).toThrow(/silent/);
    expect(early.cues[8].time).toBe(45 - 2 / 30);
    const revised = editSync(early, [], prompt, { ...options, findAttack: (t) => t + 0.02 });
    expect(revised.cues[8].time).toBe(45 - 2 / 30 + 0.02);
    expect(revised.cues[17].time).toBe(105 - 2 / 30 + 0.02);
    expect(revised.timecode).toBe(s.timecode);
  });
});
describe('Show clock', () => {
  it('opens older projects at the default hour without persisting a clock until edited', () => {
    const show = createShow('strip120');
    const c = getClock(show);
    expect(atCode(c, 0)).toBe('01:00:00:00');
    c.markers.push(marker);
    expect(getClock(show).markers).toHaveLength(0);
    expect(show.timecode).toBeUndefined();
  });

  it('keeps subframe markers and drop-frame origin through a map, production ZIP and set list', async () => {
    const c = { ...clock, rate: '29.97df' as const, origin: parseCode('23:59:58;22', '29.97df') };
    const s = withClock(createShow('strip120'), c);
    const map = readClock(saveClock(c), s.duration);
    expect(map).toEqual(c);
    expect(map.markers[0]).not.toBe(c.markers[0]);
    const packet = await readBundle(new Blob([productionZip(s)]));
    expect(importBundle(createShow('blank'), packet).timecode).toEqual(c);
    const list = { ...emptySet(), items: [createSetItem(s)] };
    expect(parseSet(serializeSet(list)).items[0].show.timecode).toEqual(c);
    fitToTrack(s, s.duration / 2);
    expect(s.timecode).toEqual({ ...c, markers: [{ ...marker, at: marker.at / 2 }] });
    expect(c.markers[0].at).toBe(10.0123456789);
  });

  it('maps frame-aligned positions across midnight at every supported rate', () => {
    for (const rate of rates) {
      const c = { ...clock, rate, origin: framesPerDay(rate) - 3 };
      const t = 6 / fps(rate);
      expect(codeAtSeconds(c, atCode(c, t))).toBeCloseTo(t, 12);
      expect(codeAtSeconds(c, atCode(c, 0))).toBe(0);
    }
    const df = convertRate(clock, '29.97df');
    const span = framesPerDay(df.rate) / fps(df.rate);
    expect(codeAtSeconds(df, atCode(df, span), span)).toBeCloseTo(span, 10);
    expect(codeAtSeconds(df, atCode(df, span), 0)).toBe(0);
  });

  it('keeps the clock face and changes the fraction at a new rate, respecting skipped labels', () => {
    const origin = parseCode('01:01:00:00', '30');
    expect(atCode(convertRate({ ...clock, origin }, '29.97df'), 0)).toBe('01:01:00;02');
    expect(atCode(convertRate(clock, '29.97df'), 0)).toBe('01:00:00;00');
    const half = convertRate({ ...clock, origin: origin + 15 }, '24');
    expect(atCode(half, 0)).toBe('01:01:00:12');
    expect(half.markers).toEqual(clock.markers);
    expect(convertRate(half, '24')).toBe(half);
  });

  it('rejects invalid clock metadata and markers at every project entry point', () => {
    const bad = [
      { rate: '120' },
      { origin: -1 },
      { origin: 0.2 },
      { origin: framesPerDay('30') },
      { extra: true },
      { markers: Array(1025).fill(marker) },
      ...[
        { name: ' ' },
        { name: 'a'.repeat(101) },
        { name: 'Hi\nthere' },
        { color: '#fff' },
        { color: ['#ffffff'] },
        { at: -1 },
        { at: 120.1 },
        { id: 'unknown' },
      ].map((edit) => ({ markers: [{ ...marker, ...edit }] })),
    ];
    const s = createShow('strip120');
    for (const patch of bad) {
      const timecode = { ...clock, ...patch };
      expect(() =>
        readClock(JSON.stringify({ format: 'open-ambilight/timecode/1', ...timecode }), s.duration),
      ).toThrow();
      expect(() => validateShow(JSON.parse(JSON.stringify({ ...s, timecode })))).toThrow();
    }
    expect(() => validateClock({ ...clock, origin: NaN }, 120)).toThrow();
    expect(() => readClock('{"format":"open-ambilight/timecode/2"}', 120)).toThrow();
    expect(() => readClock(' '.repeat(512 * 1024 + 1), 120)).toThrow();
  });
});

describe('Timecode studies and timeline edits', () => {
  it.each([
    ['120 pixels', strip],
    ['festival', venue],
  ] as const)('shifts and re-snaps linked drops on %s', (_, make) => {
    const s = make();
    const before = structuredClone(s);
    const ids = syncTargets(s, [], 'drop');
    const moved = editSync(s, [], draftSync('move the drop two frames earlier'), linked);
    const edits = deltaCounts(s, moved);
    expect(edits.cues).toBe(ids.length);
    expect(edits.clock).toBe(0);
    expect(edits.effects).toBeGreaterThan(0);
    expect(edits.actions).toBeGreaterThan(0);
    for (const i of ids) {
      expect(moved.cues[i].time).toBeCloseTo(s.cues[i].time - 2 / 30, 12);
    }
    expect(validateShow(moved)).toBe(moved);
    const snapped = editSync(moved, [], draftSync('snap the drops to beats'), linked);
    expect(snapped.cues).toEqual(s.cues);
    snapped.take!.forEach((x, i) => expect(x.at).toBeCloseTo(s.take![i].at, 10));
    snapped.effects!.forEach((x, i) => expect(x.start).toBeCloseTo(s.effects![i].start, 10));
    expect(s).toEqual(before);
  });

  it.each([
    ['120 pixels', strip],
    ['festival', venue],
  ] as const)('allows the half-beat build shortcut and multi-cue timeline drags on %s', (_, make) => {
    const s = make();
    const ids = syncTargets(s, [], 'build');
    const edited = editSync(s, [], draftSync('delay the builds by half a beat'), linked);
    for (const i of ids) expect(edited.cues[i].time).toBeCloseTo(s.cues[i].time + 30 / s.bpm, 10);
    const drag = moveEvent(s, { kind: 'cue', ids, index: ids[0] }, s.cues[ids[0]].time + 30 / s.bpm, linked);
    expect(drag).toEqual(edited);
    expect(validateShow(edited)).toBe(edited);
    const calls = s.take!.filter((e) =>
      ids.some((i) => e.at >= s.cues[i].time && e.at < (s.cues[i + 1]?.time ?? s.duration)),
    );
    expect(deltaCounts(s, edited).actions).toBe(calls.length);
    expect(editSync(edited, [], 'shift build -0.5 beats', linked)).toEqual(s);
  });

  it('moves individual markers, FX and playback actions only within legal ranges', () => {
    const s = strip();
    const point = { kind: 'mark' as const, index: 1, ids: [] };
    const moved = moveEvent(s, point, 32.012345, linked);
    expect(eventAt(moved, point)).toBe(32.012345);
    expect(deltaCounts(s, moved)).toEqual({ cues: 0, actions: 0, effects: 0, clock: 1 });
    expect(moveEvent(moved, point, 32.012345, linked)).toBe(moved);
    const fx = { ...point, kind: 'fx' as const, index: 0 };
    expect(() => moveEvent(s, fx, s.duration - 0.01, linked)).toThrow();
    const clip = moveEvent(s, fx, 2.765, linked);
    expect(deltaCounts(s, clip)).toEqual({ cues: 0, actions: 0, effects: 1, clock: 0 });
    expect(events(clip, 'fx')[0].end).toBe(2.765 + s.effects![0].duration);
    const take = { ...point, kind: 'take' as const };
    expect(() => moveEvent(s, take, s.take![2].at + 0.1, linked)).toThrow();
    const adjusted = moveEvent(s, take, (s.take![0].at + s.take![2].at) / 2, linked);
    expect(deltaCounts(s, adjusted)).toEqual({ cues: 0, actions: 1, effects: 0, clock: 0 });
    expect(eventAt(adjusted, take)).toBe(events(adjusted, 'take')[1].at);
    expect(() => moveEvent(s, point, NaN, linked)).toThrow();
  });

  it('accepts only in-range marker indices and permits appending at the exact end of a song', () => {
    const s = withClock(createShow('strip120'), clock);
    for (const i of [-1, 0.5, NaN, 2]) expect(() => withMarker(s, i, 'Hit', 42, '#0088ff')).toThrow();
    const updated = withMarker(s, 1, '  End  ', s.duration, '#0088ff');
    expect(updated.timecode?.markers[1]).toEqual({ name: 'End', at: s.duration, color: '#0088ff' });
    expect(s.timecode?.markers).toEqual([marker]);
  });

  it('exports all tracks in time order and protects formula-like labels with embedded quotes', () => {
    const s = withMarker(strip(), 0, '=SUM("1",2)', 0.01, '#abcdef');
    const lines = syncCsv(s).trimEnd().split('\r\n');
    const count = s.cues.length + s.take!.length + s.effects!.length + s.timecode!.markers.length;
    expect(lines).toHaveLength(count + 1);
    expect(lines[0]).toMatch(/^\uFEFFTrack,Index,Name,Timecode,Seconds,Relative frame,Frame offset ms/);
    expect(lines).toContain(
      '"Markers",1,"\'=SUM(""1"",2)","01:00:00:00",0.01,0,10,0.01,"Reference","30","01:00:00:00","Yes"',
    );
    const starts = lines.slice(1).map((row) => +row.split(',').at(-8)!);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});

function audio(seconds = 1) {
  const sampleRate = 48000;
  const length = seconds * sampleRate;
  const channels = [new Float32Array(length), new Float32Array(length)];
  return {
    length,
    sampleRate,
    duration: seconds,
    numberOfChannels: channels.length,
    getChannelData: (i: number) => channels[i],
  };
}

describe('Transient finder', () => {
  it('finds a subframe attack in channel two and converts file time to show time', () => {
    const a = audio(2);
    a.getChannelData(1)[48125] = -0.9;
    expect(nearestTransient(a, 4, 2)).toBeCloseTo((48125 / 48000) * 2, 10);
  });
  it('prefers the closer of two matching attacks and rejects noise and sustained energy', () => {
    const a = audio();
    expect(() => nearestTransient(a, 1, 0.5)).toThrow();
    a.getChannelData(1).fill(0.01);
    expect(() => nearestTransient(a, 1, 0.5)).toThrow();
    const data = a.getChannelData(0);
    data[16000] = data[24051] = 1;
    expect(nearestTransient(a, 1, 0.5)).toBeCloseTo(24051 / 48000, 10);
  });
  it('counts a partial final bin without returning attacks outside the search window', () => {
    const tail = audio();
    tail.getChannelData(0)[47970] = 1;
    expect(nearestTransient(tail, 1, 0.95)).toBeCloseTo(47970 / 48000, 10);
    const outside = audio();
    outside.getChannelData(0)[11880] = 1;
    expect(() => nearestTransient(outside, 1, 0.007)).toThrow();
  });
});
