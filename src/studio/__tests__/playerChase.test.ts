import { describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import type { Cue } from '../model';
import { PlayerCore, type ExternalPosition } from '../playerCore';
import { PlayerRenderer } from '../playerRenderer';
import { createShow, fixture, makeLayer } from '../presets';

const locked = (position: number, generation = 1) => ({ locked: true, position, generation });
const missing = { locked: false, position: null, generation: 2 };
const go = { action: 'go' };
const resume = { action: 'resume' };
const pause = { action: 'pause' };
const blackout = { action: 'blackout' };
const restore = { action: 'restore' };

function rig() {
  const s = createShow('blank');
  s.fixtures = [fixture('spot', 'center', 0.5, 0.5, 0.5, { id: 'pixel' })];
  s.master = s.levels.center = 1;
  s.duration = 12;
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

function desk(show = rig()) {
  return new PlayerRenderer({ show, mode: 'timeline', audio: 'clock', sensitivity: 1 }, new Uint8Array());
}

it('discards warm-up motion, generated samples and timecode before paired GO',()=>{
  const show=rig(), source=structuredClone(show);
  const reference=desk(show);
  const ready=PlayerRenderer.preparedChase({show,mode:'timeline',audio:'clock',sensitivity:1},new Uint8Array());
  expect(show).toEqual(source);
  expect(ready.sample(0,undefined,missing)).toEqual(reference.sample(0,undefined,missing));
  for (const [i,time] of [-1,0,2,4.5,8.75].entries()){
    const command=i===0?go:undefined;
    expect(ready.sample(25*(1+i),command,locked(time,5))).toEqual(reference.sample(25*(1+i),command,locked(time,5)));
  }
});
const rgb = (sample: ReturnType<PlayerRenderer['sample']>) => [...sample.packet.slice(10, 13)];

it('rehearses transfer on the first dark packet and fails before warming GO if it throws', () => {
  const plan = { show: rig(), mode: 'timeline', audio: 'clock', sensitivity: 1 } as const;
  const sample = vi.spyOn(PlayerRenderer.prototype, 'sample');
  try {
    expect(() =>
      PlayerRenderer.preparedChase(plan, new Uint8Array(), (packet) => {
        expect(sample).toHaveBeenCalledTimes(1);
        const dark = sample.mock.results[0].value;
        expect(dark.status.blackout).toBe(true);
        expect(packet).toBe(dark.packet);
        throw Error('Transfer unavailable');
      }),
    ).toThrow('Transfer unavailable');
    expect(sample).toHaveBeenCalledTimes(1);
  } finally {
    sample.mockRestore();
  }
});

describe('detached timeline following external timecode', () => {
  it('pins the clock on the first sample and refuses missing, malformed and stack input', () => {
    const external = desk();
    external.sample(0, undefined, missing);
    expect(() => external.sample(1)).toThrow(/clock source/);
    const internal = desk();
    internal.sample(0);
    expect(() => internal.sample(1, go, locked(0))).toThrow(/clock source/);
    const stack = new PlayerRenderer(
      { show: rig(), mode: 'stack', audio: 'clock', sensitivity: 1 },
      new Uint8Array(),
    );
    expect(() => stack.sample(0, undefined, missing)).toThrow(/timeline/);
    for (const x of [
      locked(NaN),
      locked(Infinity),
      locked(2, 0.1),
      locked(2, -1),
      { ...missing, locked: true },
      { ...missing, locked: 'yes' },
      null,
    ]) {
      expect(() => desk().sample(0, go, x as ExternalPosition)).toThrow(/Invalid external/);
    }
  });

  it('waits dark for GO, skips negative pre-roll, samples audio at exact label time and crossfades without a local chase', () => {
    const audio = vi.fn((_seconds: number) => EMPTY_AUDIO_ANALYSIS);
    const p = new PlayerCore(rig(), 'timeline', audio);
    const frame = (now: number, at: ExternalPosition) => [...p.tick(now, at).rgb.get('pixel')!];
    expect(frame(0, locked(0))).toEqual([0, 0, 0]);
    expect(() => p.command('go', 1, undefined, missing)).toThrow(/lock/);
    expect(() => p.command('go', 1, undefined, locked(12))).toThrow(/end/);
    p.command('go', 1, undefined, locked(-1));
    expect(frame(10001, locked(-0.04))).toEqual([0, 0, 0]);
    expect(p.status()).toMatchObject({ state: 'playing', time: 0, blackout: true, preRoll: true });
    expect(audio).not.toHaveBeenCalled();
    expect(frame(10026, locked(0))).toEqual([255, 0, 0]);
    expect(frame(10051, locked(5))).toEqual([128, 128, 0]);
    expect(frame(10400, locked(5))).toEqual([128, 128, 0]);
    expect(p.status()).toMatchObject({ state: 'playing', time: 5, age: 1, cue: 2, mix: 0.5, preRoll: false });
    expect(audio.mock.calls.map(([t]) => t)).toEqual([0, 5, 5]);
    expect(frame(10425, locked(12.03))).toEqual([0, 0, 0]);
    expect(p.status()).toMatchObject({ state: 'ended', time: 12, blackout: true });
    expect(frame(10500, locked(1, 2))).toEqual([0, 0, 0]);
    p.command('go', 10525, undefined, locked(1, 2));
    expect(frame(10525, locked(1, 2))).toEqual([255, 0, 0]);
  });

  it.each([
    ['loss', missing],
    ['an unseen reacquisition', locked(10, 2)],
    ['backward motion', locked(1)],
  ] as const)('holds the last packet on %s and requires an explicit locked Resume', (_, change) => {
    const p = desk();
    const live = p.sample(0, go, locked(5));
    const held = p.sample(25, undefined, change);
    expect(held.packet).toEqual(live.packet);
    expect(held.status).toMatchObject({ state: 'paused', syncHold: true, time: 5, blackout: false });
    expect(p.sample(50, undefined, locked(6, 2)).packet).toEqual(live.packet);
    expect(p.sample(75, go, locked(6, 2)).error).toMatch(/Resume/);
    expect(p.sample(100, resume, missing).error).toMatch(/lock/);
    expect(p.sample(125, resume, locked(13, 2)).error).toMatch(/end/);
    const rejoined = p.sample(150, resume, locked(10, 2));
    expect(rgb(rejoined)).toEqual([0, 0, 255]);
    expect(rejoined.status).toMatchObject({ state: 'playing', syncHold: false, time: 10 });
  });

  it('preserves dark pre-roll through a fault, a blackout and signal recovery', () => {
    const p = desk();
    p.sample(0, go, locked(-0.1));
    const held = p.sample(25, undefined, locked(-0.2));
    expect(held.status).toMatchObject({ state: 'paused', syncHold: true, blackout: true, preRoll: true });
    p.sample(50, blackout, missing);
    expect(p.sample(75, restore, locked(6, 3)).status).toMatchObject({
      state: 'paused',
      syncHold: true,
      blackout: true,
      preRoll: true,
    });
    expect(rgb(p.sample(100, resume, locked(6, 3)))).toEqual([0, 255, 0]);
  });

  it('blocks desk scrubbing and follows the live source only after the operator rejoins', () => {
    const p = desk();
    expect(p.sample(0, { action: 'seek', value: 5 }, locked(1)).error).toMatch(/external/);
    expect(p.sample(25, { action: 'back' }, locked(1)).error).toMatch(/stack/);
    const frame = p.sample(50, go, locked(5));
    expect(p.sample(75, pause, locked(6)).packet).toEqual(frame.packet);
    expect(p.sample(100, blackout, missing).status.manualBlackout).toBe(true);
    const restored = p.sample(125, restore, missing);
    expect(restored.status).toMatchObject({ state: 'paused', syncHold: false, time: 5 });
    expect(restored.packet).toEqual(frame.packet);
    p.sample(150, resume, locked(1, 3));
    expect(p.sample(175, blackout, locked(2, 3)).status).toMatchObject({
      state: 'playing',
      blackout: true,
      time: 1,
    });
    expect(p.sample(200, restore, missing).error).toMatch(/lock/);
    expect(p.sample(225, undefined, locked(7, 4)).status.manualBlackout).toBe(true);
    expect(rgb(p.sample(250, restore, locked(7, 4)))).toEqual([0, 255, 0]);
    p.sample(275, blackout, locked(7, 4));
    expect(p.sample(300, restore, locked(14, 4)).status).toMatchObject({ state: 'ended', blackout: true });
  });

  it('rewinds recorded executor actions on explicit rejoin', () => {
    const s = rig();
    s.executors = [
      {
        id: 'look',
        slot: 1,
        name: 'Blue',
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
      { at: 1, action: 'go', executor: 'look' },
      { at: 2, action: 'off', executor: 'look' },
    ];
    const p = desk(s);
    expect(rgb(p.sample(0, go, locked(2.1)))).toEqual([255, 0, 0]);
    p.sample(25, undefined, locked(1.1, 2));
    expect(rgb(p.sample(50, resume, locked(1.15, 2)))).toEqual([0, 0, 255]);
    expect(rgb(p.sample(75, undefined, locked(2, 2)))).toEqual([255, 0, 0]);
  });

  it('uses elapsed motor time between labels, freezing movement during a hold and excluding the gap on rejoin', () => {
    const s = rig();
    s.fixtures.push(
      fixture('moving_head', 'truss', 0.5, 0.1, 0.7, { id: 'head', pan: 30, tilt: 10, dmxChannel: 4 }),
    );
    s.cues[1].focus.head = { pan: -100, tilt: 30 };
    const p = new PlayerCore(s, 'timeline', () => EMPTY_AUDIO_ANALYSIS);
    const pan = (now: number, x: ExternalPosition) => p.tick(now, x).aim.get('head')!.pan;
    p.command('go', 0, undefined, locked(0));
    expect(pan(0, locked(0))).toBe(30);
    const moving = pan(25, locked(6));
    const between = pan(50, locked(6));
    expect(moving).toBeGreaterThan(-100);
    expect(between).toBeLessThan(moving);
    expect(pan(75, missing)).toBe(between);
    expect(pan(30000, locked(7, 3))).toBe(between);
    p.command('resume', 30025, undefined, locked(7, 3));
    expect(pan(30025, locked(7, 3))).toBe(between);
    expect(pan(30050, locked(7, 3))).toBeLessThan(between);
  });
});
