import { describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { fileProbe } from '../studio/fileProbe';
import type { Stage } from '../studio/stage';
import { PairedWalls } from '../studio/cadStageRenderer';
import { neutralArc } from '../studio/arcLook';
import { neutralGrade } from '../studio/balance';
import type { Frame } from '../studio/engine';
import type { Show } from '../studio/model';
import { nightfallRecordingShow } from '../studio/nightfallRecording';
import { createShow, fixture } from '../studio/presets';
import { whoElseShow } from '../studio/whoElse';
import { bindWall } from '../studio/projectWall';
import { DemoWall, DemoWallSource, projectWallFrame } from './demo';
import { panelPlot } from './panelPlot';
import { arrange, lookPresets, stockPalette, wallFrame, type Score } from './score';

const edit = (): Score => ({
  format: 'open-ambilight/walls-1',
  scenes: [{ ...arrange()[0], look: 14, speed: 100, gain: 80, laser: 'braid' }],
  mask: 1, mesh: true, mix: 75,
});

function frame(show: Show): Frame {
  return { aim: new Map(), rgb: new Map(show.fixtures.map(f => [f.id, new Uint8Array(3 * f.ledCount).fill(45)])) };
}

function sideScreens() {
  const s = createShow('blank');
  s.beatSha256 = 'c'.repeat(64);
  s.beatOffset = .1;
  s.bpm = 90;
  s.venue = { width: 30, height: 10, depth: 15 };
  s.levels = { ...s.levels, center: 0, truss: .5, wings: .85 };
  s.fixtures = [
    fixture('matrix', 'truss', .25, .5, .8, { rotation: 90, width: .6, height: .2 }),
    fixture('matrix', 'wings', .75, .5, .7, { width: .2, height: .6 }),
    fixture('matrix', 'center', 0, .5, .5, { enabled: false }),
    fixture('strip', 'center', 1, 1, 1),
  ];
  s.wallScore = bindWall(s, edit());
  return s;
}

describe('wall score on the stage', () => {
  it('recognizes only original color pairs for the selected generator, regardless of pins or timing', () => {
    for (const cut of [...lookPresets(), ...arrange(), ...arrange('scenic'), ...arrange('original')]) {
      expect(stockPalette({ ...cut, ink: cut.ink.toUpperCase() })).toBe(true);
      expect(stockPalette({ ...cut, flare: '#ffffff' })).toBe(false);
    }
    expect(stockPalette({ ...lookPresets()[15], look: 11 })).toBe(false);
  });
  it('uses measured levels only for the linked recording and rejects a detached edit', () => {
    const custom = sideScreens(), at = arrange()[2].time;
    const source = new DemoWallSource(), score = edit();
    const recording = nightfallRecordingShow();
    expect(projectWallFrame(recording, score, at)).toEqual(wallFrame(score.scenes, at));
    expect(projectWallFrame(recording, score, at).photo).toBeDefined();
    const cut = projectWallFrame(custom, score, at);
    expect(cut.photo).toBeUndefined();
    expect(cut.stems).toEqual([0, 0, 0]);
    expect(cut.beats).toBeCloseTo(1.5 * at);
    expect(projectWallFrame(custom, score, custom.duration - 1.25).gain).toBe(40);
    custom.wallScore!.score.events = [{ time: at, kind: 2, strength: .8 }];
    expect(source.sample(custom, at, true)?.frame.photo?.kind).toBe(2);
    expect(source.sample(custom, at, false)?.frame.photo).toBeUndefined();
    expect(source.sample({ ...custom, duration: 90 }, at, true)).toBeUndefined();
    expect(source.sample({ ...custom, beatSha256: 'a'.repeat(64) }, at, true)).toBeUndefined();
  });

  it('drives the monitor and the stage from the same measured file bands without changing the patch', () => {
    const show = sideScreens(), score = show.wallScore!.score, pixels = frame(show);
    const before = structuredClone([score, pixels]);
    const gpu = { layer: new EventTarget(), surface: undefined };
    const wall = new DemoWall({ gpu } as unknown as Stage);
    const rate = 48000;
    const pcm = Float32Array.from({ length: rate * 3 }, (_, i) => {
      const t = i / rate;
      const hz = t >= .5 && t < .8 ? 93.75 : t >= 1.5 && t < 1.8 ? 7500 : t >= 2.5 ? 1500 : 0;
      return .2 * Math.sin(2 * Math.PI * hz * t);
    });
    const probe = fileProbe({
      sampleRate: rate, duration: pcm.length / rate, length: pcm.length, numberOfChannels: 1,
      getChannelData: () => pcm,
      copyFromChannel: (dest, _, start = 0) => dest.set(pcm.subarray(start, start + dest.length)),
      copyToChannel: () => { throw Error('Unexpected write to the recording'); },
    }, show.bpm, show.beatOffset!, 1);
    for (const t of [.25, .5, 1.5, 2.5, .5]) {
      const audio = probe(t), monitor = projectWallFrame(show, score, t, audio);
      expect(monitor.stems).toEqual([audio.kickOnset, audio.bass, Math.max(audio.mid, audio.treble)]);
      if (t === .25) expect(monitor.stems).toEqual([0, 0, 0]);
      if (t === .5) expect(monitor.stems[0]).toBeGreaterThan(.9);
      if (t === 1.5) expect(monitor.stems[2]).toBeGreaterThan(Math.max(audio.bass, audio.mid));
      if (t === 2.5) expect(monitor.stems[2]).toBeGreaterThan(Math.max(audio.bass, audio.treble));
      const seen = vi.fn(f => f);
      wall.attach(show, t, false, undefined, pixels, seen, audio);
      expect(seen.mock.calls[0][0]).toMatchObject({
        stems: monitor.stems, beats: monitor.beats, amount: monitor.amount, photo: undefined,
      });
      wall.detach();
    }
    expect([score, pixels]).toEqual(before);
  });

  it('isolates the custom spectrum from other songs, stale links and the measured Nightfall score', () => {
    const show = sideScreens(), draft = edit(), at = arrange()[2].time;
    const audio = { ...EMPTY_AUDIO_ANALYSIS, active: true, bass: .5, kickOnset: 1, mid: .7, treble: .2 };
    const view = (s: Show, a = audio) => projectWallFrame(s, draft, at, a);
    expect(view({ ...show, wallScore: undefined }).stems).toEqual([1, .5, .7]);
    expect(view({ ...show, wallScore: undefined, beatSha256: undefined }).stems).toEqual([0, 0, 0]);
    expect(view({ ...show, beatSha256: 'b'.repeat(64) }).stems).toEqual([0, 0, 0]);
    expect(view({ ...show, duration: 80 }).stems).toEqual([0, 0, 0]);
    expect(view(show, { ...audio, active: false }).stems).toEqual([0, 0, 0]);
    expect(view(show, { ...audio, bass: -1, kickOnset: 2, mid: NaN }).stems).toEqual([1, 0, .2]);
    expect(view(show).photo).toBeUndefined();
    expect(projectWallFrame(show, draft, at).stems).toEqual([0, 0, 0]);
    const night = nightfallRecordingShow();
    night.wallScore = bindWall(night, draft);
    night.name = 'Touring edition';
    expect(view(night)).toEqual(wallFrame(draft.scenes, at));
  });

  it('maps a single image over rotated screens, gaps and depth, retaining crop through fader changes', () => {
    const show = sideScreens(), plot = panelPlot(show)!;
    expect(plot.instances).toHaveLength(16);
    const [x, y, z, fader, ux, uy, vx, vy] = plot.instances;
    expect([x, y, fader]).toEqual([.25, .5, .5]);
    expect(z).toBeCloseTo(.8);
    expect(ux).toBeCloseTo(0);
    expect(uy).toBeCloseTo(.6);
    expect(vx).toBeCloseTo(-.2);
    expect(vy).toBeCloseTo(0);
    // Left edge at .15, right edge .85, in a venue 30 m wide.
    expect(plot.crop[0]).toBeCloseTo(.5);
    expect(plot.crop[1]).toBeCloseTo(.5);
    expect(plot.crop[2]).toBeCloseTo(30 / 21);
    expect(plot.crop[3]).toBeCloseTo(20 / 21);
    show.levels.truss = 0;
    const dim = panelPlot(show)!;
    expect(dim.crop).toEqual(plot.crop);
    expect(dim.instances[3]).toBe(0);
    expect(dim.instances[11]).toBeCloseTo(.85);
    show.levels.wings = 0;
    expect(panelPlot(show)).toBeUndefined();
  });

  it('skips nonrectangular projections, mismatched frame buffers and unsupported rigs', () => {
    const s = sideScreens(), pixels = frame(s), source = new DemoWallSource();
    Object.assign(s.fixtures[0], { projection: [{ x: .1, y: .2 }] });
    expect(source.sample(s, 1, false, undefined, pixels)?.frame.plot?.instances).toHaveLength(8);
    pixels.rgb.set(s.fixtures[1].id, new Uint8Array(3));
    expect(source.sample(s, 1, true, undefined, pixels)).toBeUndefined();
    const strip = createShow('strip120');
    strip.beatSha256 = s.beatSha256;
    strip.wallScore = bindWall(strip, edit());
    expect(source.sample(strip, 1, true)).toBeUndefined();
    expect(source.renderShow(strip)).toBe(strip);
  });

  it('lets custom video run on its own while respecting blackouts, explicit mutes and VJ ownership', () => {
    const s = sideScreens(), source = new DemoWallSource(), q = s.cues[0];
    const read = () => source.sample(s, 1, false)?.frame;
    q.layers.forEach(l => l.enabled = false);
    expect(read()?.look).toBe(14);
    q.program = { pinned: ['layers'] };
    expect(read()).toBeUndefined();
    delete q.program;
    q.arc = { ...neutralArc(), level: 0 };
    expect(read()).toBeUndefined();
    delete q.arc;
    const mute = { ...neutralGrade, gain: 0 };
    q.balance = { truss: mute };
    expect(read()?.plot?.instances[3]).toBe(0);
    expect(read()?.plot?.instances[11]).toBeCloseTo(.85);
    q.balance.matrix = mute;
    expect(read()).toBeUndefined();
    delete q.balance;
    q.videoCall = { compositionId:'1', deckId:'2', columnId:'3', deck:'Media', column:1, label:'VJ' };
    expect(read()).toBeUndefined();
    delete q.videoCall;
    expect(read()?.look).toBe(14);
    s.master = 0;
    expect(read()).toBeUndefined();
    expect(source.renderShow(s)).toBe(s);
  });

  it('keeps the original lyric cuts reserved after renaming the show and binding a wall score', () => {
    const s = whoElseShow();
    s.name = 'On the road';
    s.beatSha256 = 'b'.repeat(64);
    s.wallScore = bindWall(s, edit());
    const source = new DemoWallSource();
    expect(source.sample(s, 0, false)).toBeUndefined();
    expect(source.sample(s, 30.6, false)).toBeUndefined();
    const read = () => source.sample(s, 51.5, false)!.frame;
    const shot = s.wallScore.score.scenes[0];
    expect(read()).toMatchObject({ look: 14, ink: shot.ink, flare: shot.flare });
    const screen = s.cues.findLast(c => c.time <= 51.5)!.layers.find(l => l.name.startsWith('Screen · '))!;
    screen.program = { pinned: ['colors'] };
    expect(read()).toMatchObject({ ink: screen.colors[0], flare: screen.colors[1] });
    expect(read().authoredScreen).toBeUndefined();
    delete screen.program;
    s.name = 'Who Else Did You Tell';
    delete s.wallScore;
    expect(read().authoredScreen).toBe(true);
    expect(source.sample(s, 51.5, false, undefined, undefined,
      f => ({ ...f, ink: '#334455' }))!.frame.authoredScreen).toBeUndefined();
  });

  it('preserves a renamed touring or arena score, giving temporary previews and explicit pixels precedence', () => {
    for (const venue of ['amphitheatre', 'arena'] as const) {
      const s = nightfallRecordingShow(venue);
      s.name = 'On tour';
      s.wallScore = bindWall(s, edit());
      const pixels = frame(s), source = new DemoWallSource(), process = vi.fn(f => f);
      const before = structuredClone(s);
      const rendered = source.sample(s, 32, true, undefined, pixels, process)!;
      expect(rendered.frame.look).toBe(14);
      expect(rendered.frame.source).toBeUndefined();
      expect(rendered.arena).toBe(venue === 'arena');
      expect(source.renderShow(s).effects?.filter(c => c.kind === 'laser')).toMatchObject([{pattern: 'braid'}]);
      expect(source.sample(s, 32, false, { ...edit(), scenes: arrange() }, pixels)!.frame.look).toBe(13);
      expect(source.renderShow(s)).toBe(s);
      expect(source.sample(s, 32, false, undefined, pixels)!.frame.look).toBe(14);
      pixels.matrixImage = true;
      expect(source.sample(s, 32, true, undefined, pixels, process)).toBeUndefined();
      expect(source.renderShow(s)).toBe(s);
      expect(process).toHaveBeenCalledOnce();
      expect(s).toEqual(before);
    }
  });

  it('shows first attachment and removal both ways, with no flash, effect or pixel leakage', () => {
    const s = sideScreens(), bare = structuredClone(s);
    delete bare.wallScore;
    const source = new PairedWalls(), a = frame(bare), b = frame(s);
    const before = structuredClone([s, bare, a, b]);
    const left = source.show(bare, s, a, b, 5)!;
    expect(left.source).toBe('project + fixtures');
    expect(left.original).toBeUndefined();
    expect(left.proposed!.look).toBe(14);
    expect(left.proposed!.photo).toBeUndefined();
    expect(left.leftShow).toBe(bare);
    expect(left.rightShow?.effects).toMatchObject([{ pattern: 'braid' }]);
    const right = source.show(s, bare, b, a, 5)!;
    expect(right.original).toEqual(left.proposed);
    expect(right.proposed).toBeUndefined();
    expect(right.rightShow).toBe(bare);
    expect(source.sample(s, s, a, b, 5)?.source).toBe('project wall');
    expect(source.sample(s, s, a, b, 5, true)).toBeUndefined();
    expect([s, bare, a, b]).toEqual(before);
    b.rgb.get(s.fixtures[1].id)![0] = 1;
    expect(source.sample(s, s, a, b, 5)).toBeUndefined();
    b.matrixImage = true;
    expect(source.show(s, s, a, b, 5)?.source).toBe('project + matrix');
    expect(source.show(s, s, a, b, 5)?.rightShow).toBe(s);
  });

  it('puts actual RGB on the comparison when the CAD return changes only one emitter', () => {
    const s = nightfallRecordingShow(), after = structuredClone(s);
    after.wallScore = bindWall(after, edit());
    const source = new PairedWalls(), a = frame(s), b = frame(after);
    const at = arrange()[2].time;
    const both = source.sample(s, after, a, b, at)!;
    expect(both.source).toBe('project + demo');
    expect(both.original?.photo).toBeUndefined();
    expect(both.proposed?.photo).toBeUndefined();
    b.rgb.get(s.fixtures.find(f => f.kind === 'matrix')!.id)![0] = 5;
    const pixels = source.sample(s, after, a, b, at)!;
    expect(pixels.source).toBe('matrix program');
    expect(pixels.original?.rgb?.data[0]).toBe(45);
    expect(pixels.proposed?.rgb?.data[0]).toBe(5);
    expect(pixels.rightShow).toBeUndefined();
  });
});
