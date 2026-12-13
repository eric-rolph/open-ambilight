import { describe, expect, it, vi } from 'vitest';
vi.mock('../studio/ui', async (importOriginal) => {
  vi.stubGlobal('document', { getElementById: () => null });
  try {
    return { ...(await importOriginal<typeof import('../studio/ui')>()), icon: () => '' };
  } finally {
    vi.unstubAllGlobals();
  }
});
import { StudioAudio } from '../studio/audio';
import { Director } from '../studio/director';
import { toStrip } from '../studio/engine';
import { type AppSettings } from '../types';
import { cueAt } from '../studio/model';
import { fixture } from '../studio/presets';
import { MusicRig, forRig } from './musicRig';
import {
  CueEditor,
  fitScore,
  readScore,
  SilentClock,
  type Score,
  writeScore,
  targets,
  review,
  type Scope,
} from './musicTimeline';
import { parseRevision } from '../studio/revision';
import { cueForm, reviewView } from './musicView';

function session() {
  const settings = {
    ledCount: 54,
    stageLayout: {
      fixtures: [fixture('strip', 'center', 0.5, 0.5, 0.5, { ledCount: 38 }), fixture('ring', 'rim')],
      presetName: 'Test',
      stageSource: 'auto',
      activeHolidayId: '',
      useSpatialMapping: true,
    },
  } satisfies Pick<AppSettings, 'stageLayout' | 'ledCount'>;
  const rig = new MusicRig();
  rig.sync(settings, false);
  const audio = new StudioAudio();
  audio.pause();
  const d = new Director(audio, rig.show, () => {});
  const score: Score = { ...d.snapshot, name: 'Test', bpm: d.bpm };
  function render(time: number) {
    audio.seek(time);
    const analysis = d.update(audio.tick(), time * 1000 + 1, time);
    return rig.render({ time, cue: d.cue, mix: 1, audio: analysis, blackout: false });
  }
  return { settings, rig, d, score, render };
}

describe('Classic music routing', () => {
  it('executes the Studio score at strip resolution and reacts to actual cue changes', async () => {
    const { settings, rig, d, score, render } = session();
    expect(score.cues.length).toBeGreaterThan(6);
    const start = render(1).pixels;
    expect(start).toHaveLength(54);
    const drop = render(45.4).pixels;
    expect(drop).not.toEqual(start);
    expect(Math.max(...drop.flat())).toBeGreaterThan(0.3);
    expect(drop.flat().every((x) => x >= 0 && x <= 1)).toBe(true);
    expect(rig.sync(settings, false)).toBe(false);
    settings.ledCount = 480;
    expect(rig.sync(settings, false)).toBe(true);
    expect(render(46).pixels).toHaveLength(480);
    d.direction.style = 'velvet';
    await d.design(true);
    expect(d.cues[0].layers).not.toEqual(score.cues[0].layers);
    expect(d.concept.model).toBe('');
  });
  it('regenerates projections after geometry changes, leaves non-primary fixtures off the strip', () => {
    const { settings, rig, render } = session();
    settings.stageLayout.fixtures[0].outputTarget = 'wled';
    settings.stageLayout.fixtures[1].enabled = false;
    expect(rig.sync(settings, true)).toBe(true);
    const frame = render(46);
    expect(frame.pixels.flat().every((v) => v === 0)).toBe(true);
    expect(frame.rendered).toHaveLength(2);
    expect(frame.rendered[0].pixels.flat().some((v) => v > 0)).toBe(true);
    expect(frame.rendered[0].pixels.flat().every((v) => v >= 0 && v <= 1)).toBe(true);
    settings.stageLayout.fixtures[1].enabled = true;
    settings.stageLayout.fixtures[1].x = 0.81;
    expect(rig.sync(settings, true)).toBe(true);
    expect(
      render(47)
        .pixels.flat()
        .some((v) => v > 0),
    ).toBe(true);
    expect(rig.sync(settings, true)).toBe(false);
  });
  it('keeps thin Festival rails valid without modifying Designer geometry', () => {
    const { settings, rig, render } = session();
    settings.stageLayout.fixtures[0].height = 0.00055;
    settings.stageLayout.fixtures[1].width = 0.0002;
    rig.sync(settings, true);
    const frame = render(46);
    expect(frame.rendered[0].fixture.height).toBe(0.00055);
    expect(frame.show.fixtures[0].height).toBe(0.001);
    expect(frame.show.fixtures[1].width).toBe(0.001);
  });
  it('matches Studio sampling with large outputs across many fixture boundaries', () => {
    const { settings, rig, render } = session();
    settings.stageLayout.fixtures = Array.from({ length: 500 }, (_, i) =>
      fixture('matrix', 'center', 0.3, 0.5, 0.5, {
        ledCount: 500,
        outputTarget: i % 7 === 0 ? 'wled' : 'primary',
        enabled: i % 5 !== 0,
      }),
    );
    settings.ledCount = 1714;
    rig.sync(settings, true);
    const primary = rig.show.fixtures.filter((f) => f.outputTarget === 'primary');
    const a = render(45);
    expect(a.pixels).toEqual(toStrip(a.frame, primary, settings.ledCount));
    const b = render(62);
    expect(b.pixels).toBe(a.pixels);
    expect(b.pixels).toEqual(toStrip(b.frame, primary, settings.ledCount));
    settings.ledCount = 5003;
    settings.stageLayout.fixtures.length = 2;
    rig.sync(settings, true);
    const c = render(105);
    expect(c.pixels).toEqual(toStrip(c.frame, rig.show.fixtures.slice(1), settings.ledCount));
  });
  it('never widens named masks to unselected Designer fixtures', () => {
    const { rig, score } = session();
    const cue = score.cues[0];
    cue.layers[0].mask = ['unrelated-rig'];
    const routed = forRig(cue, rig.show.fixtures, true);
    expect(routed.layers[0].mask).toEqual([]);
    expect(cue.layers[0].mask).toEqual(['unrelated-rig']);
  });
});
describe('Classic music cue editing', () => {
  it('reviews returns by musical section and layer name before one undoable edit', () => {
    const { score, rig } = session();
    const origin = score.cues[0].layers[0];
    origin.name = 'Lead <test>';
    origin.level = 0.8;
    score.cues[0].notes = 'Drop · Opening hit';
    score.cues[2].notes = 'Drop · Shifted motif';
    score.cues[2].layers[0].name = origin.name;
    score.cues[2].layers[0].level = 0.4;
    score.cues[2].layers[0].mask = [];
    score.cues[1].notes = 'Build · Hold';
    score.cues[1].layers[0].name = origin.name;
    const original = structuredClone(score);
    const scope: Scope = { cue: 0, layer: 0, span: 'section', target: 'named' };
    expect(targets(score, scope)).toEqual([
      { index: 0, layer: 0 },
      { index: 2, layer: 0 },
    ]);
    const revision = parseRevision('20% dimmer, opening fan, cyan blue amber, fade 2', origin);
    const draft = review(score, scope, revision);
    expect(score).toEqual(original);
    expect(draft.cues[1]).toBe(score.cues[1]);
    expect(draft.cues[2].layers[0].mask).toEqual([]);
    expect(draft.cues[2].layers[0].movement).toBe('canopy');
    expect(draft.cues[2].layers[0].level).toBeCloseTo(0.32);
    expect(draft.cues[2].fade).toBe(2);
    const html = reviewView(draft, 0, 'Review');
    expect(html).toContain('Lead &lt;test&gt;');
    expect(html).not.toContain('<test>');
    const edit = new CueEditor(score);
    edit.apply(draft);
    expect(readScore(writeScore(edit.score, rig.show, false)).cues[2].layers[0].level).toBeCloseTo(0.32);
    edit.undo();
    expect(edit.score).toEqual(original);
    expect(edit.canRedo).toBe(true);
    edit.redo();
    expect(edit.score.cues).toBe(draft.cues);
    expect(() => edit.apply(draft)).toThrow();
    edit.undo();
    edit.edit(0, (c) => {
      c.name = 'Revised';
    });
    expect(edit.canRedo).toBe(false);
  });
  it('limits edits to the selected range and assigned groups, preserving masks', () => {
    const { score } = session();
    for (const c of score.cues) for (const l of c.layers) l.target = 'floor';
    score.cues[2].layers[0].mask = [];
    const scope: Scope = { cue: 1, layer: 0, span: 'through', last: 2, target: 'floor' };
    const draft = review(score, scope, { movement: 'hold', speedFactor: 0.55 });
    expect(draft.changes.every((c) => c.index === 1 || c.index === 2)).toBe(true);
    expect(draft.changes.some((c) => c.index === 2 && c.layer === 0)).toBe(false);
    expect(draft.cues[0]).toBe(score.cues[0]);
    expect(draft.cues[3]).toBe(score.cues[3]);
    expect(() => review(score, { ...scope, last: 0 }, { speed: 1 })).toThrow();
    expect(() => review(score, { ...scope, target: 'rim' }, { speed: 1 })).toThrow();
    expect(() => review(score, scope, { fade: -1 })).toThrow();
    expect(() => review(score, scope, { target: 'all' } as never)).toThrow();
    const form = cueForm(score.cues[2], 2, 0, score.duration, score.cues, ['floor']);
    expect(form).toContain('Named selection');
    expect(form).not.toContain('data-m="lights"');
  });
  it('moves only the next boundary for a hold, validates neighbours and preserves the song end', () => {
    const { score } = session();
    const e = new CueEditor(score);
    const duration = score.cues[1].time * 0.85;
    e.hold(0, duration);
    expect(e.score.cues[1].time).toBeCloseTo(duration);
    expect(e.score.cues[2]).toBe(score.cues[2]);
    expect(() => e.hold(0, score.cues[2].time)).toThrow();
    expect(() => e.hold(score.cues.length - 1, 1)).toThrow();
    expect(() => e.hold(1, NaN)).toThrow();
    expect(() =>
      e.edit(0, (c) => {
        c.layers[0].name = ' ';
      }),
    ).toThrow();
    e.undo();
    expect(e.score).toEqual(score);
  });
  it('edits without mutating Director cues, round trips Studio JSON and scales timings', () => {
    const { rig, score } = session();
    const edit = new CueEditor(score);
    const i = edit.add(2.25);
    edit.edit(i, (c) => {
      c.name = 'New accent';
      c.layers[0].colors[1] = '#123456';
      c.fade = 0.4;
    });
    expect(score.cues.some((c) => c.name === 'New accent')).toBe(false);
    const imported = readScore(writeScore(edit.score, rig.show, false));
    expect(imported.cues[i].layers[0].colors[1]).toBe('#123456');
    expect(imported.cues[i].time).toBe(2.25);
    const fitted = fitScore(imported, 240);
    expect(fitted.cues[i].time).toBe(4.5);
    expect(fitted.cues[i].fade).toBe(0.8);
    edit.remove(i);
    expect(edit.score.cues).toEqual(score.cues);
    edit.undo();
    expect(edit.score.cues[i].name).toBe('New accent');
    expect(cueAt(edit.score.cues, 2.25)).toBe(i);
  });
  it('rejects overlapping cues and invalid imports before changing playback', () => {
    const { score, rig } = session();
    const edit = new CueEditor(score);
    expect(() => edit.add(0)).toThrow();
    expect(() =>
      edit.edit(1, (c) => {
        c.time = 0;
      }),
    ).toThrow();
    expect(() => edit.remove(0)).toThrow();
    expect(edit.score).toEqual(score);
    const bad = JSON.parse(writeScore(score, rig.show, false));
    bad.cues[2].layers[0].colors[0] = 'invalid';
    expect(() => readScore(JSON.stringify(bad))).toThrow();
  });
  it('replays a 6 minute imported show on its own clock and pauses at the exact end', () => {
    const clock = new SilentClock(360, 132);
    clock.play(1234);
    expect(clock.read(131234, false)).toBe(130);
    clock.pause(132234, false);
    expect(clock.read(200000, false)).toBe(131);
    expect(clock.analysis(60).beatCount).toBe(132);
    clock.seek(359, 250000);
    clock.play(250000);
    expect(clock.read(251400, true)).toBeCloseTo(0.4);
    expect(clock.read(251400, false)).toBe(360);
    expect(clock.playing).toBe(false);
  });
});
