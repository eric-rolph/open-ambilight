import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { followsArcColor, visibleColors } from '../arcColor';
import { neutralArc } from '../arcLook';
import { exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { ShowEngine } from '../engine';
import { makeExecutor } from '../executorDesign';
import { validateShow, type Cue, type Show } from '../model';
import { autoPatch } from '../patch';
import { LiveLooks } from '../playbacks';
import { createShow, fixture, makeLayer, palettes } from '../presets';

function setup() {
  const show = createShow('blank');
  const targets = ['truss', 'wings', 'center'] as const;
  show.fixtures = autoPatch(targets.map((target, i) => fixture('moving_head', target, 0.15 + i * 0.3)));
  show.master = 1;
  const cue = show.cues[0];
  cue.arc = { ...neutralArc(), palette: 'jade', locked: true };
  cue.layers = targets.map((target) => makeLayer({ target, effect: 'solid', level: 1, signal: 'off' }));
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const rgb = (c: Cue, time = 0, previous?: Cue) => {
    const frame = engine.render({
      cue: c,
      show,
      time,
      mix: previous ? 0.5 : 1,
      previous,
      blackout: false,
      audio: EMPTY_AUDIO_ANALYSIS,
    });
    return show.fixtures.map((f) => [...frame.rgb.get(f.id)!]);
  };
  return { show, cue, rgb, live: new LiveLooks() };
}

describe('Live looks over Song arc', () => {
  it('switches live colors on only the chosen fixtures, without shifting authored roles', () => {
    const { cue, rgb, live } = setup();
    const stored = structuredClone(cue);
    const original = rgb(cue);
    live.setTarget('truss');
    const colors = [0, 6, 9].map((i) => {
      live.edit({ colors: [...palettes[i].colors], level: 1 });
      const look = live.overlay(cue);
      expect(visibleColors(look, look.layers[0])).toEqual(palettes[i].colors);
      const next = rgb(look);
      expect(next.slice(1)).toEqual(original.slice(1));
      return next[0].join();
    });
    expect(new Set(colors).size).toBe(3);
    live.setTarget('center');
    live.edit({ colors: ['#ff0000', '#ff0000', '#ff0000'], effect: 'solid' });
    const next = rgb(live.overlay(cue));
    expect(next[2]).toEqual([255, 0, 0]);
    expect(next[0].join()).toBe(colors[2]);
    expect(next[1]).toEqual(original[1]);
    live.release();
    expect(rgb(live.overlay(cue)).slice(1)).toEqual(original.slice(1));
    live.release(true);
    expect(cue).toEqual(stored);
    expect(rgb(live.overlay(cue))).toEqual(original);
  });

  it('keeps a live color across a Source to locked arc fade, including later intensity changes', () => {
    const { cue, show, rgb, live } = setup();
    const source = show.cues[1];
    delete source.arc;
    live.edit({ colors: ['#ff0000', '#ff0000', '#ff0000'], level: 1 });
    const red = show.fixtures.map(() => [255, 0, 0]);
    expect(rgb(live.overlay(source))).toEqual(red);
    live.edit({ speed: 1.6, level: 1 });
    expect(rgb(live.overlay(cue), 0, live.overlay(source))).toEqual(red);
    expect(cue.arc?.locked).toBe(true);
    expect(source.arc).toBeUndefined();
  });

  it('does not pin motion-only edits and lets a live rainbow use its native spectrum', () => {
    const { cue, rgb, live } = setup();
    const original = rgb(cue);
    live.setTarget('truss');
    live.edit({ movement: 'circle' });
    const motion = live.overlay(cue);
    expect(followsArcColor(motion, motion.layers[0])).toBe(true);
    expect(rgb(motion).slice(1)).toEqual(original.slice(1));
    live.edit({ effect: 'rainbow', level: 1 });
    const rainbow = live.overlay(cue);
    expect(followsArcColor(rainbow, rainbow.layers[0])).toBe(false);
    expect(rgb(rainbow)[0]).not.toEqual(rgb(rainbow, 0.9)[0]);
    expect(rgb(rainbow).slice(1)).toEqual(original.slice(1));
  });

  it('preserves recorded roles after renaming, snapshots and reload in JSON and production ZIPs', async () => {
    const { cue, show, rgb, live } = setup();
    const previous = rgb(cue);
    live.setTarget('truss');
    live.edit({ colors: ['#dd11aa', '#dd11aa', '#dd11aa'], level: 1 });
    const expected = rgb(live.overlay(cue));
    expect(expected.slice(1)).toEqual(previous.slice(1));
    live.record(cue);
    cue.layers[0].name = 'Encore';
    cue.layers[1].name = 'Live · Full rig';
    show.executors = [makeExecutor(1, [cue])];
    const verify = (s: Show) => {
      for (const c of [s.cues[0], s.executors![0].steps[0]]) {
        expect(c.layers[0]).toMatchObject({ name: 'Encore', liveOverlay: true, keepColor: true });
        expect(rgb(c)).toEqual(expected);
      }
    };
    verify(validateShow(JSON.parse(JSON.stringify(show))));
    verify(importBundle(createShow('blank'), await readBundle(new Blob([productionZip(show)]))));
  });

  it('validates the optional live marker on source layers, snapshots and bundles', () => {
    const { cue, show } = setup();
    cue.layers[0].liveOverlay = false;
    show.executors = [makeExecutor(1, [cue])];
    const encoded = exportBundle(validateShow(show), 'show');
    for (const value of [1, 0, 'false', null, [], {}]) {
      const malformed = JSON.parse(encoded);
      malformed.cues[0].layers[0].liveOverlay = value;
      expect(() => parseBundle(JSON.stringify(malformed))).toThrow();
      const playback = structuredClone(show);
      Object.assign(playback.executors![0].steps[0].layers[0], { liveOverlay: value });
      expect(() => validateShow(playback)).toThrow();
    }
  });
});
