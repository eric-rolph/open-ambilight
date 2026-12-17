import { describe, expect, it } from 'vitest';
import { createStackDemo, designStack, stackRecipes } from '../stackRecipes';
import { createShow } from '../presets';
import { CueStack } from '../cueStack';
import { ShowEngine } from '../engine';
import { Nightfall } from '../nightfall';
import { validateShow } from '../model';
import { demoMap, sceneNames } from '../score';

function timed(...rows: [number, string, number?][]) {
  const show = createShow('strip120');
  show.bpm = 120;
  show.duration = rows.at(-1)![0] + 1;
  show.cues = rows.map(([time, name, fade = 0], i) => ({
    ...structuredClone(show.cues[0]),
    time,
    name,
    fade,
    id: 'cue-' + i,
  }));
  return validateShow(show);
}

describe('Live stack recipe application', () => {
  it.each(['theatre', 'edm', 'band'])('keeps a named hold open until GO in %s', (id) => {
    const song = timed([0, 'Opening'], [1, 'Hold for applause'], [2, 'Drop']);
    expect(designStack(song, id).cues.every((c) => !c.trigger)).toBe(true);
  });
  it('replaces incoming triggers only, leaves the entry manual and makes a fully independent show', () => {
    const original = createStackDemo();
    original.cues[0].trigger = { kind: 'time', value: 4 };
    const saved = structuredClone(original);
    const cleared = designStack(original, 'manual');
    expect(new Set(stackRecipes.map((r) => r.id)).size).toBe(stackRecipes.length);
    for (const { id } of stackRecipes) {
      const result = designStack(original, id);
      expect(result.cues[0]).not.toHaveProperty('trigger');
      for (const c of result.cues) delete c.trigger;
      expect(result).toEqual(cleared);
      result.cues[0].layers[0].colors[0] = '#abcdef';
      result.fixtures[0].name = 'Edited';
      result.library![0].name = 'Edited';
    }
    expect(original).toEqual(saved);
    expect(() => designStack(original, 'unknown')).toThrow(/recipe/);
  });
  it('keeps fractional intervals and leaves unrepresentable lengths on GO instead of recalling early', () => {
    const show = timed(
      [0, 'Start', 1],
      [0.01, 'Too short'],
      [0.06, 'Boundary'],
      [0.1225, 'Eighth beat'],
      [0.25, 'Phrase'],
      [7200.25, 'Two hours'],
      [14401, 'Long'],
    );
    const time = designStack(show, 'time').cues.map((x) => x.trigger);
    const beats = designStack(show, 'beats').cues.map((x) => x.trigger);
    expect(time.map((t) => t?.value)).toEqual([undefined, undefined, 0.05, 0.0625, 0.1275, 7200, undefined]);
    expect(beats.map((t) => t?.value)).toEqual([
      undefined,
      undefined,
      undefined,
      0.125,
      0.255,
      undefined,
      undefined,
    ]);
    expect(time[2]?.kind).toBe('time');
    expect(beats[3]?.kind).toBe('beats');
  });
  it('lets a caller cue each section while keeping the internal rhythm with a band', () => {
    const song = timed(
      [0, 'Opening'],
      [3, 'Verse'],
      [7, 'Guitar fills'],
      [9, 'Hold for speech'],
      [15, 'Chorus'],
      [23, 'Chorus answer'],
      [47, 'Another phrase'],
    );
    expect(designStack(song, 'band').cues.map((c) => c.trigger?.value)).toEqual([
      undefined,
      undefined,
      8,
      undefined,
      undefined,
      16,
      undefined,
    ]);
  });
  it('maps Director sections in the notes and waits for a fresh kick after a short pickup', () => {
    const map = demoMap(120, 128);
    const song = timed(...map.moments.map((m, i): [number, string] => [m.time, 'Look ' + (i + 1)]));
    song.bpm = map.bpm;
    song.cues.forEach((c, i) => {
      c.notes = sceneNames[map.moments[i].scene] + ' · ' + map.moments[i].reason;
    });
    const live = designStack(song, 'edm');
    expect(live.cues.map((c) => c.trigger?.kind)).toEqual([
      undefined,
      'beats',
      'beats',
      undefined,
      'beats',
      'hit',
      'beats',
      undefined,
      undefined,
      'beats',
      'hit',
    ]);
    const stack = new CueStack(live.cues, 4);
    stack.go(0);
    const audio = new Nightfall();
    expect(stack.tick(10, 128)).toBe(false);
    expect(stack.tick(20, 128, audio.analysis(45, 1))).toBe(false);
    expect(stack.tick(30, 128, audio.analysis(44.95, 1))).toBe(false);
    expect(stack.tick(40, 128, audio.analysis(45, 1))).toBe(true);
    expect(stack.current).toBe(5);
  });
  it('does not mistake an early kick in a long build or a production note for the drop', () => {
    const song = timed([0, 'Build'], [12, 'Drop'], [13, 'Fill'], [13.4, 'Scene 2']);
    song.cues[2].notes = 'Look for the next drop in four bars.';
    expect(designStack(song, 'edm').cues.map((c) => c.trigger?.kind)).toEqual([
      undefined,
      'beats',
      'beats',
      undefined,
    ]);
  });
  it('respects spoken holds, scene changes and overlapping fades when assigning theatre follows', () => {
    const song = timed(
      [0, 'Act 1', 2],
      [2, 'Key', 1],
      [4.5, 'Fill', 4],
      [6, 'Crossfade'],
      [7, 'Scene 2'],
      [14, 'Text'],
      [16, 'Bows'],
    );
    const links = designStack(song, 'theatre').cues.map((c) => c.trigger);
    expect(links).toEqual([
      undefined,
      { kind: 'follow', value: 0 },
      { kind: 'follow', value: 1.5 },
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe('Nightfall · Curtain call', () => {
  it.each(['strip120', 'amphitheatre'] as const)('keeps every call in the same position on %s', (rig) => {
    const source = createStackDemo('sandstone'),
      show = createStackDemo(rig);
    const schedule = (s: typeof show) =>
      s.cues.map(({ name, trigger, fade, time }) => ({ name, trigger, fade, time }));
    expect(schedule(show)).toEqual(schedule(source));
    expect(show.cues[0].notes).toContain('GO with Synth study at zero.');
    expect(source.cues[0].notes).toContain('GO with Synth study at zero.');
    expect(show.duration).toBe(source.duration);
    expect(show.bpm).toBe(source.bpm);
    expect(validateShow(JSON.parse(JSON.stringify(show)))).toEqual(show);
    for (const cue of show.cues) {
      for (const l of cue.layers)
        expect(
          show.fixtures.some((f) => f.enabled && (l.mask ? l.mask.includes(f.id) : l.target === f.group)),
        ).toBe(true);
    }
  });
  it('paints distinct looks on all 120 pixels with no sound, with a quiet pickup before both strong returns', () => {
    const show = createStackDemo('strip120');
    expect(show.fixtures).toHaveLength(1);
    const strip = show.fixtures[0];
    expect(strip.ledCount).toBe(120);
    expect(show.library!.every((x) => x.kind === 'color')).toBe(true);
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    const audio = new Nightfall().analysis(0, 0);
    audio.active = false;
    const unique = new Set<string>();
    const brightness = show.cues.map((cue) => {
      expect(cue.layers.every((l) => l.target === 'center' && !l.movement && !l.point)).toBe(true);
      const frame = engine.render({ show, cue, time: cue.time, mix: 1, blackout: false, audio });
      const rgb = frame.rgb.get(strip.id)!;
      expect(rgb.length).toBe(360);
      expect(Math.max(...rgb)).toBeGreaterThan(18);
      expect(new Set(rgb).size).toBeGreaterThan(9);
      unique.add(rgb.join(','));
      return rgb.reduce((a, v) => a + v, 0);
    });
    expect(unique.size).toBe(20);
    for (const i of [8, 17]) expect(brightness[i]).toBeGreaterThan(brightness[i - 1] * 3);
  });
  it('lights all 400 festival fixtures in the opening and gives the matrix its own score', () => {
    const show = createStackDemo('amphitheatre');
    expect(show.fixtures).toHaveLength(400);
    const screens = show.fixtures.filter((f) => f.kind === 'matrix');
    expect(screens).toHaveLength(128);
    const audio = new Nightfall();
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    for (const cue of show.cues) {
      const frame = engine.render({
        show,
        cue,
        time: cue.time,
        mix: 1,
        blackout: false,
        audio: audio.analysis(cue.time, 1),
      });
      const fixtures = cue.time === 0 ? show.fixtures : screens;
      expect(fixtures.filter((f) => !frame.rgb.get(f.id)?.some((x) => x > 0))).toEqual([]);
      expect(cue.layers.filter((l) => l.target === 'center')).toHaveLength(2);
    }
    const wings = show.cues[0].layers.filter((l) => l.target === 'wings').flatMap((l) => l.mask!);
    expect(wings.length).toBe(48);
    expect(new Set(wings).size).toBe(48);
  });
  it('lights both aerial pipes in the opening when stopped, keeps usable targets and creates editable palettes', () => {
    const show = createStackDemo();
    expect(validateShow(JSON.parse(JSON.stringify(show)))).toEqual(show);
    expect(show.cues.filter((c) => !c.trigger).map((c) => c.time)).toEqual([0, 75, 118.125]);
    expect(new Set(show.cues.map((c) => c.trigger?.kind))).toEqual(
      new Set([undefined, 'follow', 'time', 'beats', 'hit']),
    );
    expect(show.library?.filter((x) => x.kind === 'point')).toHaveLength(2);
    for (const cue of show.cues) {
      expect(cue.notes.length).toBeGreaterThan(35);
      for (const layer of cue.layers)
        expect(show.fixtures.some((f) => f.enabled && f.group === layer.target)).toBe(true);
    }
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    const audio = new Nightfall().analysis(0, 0);
    audio.active = false;
    const frame = engine.render({ show, cue: show.cues[0], time: 0, mix: 1, blackout: false, audio });
    for (const f of show.fixtures.filter((f) => f.group === 'truss' || f.group === 'rim')) {
      expect(Math.max(...frame.rgb.get(f.id)!)).toBeGreaterThan(120);
      expect(frame.aim.get(f.id)?.tilt).toBeGreaterThan(55);
    }
  });
  it.each([24, 30, 60, 97])(
    'runs the complete stack at %i Hz with both real Nightfall kick returns',
    (hz) => {
      const show = createStackDemo(),
        audio = new Nightfall(show.bpm),
        stack = new CueStack(show.cues);
      const calls = [0];
      stack.go(0);
      for (let frame = 1; frame <= hz * show.duration; frame++) {
        const t = frame / hz,
          ms = t * 1000;
        const next = show.cues[stack.next];
        if (next && !next.trigger && t >= next.time) {
          expect(stack.go(ms)).toBe(true);
          calls.push(t);
        } else if (stack.tick(ms, show.bpm, audio.analysis(t, 1))) calls.push(t);
      }
      expect(calls).toHaveLength(show.cues.length);
      for (const [i, cue] of show.cues.entries()) {
        expect(calls[i]).toBeGreaterThanOrEqual(cue.time - 1e-6);
        expect(calls[i] - cue.time).toBeLessThan(cue.trigger?.kind === 'hit' ? 1 / hz : 0.25);
      }
      expect(stack.next).toBe(-1);
    },
  );
  it('holds for the caller if no input is available', () => {
    const stack = new CueStack(createStackDemo().cues, 7);
    stack.go(0);
    for (let t = 1000; t <= 10000; t += 1000) expect(stack.tick(t, 128)).toBe(false);
    expect(stack.status).toBe('Waiting for audio');
    expect(stack.go(10100)).toBe(true);
    expect(stack.current).toBe(8);
  });
});
