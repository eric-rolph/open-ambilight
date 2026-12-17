import { describe, expect, it } from 'vitest';
import { type Show, validateShow } from '../model';
import { serializeAutosave, serializeNative } from '../fixtureStorage';
import { productionNightfall, releaseSampleWheels } from '../nightfallRig';
import { recordingAnalysis, recordingHash } from '../nightfallRecording';
import { nightfallShowcase, showcaseMoments } from '../nightfallShowcase';
import { buildPatch } from '../patch';
import { inventory, layerLimits } from '../equipment';
import { hasMatrix, pixelOn } from '../pixelLook';
import { ShowEngine } from '../engine';
import { renderScoreSample } from '../scoreSample';

describe('Nightfall · Showcase', () => {
  const show = nightfallShowcase();
  const touring = productionNightfall();
  const cue = (n: number) => show.cues[n - 1];

  it('finds highlights by cue identity even after a retime or removal and excludes other versions', () => {
    expect(showcaseMoments(touring)).toEqual([]);
    const moments = showcaseMoments(show);
    expect(moments.map(m => m.number)).toEqual([1, 7, 12, 17, 23, 28]);
    expect(moments[0].lead).toBe(0);
    const edited = structuredClone(show);
    edited.cues[6].time += .15;
    edited.cues.splice(1, 1);
    edited.cues.splice(10, 1);
    const revised = showcaseMoments(edited);
    expect(revised.map(m => m.number)).toEqual([1, 7, 17, 23, 28]);
    expect(revised[1].index).toBe(5);
    expect(revised[1].lead).toBeCloseTo(moments[1].lead + .15);
    expect(revised[1].inspect).toBeGreaterThan(edited.cues[5].time);
    expect(revised[1].inspect).toBeLessThan(edited.cues[6].time);
  });

  it('keeps the full recording, rig, wheel tracking and editable score through save and reopen', () => {
    expect(show.duration).toBe(182.72);
    expect(show.beatSha256).toBe(recordingHash);
    expect(show.fixtures).toHaveLength(400);
    expect(show.fixtures.every(f => f.personality)).toBe(true);
    const patch = buildPatch(show.fixtures);
    expect(patch.valid).toBe(true);
    expect(patch.universes).toHaveLength(101);
    expect(show.effects).toEqual(touring.effects);
    const landmarks = (s: Show) => s.cues.map(({ id, time, name, tracking }) => ({ id, time, name, tracking }));
    expect(landmarks(show)).toEqual(landmarks(touring));
    expect(releaseSampleWheels(show)).toHaveLength(32);
    const native = serializeNative(show);
    for (const saved of [native, serializeAutosave(show)]) {
      expect(serializeNative(validateShow(JSON.parse(saved)))).toBe(native);
    }
    expect(touring.cues.some(c => c.layers.some(l => l.id.includes('-feature-')))).toBe(false);
  });

  it('uses the installed optics and keeps audience motion preview only', () => {
    const rig = inventory(show.fixtures);
    const warnings = show.cues.flatMap(c => c.layers.flatMap(l => layerLimits(rig, l)));
    expect(new Set(warnings.map(w => w.label))).toEqual(new Set(['House movement · preview only']));
    expect(show.cues.filter(c => pixelOn(c, 'strip-ambient'))).toHaveLength(29);
    expect(show.cues.some(hasMatrix)).toBe(false);
  });

  it('stages a different four-bar move at each release with three half-beat entries', () => {
    const moves = new Set();
    for (const n of [7, 12, 23, 28]) {
      const banks = cue(n).layers.filter(l => l.name.startsWith('Release'));
      expect(banks).toHaveLength(3);
      expect(new Set(banks.flatMap(l => l.mask)).size).toBe(48);
      const starts = banks.map(l => {
        moves.add(l.movement);
        expect(l.choreography?.beats).toBe(16);
        return l.choreography?.keys.find(k => k.level === 1)?.at;
      });
      expect(starts.sort()).toEqual([0, .5, 1]);
    }
    expect(moves.size).toBe(4);
  });

  it('gives each drop a separate editable mirrored outline and keeps the first build free of those masks', () => {
    const shapes = ['Ice arch', 'Violet scissors', 'Ember columns', 'Prism crown'];
    [7, 12, 23, 28].forEach((n, i) => {
      const pair = cue(n).layers.filter(l => l.name.startsWith(shapes[i]));
      expect(pair).toHaveLength(2);
      const [a,b] = pair.map(l => l.focusPath!.keys);
      expect(a).toHaveLength(5);
      a.forEach((point, j) => {
        expect(point.x + b[j].x).toBeCloseTo(1);
        expect(point.time).toBe(b[j].time);
      });
      expect(new Set(pair.flatMap(l => l.mask)).size).toBe(pair[0].mask!.length * 2);
    });
    for (const n of [3,4,5]) expect(cue(n).layers.some(l => l.name.startsWith('Negative space'))).toBe(false);
  });

  it('lights the intro and build seams, keeping space before the drops and after the last note', () => {
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    function light(time: number) {
      const { frame } = renderScoreSample(engine, show, time, recordingAnalysis(time, 1));
      const peaks = show.fixtures.slice(0, 192).map(f => Math.max(...frame.rgb.get(f.id)!));
      return peaks.reduce((sum, v) => sum + v, 0) / peaks.length;
    }
    for (const t of [0, 8, 17.5, 23.5, 40.3, 73.5, 106, 134, 165, 173]) expect(light(t)).toBeGreaterThan(15);
    for (const n of [7, 23]) {
      expect(light(cue(n).time - .05)).toBeLessThan(5);
      expect(light(cue(n).time + .65)).toBeGreaterThan(65);
    }
    expect(light(show.duration - .05)).toBeLessThan(2);
  });
});
