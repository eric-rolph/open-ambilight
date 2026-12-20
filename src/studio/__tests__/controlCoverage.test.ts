import { describe, expect, it } from 'vitest';
import { controlCoverage, coverageText, laserDemand } from '../controlCoverage';
import { makeFx, laserPreviewLimit } from '../fx';
import { FxPlan } from '../gpu/fx';
import { nightfallAtRedRocks } from '../nightfallRecording';
import { createShow } from '../presets';

const beam = (start:number, duration:number, count=32) => ({...makeFx('laser',start,20,128,duration), count});

describe('Laser rehearsal report', () => {
  it('does not review a phantom source at a floating point cue boundary', () => {
    const first = createShow().cues[0];
    const report = laserDemand([beam(0,0.1+0.2)],undefined,[
      {...first,time:0,projection:{enabled:false}},
      {...first,id:'next',time:0.3,projection:{count:5}},
    ]);
    expect(report.rows.map(r=>r.status)).toEqual(['Cue off']);
    expect(report.peak).toBe(0);
  });
  it('keeps unrelated coverage available but refuses incomplete interval exports', () => {
    const s = createShow('strip120');
    s.effects = Array.from({length:9},(_,i)=>({...beam(0,10),id:'laser-'+i}));
    s.cues = Array.from({length:1000},(_,i)=>({...s.cues[0],id:'q'+i,time:i/100,projection:{count:i%2+1}}));
    const report = controlCoverage(s);
    expect(report.incomplete).toContain('8,192');
    expect(report.patch.valid).toBe(true);
    expect(() => coverageText(report)).toThrow(/8,192/);
  });
  it('measures concurrent sources, not the sum or installed projector count', () => {
    const s=createShow('strip120');
    s.effects=[beam(2,3,20), beam(0,3), makeFx('haze',0,15,120), {...beam(0,7),enabled:false}, {...beam(2,2),intensity:0}];
    const {laser} = controlCoverage(s);
    expect(laser.peak).toBe(52);
    expect(laser.limitedSeconds).toBe(1);
    expect(laser.rows.map(r => r.index)).toEqual([1,3,0,4]);
    expect(laser.spans.map(s=>s.requested)).toEqual([32,52,20]);
    const plan = new FxPlan();
    for (const span of laser.spans) {
      plan.populate(s, (span.from + span.to)/2, false);
      expect(plan.counts[2]).toBe(Math.min(span.requested,laserPreviewLimit));
    }
    plan.populate(s, 2.4, true);
    expect(plan.counts[2]).toBe(0);
  });
  it('handles exact, floating point and very short overlaps without counting touching endpoints twice', () => {
    expect(laserDemand([])).toEqual({rows:[],spans:[],peak:0,limitedSeconds:0});
    expect(laserDemand([beam(0,1),beam(1,1)]).peak).toBe(32);
    expect(laserDemand([beam(.1,.2),beam(.3,.2)]).peak).toBe(32);
    const r = laserDemand([beam(0,1.001),beam(1,2)]);
    expect(r.peak).toBe(64);
    expect(r.limitedSeconds).toBeCloseTo(.001,8);
    expect(laserDemand([beam(2,4,24),beam(3,5,24)]).limitedSeconds).toBe(0);
  });
  it('documents the real Nightfall project in a plain text brief without mutating it', () => {
    const s=nightfallAtRedRocks(), original=structuredClone(s);
    const report=controlCoverage(s);
    expect(report.laser.rows).toHaveLength(8);
    expect(report.laser.peak).toBe(5);
    expect(report.patch.generic).toBe(400);
    const brief=coverageText(report);
    expect(brief).toContain('First fan');
    expect(brief).toContain('Generic');
    expect(brief).toContain('visual only');
    expect(brief).toContain('No native MA-Net3 or Eos session');
    expect(brief).toContain('https://www.etcconnect.com/IP/');
    expect(s).toEqual(original);
  });
  it('reports over-budget windows and neutralizes embedded line breaks in clip labels', () => {
    const s=createShow('strip120');
    s.effects=[{...beam(1,5),name:'Label\nInjected'},beam(2,2)];
    const brief=coverageText(controlCoverage(s));
    expect(brief).toContain('Reduced preview from 2.000 s to 4.000 s');
    expect(brief).toContain('Label Injected');
  });
});
