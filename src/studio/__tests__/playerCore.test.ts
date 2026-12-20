import { describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { PlayerCore } from '../playerCore';
import { HeadDrive } from '../heads';
import { bindSequence, makeExecutor } from '../executorDesign';
import { ShowEngine } from '../engine';
import { PlayerRenderer } from '../playerRenderer';
import { factory } from '../patchCommands';
import { createShow, fixture, makeLayer } from '../presets';
import { encodeDmx } from '../patch';
import { type Cue } from '../model';
import { Nightfall } from '../nightfall';
import { applyPersonality } from '../personalities';
import { vl3600 } from '../vl3600';

const silence = () => EMPTY_AUDIO_ANALYSIS;
const red = [255, 0, 0],
  green = [0, 255, 0],
  blue = [0, 0, 255],
  black = [0, 0, 0];
const pixels = (p: PlayerCore, ms: number) => [...p.tick(ms).rgb.get('pixel')!];
function rig() {
  const s = createShow('blank');
  s.fixtures = [fixture('spot', 'center', 0.5, 0.5, 0.5, { id: 'pixel' })];
  s.master = s.levels.center = 1;
  s.duration = 12;
  s.bpm = 120;
  s.cues = ['#ff0000', '#00ff00', '#0000ff'].map((color, i): Cue => ({
    id: String(i),
    name: color,
    notes: '',
    time: i * 4,
    fade: i === 0 ? 0 : 2,
    focus: {},
    layers: [makeLayer({ effect: 'solid', level: 1, signal: 'off', colors: [color, color, color] })],
  }));
  return s;
}

describe('standalone show player', () => {
  it('validates and detaches the show and patch before GO', () => {
    const s = rig();
    const p = new PlayerCore(s, 'timeline', silence);
    s.fixtures[0].dmxChannel = 12;
    s.master = 0;
    s.cues[0].layers = [];
    p.command('go', 0);
    const frame = p.tick(0);
    expect(p.patch.rows[0].fixture.dmxChannel).toBe(1);
    expect([...encodeDmx(p.patch, frame.rgb, false, frame.aim).slice(10, 13)]).toEqual(red);
    expect(() => new PlayerCore(s, 'timeline', silence)).toThrow(/layers/);
    const duplicate = rig();
    duplicate.fixtures.push({ ...duplicate.fixtures[0], id: 'overlap' });
    expect(() => new PlayerCore(duplicate, 'stack', silence)).toThrow(/Overlap/);
    expect(() => new PlayerCore(rig(), 'unsupported' as 'stack', silence)).toThrow(/timeline/);
  });

  it('runs the song by absolute time, follows cue fades, freezes on PAUSE and ends dark', () => {
    const audio = vi.fn(silence);
    const p = new PlayerCore(rig(), 'timeline', audio);
    expect(pixels(p, 100)).toEqual(black);
    expect(p.status()).toMatchObject({
      state: 'ready',
      cue: 1,
      next: 2,
      blackout: true,
      manualBlackout: false,
    });
    expect(audio).not.toHaveBeenCalled();
    p.command('go', 1000);
    expect(pixels(p, 1000)).toEqual(red);
    expect(pixels(p, 5000)).toEqual(red);
    expect(p.status()).toMatchObject({ state: 'playing', cue: 2, next: 3, mix: 0, time: 4, age: 0 });
    p.command('pause', 6000);
    expect(pixels(p, 20000)).toEqual([128, 128, 0]);
    expect(p.status()).toMatchObject({
      state: 'paused',
      mix: 0.5,
      time: 5,
      age: 1,
      blackout: false,
      remaining: 3,
    });
    expect(pixels(p, 21000)).toEqual([128, 128, 0]);
    expect(audio).toHaveBeenCalledTimes(3);
    p.command('resume', 22000);
    expect(pixels(p, 23000)).toEqual(green);
    expect(pixels(p, 28000)).toEqual(blue);
    expect(pixels(p, 29000)).toEqual(black);
    expect(p.status()).toMatchObject({ state: 'ended', time: 12, cue: 3, next: 0, blackout: true });
    expect(() => p.command('go', 30000)).toThrow(/Seek/);
    p.command('seek', 30000, 0);
    expect(p.status()).toMatchObject({ state: 'ready', blackout: true, time: 0 });
  });

  it('keeps pre-roll seeks dark, preserves paused status and samples precisely inside cue fades', () => {
    const audio = vi.fn((time: number) => ({ ...silence(), overall: time / 12 }));
    const p = new PlayerCore(rig(), 'timeline', audio);
    p.command('seek', 100, 5);
    expect(pixels(p, 300)).toEqual(black);
    p.command('go', 500);
    expect(pixels(p, 500)).toEqual([128, 128, 0]);
    expect(audio).toHaveBeenLastCalledWith(5);
    expect(() => p.command('go', 500)).toThrow(/already/);
    p.command('seek', 600, 11);
    expect(pixels(p, 600)).toEqual(blue);
    p.command('pause', 650);
    p.command('seek', 700, 4.5);
    expect(pixels(p, 2400)).toEqual([191, 64, 0]);
    expect(p.status()).toMatchObject({ state: 'paused', time: 4.5, age: 0.5, mix: 0.25 });
    expect(audio).toHaveBeenLastCalledWith(4.5);
  });

  it('replays recorded executor takes on the timeline and rewinds the rack on seek', () => {
    const s = rig();
    s.executors = [
      {
        id: 'bus',
        slot: 1,
        name: 'Blue flash',
        mode: 'manual',
        beat: 1,
        level: 1,
        attack: 0,
        release: 0,
        blend: 'replace',
        motion: false,
        exclusive: 0,
        steps: [{ ...s.cues[2], time: 0, fade: 0 }],
      },
    ];
    s.take = [
      { at: 1, action: 'go', executor: 'bus' },
      { at: 2, action: 'off', executor: 'bus' },
    ];
    const p = new PlayerCore(s, 'timeline', silence);
    p.command('go', 0);
    expect(pixels(p, 0)).toEqual(red);
    expect(pixels(p, 1000)).toEqual(blue);
    expect(pixels(p, 2000)).toEqual(red);
    p.command('seek', 3000, 1.5);
    expect(pixels(p, 3000)).toEqual(blue);
    p.command('seek', 3000, 0);
    expect(pixels(p, 3000)).toEqual(red);
    const stack = new PlayerCore(s, 'stack', silence);
    stack.command('go', 0);
    expect(pixels(stack, 1000)).toEqual(red);
  });

  it('integrates one motor per head on the detached player and preserves the independent stage view', () => {
    const s = rig();
    s.equipmentPreview = true;
    s.fixtures = [
      fixture('moving_head', 'truss', .3, .1, .7, { id: 'soft', pan: 10, tilt: 12 }),
      applyPersonality(fixture('moving_head', 'truss', .8, .1, .7, {
        id:'motor', dmxChannel: 20, pan: -12, tilt: 15,
      }), factory.find(p => p.catalog === 'ayrton-cobra-39')!, true),
    ];
    s.cues.forEach((c, i) => {
      Object.assign(c.layers[0], {
        movement: i ? 'circle' : 'canopy', zoom: i ? 14 : 5,
        strobe: i ? {mode:'open',rate:0} : {mode:'pulse',rate:11,duty:.5},
        panSpin: i ? 0 : .5, tiltSpin: i ? 0 : -.5,
      });
    });
    const stage = new PlayerCore(s, 'timeline', silence);
    const renderer = new PlayerRenderer({ show:s, audio:'clock', mode:'timeline', sensitivity:1 }, new Uint8Array());
    stage.command('go', 0);
    const drive = vi.spyOn(HeadDrive.prototype, 'update');
    const levels = new Set<number>();
    try {
      for (let t = 0; t <= 6300; t += 25) {
        const live = stage.tick(t);
        if (t === 0) expect(drive).toHaveBeenCalledTimes(4);
        if (t === 500) {
          expect(stage.preview.aim.get('motor')?.pan).not.toBe(live.aim.get('motor')?.pan);
          expect(live.aim.get('motor')).toMatchObject({pan:-12, tilt:15});
        }
        levels.add(live.rgb.get('soft')![0]);
        const expected = encodeDmx(stage.patch, live.rgb, false, live.aim);
        drive.mockClear();
        const { packet } = renderer.sample(t, t === 0 ? {action:'go'} : undefined);
        expect(drive).toHaveBeenCalledTimes(2);
        if (!expected.every((v, i) => packet[i] === v) || packet.length !== expected.length)
          throw Error('Stage and detached player differ at ' + t + ' ms.');
      }
      expect(levels.has(0)).toBe(true);
      expect(levels.has(255)).toBe(true);
    } finally {
      drive.mockRestore();
    }
  });

  it('retains independent motor frames through a timed cut, a blackout and a seek', () => {
    const s = rig();
    const motor = applyPersonality(fixture('moving_head', 'truss', .28, .15, .6, { id:'motor' }),
      factory.find(p => p.catalog === 'rivale-65')!, true);
    motor.zoomRate = 8;
    s.fixtures = [motor];
    s.cues.forEach((cue, i) => {
      Object.assign(cue.layers[0], {
        movement: i === 1 ? 'flyout' : 'circle', zoom: i === 1 ? 28 : 9,
        iris: .9 - i * .12, frost: .03 * i, gobo: 'open',
      });
    });
    const source = structuredClone(s);
    const stage = new PlayerCore(s, 'timeline', silence);
    const output = new PlayerCore(s, 'timeline', silence, 'output');
    const prior = [];
    for (const ms of [0, 25, 50, 3980, 4000, 4025, 4200, 4400, 4425, 4450, 4475, 4500]) {
      for (const p of [stage, output]) {
        if (!ms) p.command('go', ms);
        if (ms === 4200) p.command('blackout', ms);
        if (ms === 4400) p.command('restore', ms);
        if (ms === 4450) p.command('seek', ms, 9);
      }
      const expected = stage.tick(ms);
      const frame = output.tick(ms);
      expect(frame.aim).toEqual(expected.aim);
      expect(frame.rgb).toEqual(expected.rgb);
      const held = frame.aim.get('motor')!;
      expect(held).toBeDefined();
      prior.push({ held, copy:structuredClone(held) });
    }
    for (const { held, copy } of prior) expect(held).toStrictEqual(copy);
    expect(new Set(prior.map(r => r.held.zoom)).size).toBeGreaterThan(2);
    expect(s).toEqual(source);
  });

  it('matches a rotated batten on an interrupted GO with a linked movement fader', () => {
    const s = rig();
    const bar = applyPersonality(fixture('moving_head', 'truss', .35, .25, .6,
      { id:'bar', rotation:90, tilt:12 }), factory.find(p => p.catalog === 'x4-bar-20-89')!, true);
    s.fixtures = [bar];
    s.cues.forEach((c, i) => {
      c.layers[0].movement = i === 0 ? 'pendulum' : i === 1 ? 'canopy' : 'cross';
    });
    const source = makeExecutor(1, [s.cues[0]]);
    const linked = bindSequence(makeExecutor(2, [s.cues[1]]), [source], 1);
    source.motion = linked.motion = true;
    s.executors = [source, linked];
    const engine = new ShowEngine(undefined, 'output');
    engine.prepare(s.fixtures);
    expect(engine.render({show:s, time:.25, cue:s.cues[0], mix:1, blackout:false, audio:silence()}).aim)
      .toBe(engine.outputAim);
    const players = (['stage', 'output'] as const).map(view => new PlayerCore(s, 'stack', silence, view));
    const tilts = new Set<number>();
    for (let ms = 0; ms <= 3000; ms += 25) {
      const [a, b] = players.map(player => {
        if ([0, 425, 1000].includes(ms)) player.command('go', ms);
        if (ms === 250) player.operate(2, 'go');
        if (ms === 600) player.operate(2, 'level', .53);
        if (ms === 1400) player.operate(2, 'off');
        const frame = player.tick(ms);
        expect(frame.aim.get('bar')?.pan).toBe(0);
        return encodeDmx(player.patch, frame.rgb, false, frame.aim);
      });
      expect(a.every((v, i) => b[i] === v)).toBe(true);
      tilts.add(a[10] * 256 + a[11]);
    }
    expect(tilts.size).toBeGreaterThan(30);
  });

  it('uses physical poses for preview-only house sweeps and keeps the last pose during blackout', () => {
    const s = rig();
    const head = fixture('moving_head', 'truss', 0.5, 0.1, 0.7, {
      id: 'h',
      tilt: 12,
      pan: 30,
      dmxChannel: 4,
    });
    s.fixtures.push(head);
    s.cues[0].layers[0].movement = 'canopy';
    s.cues[1].focus.h = { pan: -120, tilt: 30 };
    const p = new PlayerCore(s, 'timeline', silence);
    p.command('go', 0);
    expect(p.tick(0).aim.get('h')).toMatchObject({ pan: 30, tilt: 12 });
    const pose = p.tick(6000).aim.get('h')!;
    expect(pose.pan).toBeGreaterThan(-120);
    p.command('blackout', 6000);
    expect(p.tick(12000).aim.get('h')).toEqual(pose);
    p.command('restore', 12000);
    expect(p.tick(12000).aim.get('h')).toEqual(pose);
    expect(p.tick(12010).aim.get('h')!.pan).toBeLessThan(pose.pan);
  });

  it.each(['timeline', 'stack'] as const)(
    'produces matching OAD2 packets from independent %s players',
    (mode) => {
      const s = rig();
      s.fixtures = [
        fixture('strip', 'center', 0.5, 0.5, 0.5, { id: 'rail', ledCount: 120 }),
        applyPersonality(
          fixture('moving_head', 'truss', 0.5, 0.1, 0.7, { id: 'head', dmxUniverse: 2 }),
          vl3600(true),
          true,
        ),
      ];
      const phasers = ['firework_bursts', 'melody_comet', 'moving_lasers'] as const;
      s.cues.forEach((c, i) => {
        c.layers = [makeLayer({ effect: 'concert', phaser: phasers[i], movement: 'circle', level: 1 })];
      });
      s.cues[1].trigger = { kind: 'time', value: 4 };
      s.cues[2].trigger = { kind: 'beats', value: 8 };
      s.executors = [
        {
          id: 'flash',
          slot: 1,
          name: 'Flash',
          mode: 'manual',
          beat: 1,
          level: 1,
          attack: 0.1,
          release: 0.5,
          blend: 'replace',
          motion: false,
          exclusive: 0,
          steps: [{ ...s.cues[0], layers: [makeLayer({ effect: 'spark', level: 1 })] }],
        },
      ];
      s.take = [
        { at: 1, action: 'go', executor: 'flash' },
        { at: 1.25, action: 'level', value: 0.75, executor: 'flash' },
        { at: 2, action: 'off', executor: 'flash' },
      ];
      const players = [s, JSON.parse(JSON.stringify(s))].map((show, i) => {
        const track = new Nightfall(s.bpm);
        return new PlayerCore(show, mode, (t) => track.analysis(45 + t, 1), i ? 'output' : 'stage');
      });
      expect(() => players[1].preview).toThrow(/stage preview/);
      const calls = (action: string, t: number, value?: number) =>
        players.forEach((p) => p.command(action, t, value));
      const stamps = new Set<string>();
      const positions = new Set<string>();
      const rand = vi.spyOn(Math, 'random');
      try {
        calls('go', 0);
        for (let t = 0; t <= 13500; t += 25) {
          if (t === 1800) calls('pause', t);
          if (t === 2100) calls('resume', t);
          if (t === 5050) calls('blackout', t);
          if (t === 5600) calls('restore', t);
          if (t === 10750 && mode === 'timeline') calls('seek', t, 1.2);
          if (t === 10750 && mode === 'stack') calls('back', t);
          const [a, b] = players.map((p) => {
            const frame = p.tick(t);
            return encodeDmx(p.patch, frame.rgb, p.status().blackout, frame.aim);
          });
          if (a.length !== b.length || !a.every((value, i) => value === b[i]))
            throw Error('Independent DMX bytes diverged at ' + t + ' ms.');
          stamps.add(a.slice(10, 25).join());
          positions.add(a.slice(526, 530).join());
        }
        expect(rand).not.toHaveBeenCalled();
      } finally {
        rand.mockRestore();
      }
      expect(stamps.size).toBeGreaterThan(150);
      expect(positions.size).toBeGreaterThan(150);
      expect(players[0].status()).toEqual(players[1].status());
      expect(players[0].patch.holdMask).toBeDefined();
    },
  );

  it.each(['timeline', 'stack'] as const)(
    'freezes on blackout, restores deliberately and stops permanently in %s',
    (mode) => {
      const p = new PlayerCore(rig(), mode, silence);
      p.command('go', 0);
      expect(pixels(p, 100)).toEqual(red);
      p.command('blackout', 250);
      expect(pixels(p, 12000)).toEqual(black);
      expect(p.status()).toMatchObject({ time: 0.25, blackout: true, manualBlackout: true });
      expect(() => p.command('go', 12000)).toThrow(/blackout/);
      p.command('blackout', 13000);
      p.command('restore', 13000);
      expect(pixels(p, 13250)).toEqual(red);
      expect(p.status()).toMatchObject({ state: 'playing', time: 0.5, blackout: false });
      p.command('pause', 13250);
      p.command('blackout', 14000);
      p.command('restore', 16000);
      expect(pixels(p, 20000)).toEqual(red);
      expect(p.status()).toMatchObject({ state: 'paused', time: 0.5 });
      p.command('blackout', 20000);
      p.command('stop', 20000);
      expect(pixels(p, 21000)).toEqual(black);
      expect(p.status()).toMatchObject({ state: 'stopped', blackout: true, next: 0 });
      for (const command of ['restore', 'go', 'resume', 'seek'])
        expect(() => p.command(command, 22000)).toThrow(/stopped/);
    },
  );

  it('rejects invalid commands, modes and clock regressions without changing transport state', () => {
    const p = new PlayerCore(rig(), 'timeline', silence);
    p.tick(12);
    const state = p.status();
    for (const a of ['pause', 'resume', 'hold', 'back', 'load', 'unknown', 'restore'])
      expect(() => p.command(a, 100)).toThrow();
    for (const value of [undefined, NaN, -0.1, Infinity, 12.1])
      expect(() => p.command('seek', 100, value)).toThrow();
    for (const time of [11, -1, Infinity, NaN]) {
      expect(() => p.command('go', time)).toThrow();
      expect(() => p.tick(time)).toThrow();
    }
    expect(() => p.command('go', 100, 1)).toThrow();
    expect(p.status()).toEqual(state);
    p.command('go', 12);
  });
});

describe('standalone theatrical stack', () => {
  it('loads a one-based standby, follows each fade and holds the last cue without wrapping', () => {
    const s = rig();
    s.cues[2].trigger = { kind: 'follow', value: 0.5 };
    const p = new PlayerCore(s, 'stack', silence);
    expect(p.status()).toMatchObject({ state: 'ready', cue: 1, next: 1 });
    for (const v of [0, 4, NaN, 1.7]) expect(() => p.command('load', 0, v)).toThrow();
    expect(() => p.command('seek', 0, 1)).toThrow();
    p.command('load', 0, 2);
    expect(p.status()).toMatchObject({ cue: 1, next: 2, blackout: true });
    p.command('go', 500);
    expect(pixels(p, 1500)).toEqual([128, 128, 0]);
    expect(p.status()).toMatchObject({ time: 1, cue: 2, next: 3, automatic: true, remaining: 1.5 });
    expect(pixels(p, 2999)).toEqual(green);
    expect(pixels(p, 3000)).toEqual(green);
    expect(p.status()).toMatchObject({ cue: 3, next: 0, automatic: false, age: 0 });
    expect(pixels(p, 5000)).toEqual(blue);
    expect(() => p.command('go', 5000)).toThrow(/No next/);
    p.command('back', 5000);
    expect(pixels(p, 8000)).toEqual(green);
    expect(p.status()).toMatchObject({ cue: 2, next: 3, automatic: false });
    expect(p.tick(9000).fxTime).toBe(-1);
  });

  it('holds a timed call without stopping animation and does not double-call an overdue cue on GO', () => {
    const s = rig();
    s.cues[1].trigger = { kind: 'time', value: 1 };
    s.cues[2].trigger = { kind: 'time', value: 1 };
    const p = new PlayerCore(s, 'stack', silence);
    p.command('go', 0);
    p.command('hold', 1000);
    p.tick(2000);
    expect(p.status()).toMatchObject({ cue: 1, age: 2, automatic: false });
    p.command('go', 2000);
    p.command('go', 3000);
    expect(p.status()).toMatchObject({ cue: 3, next: 0, age: 0 });
    expect(() => p.command('hold', 3000)).toThrow();
  });

  it('keeps the displayed mix across interrupted manual GO fades and blackout', () => {
    const p = new PlayerCore(rig(), 'stack', silence);
    p.command('go', 0);
    p.tick(0);
    p.command('go', 200);
    const mix = pixels(p, 1200);
    expect(mix).toEqual([128, 128, 0]);
    p.command('blackout', 1200);
    expect(pixels(p, 9000)).toEqual(black);
    p.command('restore', 9000);
    p.command('go', 9000);
    expect(pixels(p, 9000)).toEqual(mix);
    expect(pixels(p, 10000)).toEqual([64, 64, 128]);
  });

  it('uses the show tempo and only advances on an armed audio hit from the active clock', () => {
    const s = rig();
    s.cues[1].trigger = { kind: 'beats', value: 2 };
    s.cues[2].trigger = { kind: 'hit', signal: 'kick', value: 60 };
    const audio = vi.fn((t: number) => ({
      ...silence(),
      active: true,
      bpmEstimate: 60,
      kickOnset: t >= 1.2 && t < 1.5 ? 0 : 1,
    }));
    const p = new PlayerCore(s, 'stack', audio);
    p.command('go', 0);
    expect(p.status().remaining).toBe(1);
    p.tick(1000);
    expect(p.status().cue).toBe(2);
    p.tick(1100);
    expect(p.status().cue).toBe(2);
    p.tick(1200);
    p.tick(1500);
    expect(p.status().cue).toBe(3);
    expect(audio).toHaveBeenCalledTimes(4);
    expect(audio.mock.calls.at(-1)![0]).toBeCloseTo(1.5);
  });

  it('suspends automatic calls after a stalled stack clock and only advances after resume', () => {
    const s = rig();
    s.cues[1].trigger = { kind: 'time', value: 1 };
    const p = new PlayerCore(s, 'stack', silence);
    p.command('go', 0);
    p.tick(200);
    p.tick(8000);
    expect(p.status()).toMatchObject({ state: 'paused', cue: 1, time: 0.2 });
    p.command('resume', 10000);
    p.tick(10800);
    expect(p.status()).toMatchObject({ state: 'playing', cue: 2, time: 1 });
  });
});
