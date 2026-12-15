import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { paintConsole } from '../consoleInput';
import { ShowEngine } from '../engine';
import { makeExecutor } from '../executorDesign';
import { PlaybackRack } from '../executorRuntime';
import { framePreset } from '../framing';
import { blendPose } from '../heads';
import { validateShow } from '../model';
import { nativeLanes, type NativeFrame } from '../nativeFrame';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality, validatePersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { buildPlan } from '../showPlan';
import { touringModes } from '../touring';
import { editTracking, trackingIssue } from '../tracking';

const modes = [
  ['rivale-42', 33, 1, 128], ['rivale-65', 47, 2, 32768],
  ['lucius-43', 34, 1, 127], ['lucius-68', 47, 2, 32512],
  ['vl3600-49', 29, 1, 128], ['vl3600-54', 29, 1, 128],
] as const;
const rig = (id: string) => {
  const s = createShow('blank');
  const mode = touringModes().find(p => p.catalog === id)!;
  s.fixtures = [applyPersonality({ ...fixture('spot', 'truss'), id: 'a', dmxChannel: 23 }, mode, true)];
  s.cues = [0, 1, 2].map((time, i) => ({ ...s.cues[0], id: 'cue' + i, time, fade: 0 }));
  s.executors = [{ ...makeExecutor(1,s.cues), trackingPriority: 15, attack: 0, release: 0 }];
  return validateShow(s);
};
const rgb = new Map([['a', Uint8Array.of(128, 90, 45)]]);

describe('Factory A/B motor tracking independent of projected shutters', () => {
  it.each(modes)('%s maps only the assigned motor bytes, holds on blackout and clears expired feedback', (id, first, stride, center) => {
    const show = rig(id), f = show.fixtures[0], patch = buildPatch([f]);
    const start = 22 + first - 1;
    const max = stride === 2 ? 65535 : 255;
    const packet = (native?: NativeFrame, black = false) => encodeDmx(patch,rgb,black,
      new Map([['a',{pan:0, tilt:0, framing:framePreset('diamond'), native}]]));
    const idle = packet();
    const home = Array(8 * stride).fill(0).concat(stride===2 ? [center>>8,0] : [center]);
    expect([...idle.slice(start+10,start+10+9*stride)]).toEqual(home);
    for (let i = start; i < start+9*stride; i++) expect(patch.holdMask![i >> 3] & (1 << (i % 8))).toBeTruthy();
    for (const [i,key] of nativeLanes.entries()) {
      for (const n of key === 'moduleturn' ? [-1,-0.5,0,0.5,1] : [0,0.25,0.5,1]) {
        const move = { [key]: n };
        const word = Math.round(i === 8 ? center + (n < 0 ? center : max-center)*n : n*max);
        const want = idle.slice();
        const pos = start+10+stride*i;
        if (stride===2) want[pos]=word>>8;
        want[pos+stride-1]=word & 255;
        const wire = packet(move);
        expect(wire).toEqual(want);
        expect(packet(move,true).slice(pos,pos+stride)).toEqual(wire.slice(pos,pos+stride));
        const rx = {protocol:'sACN' as const,start:1,records:new Map([[1,{slots:wire.slice(10,522),expires:10}]])};
        const result = paintConsole({rgb:new Map(),aim:new Map()},rx,0,patch,show);
        expect(Math.abs(result.aim.get('a')!.native![key]! - n)).toBeLessThan(1.1/max);
        paintConsole(result,rx,11,patch,show);
        expect(result.aim.get('a')?.native).toBeUndefined();
      }
    }
    expect(() => packet({blade2b:NaN})).toThrow();
    const p = f.personality!;
    p.channels[first-1].role = 'off';
    expect(() => validatePersonality(p)).toThrow();
  });

  it('keeps module and blade ownership independent across main, cue only, executor and release', () => {
    const pos = { cue: 1, layer: 0, fixture: 0 };
    const plan = buildPlan(rig('rivale-65'), pos, [
      'cue 1 fixture 1 blade1a 25% track',
      'cue 1 fixture 1 blade1b 40% only',
      'cue 1 fixture 1 moduleturn -50% track',
      'executor 1 step 1 fixture 1 blade1a 70% track',
    ].join('\n'));
    const show = validateShow(JSON.parse(JSON.stringify(plan.show)));
    const engine = new ShowEngine(), rack = new PlaybackRack();
    engine.prepare(show.fixtures);
    function play(time: number,index=0) {
      engine.render({show,cue:show.cues[index],time,mix:1,audio,blackout:false,executors:rack.advance(time,show.bpm)});
      return engine.outputAim.get('a')!.native;
    }
    expect(play(0)).toEqual({blade1a:.25,blade1b:.4,moduleturn:-.5});
    rack.change(show.executors![0],'go',1,show.bpm);
    expect(play(1)).toEqual({blade1a:.7,blade1b:.4,moduleturn:-.5});
    rack.change(show.executors![0],'off',2,show.bpm);
    expect(play(2,1)).toEqual({blade1a:.25,moduleturn:-.5});
    const home = {pan:0,tilt:0};
    expect(blendPose(show.fixtures[0],home,{...home,native:play(3,1)},0,.5).native)
      .toEqual({blade1a:.125,moduleturn:-.25});
    show.cues = editTracking(show.cues,{id:'a',index:0,attr:'blade1a',value:.6,owner:'operator',operation:'track'});
    expect(() => buildPlan(show,pos,'cue 1 fixture 1 blade1a 25% track')).toThrow(/Protected/);
    expect(trackingIssue(rig('rogue-r2x-wash-15').fixtures[0],'blade1a',.5)).toBeTruthy();
    expect(trackingIssue(show.fixtures[0],'blade1a',-.1)).toBeTruthy();
    expect(trackingIssue(show.fixtures[0],'moduleturn',1.01)).toBeTruthy();
  });
});
