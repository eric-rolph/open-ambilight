import { describe, expect, it } from 'vitest';
import { agentDraft, evidence } from '../agentDraft';
import { artistReason, neutralArc } from '../arcLook';
import { alterArc, gradient, setLocks } from '../arcPlan';
import { directLighting } from '../lightDirection';
import { captureDirection, personalizeDirection } from '../artistAssistant';
import { checkedSamples } from '../artistBook';
import { serializeNative } from '../fixtureStorage';
import { validateShow, type Show } from '../model';
import { nightfallShowcase } from '../nightfallShowcase';
import { createShow, fixture } from '../presets';
import { setKept } from '../programFields';
import type { SongMap } from '../songScan';

function song(show: Show, energy = 0.72): SongMap {
  return {
    duration: show.duration,
    bpm: show.bpm,
    offset: 0,
    moments: [
      {
        time: show.cues[0].time,
        scene: 'intro',
        energy,
        bass: 0.65,
        brightness: 0.14,
        confidence: 0.95,
        reason: 'private-audio-recording.wav',
        motif: 1,
      },
    ],
  };
}

function examples(show: Show, map?: SongMap) {
  const after = agentDraft(show, { lines: ['cue 1 arc jade echo level 88'] }, 'seed').plan.show;
  return captureDirection(show, after, [1], map).samples;
}

describe('opt-in artist direction for replayable Studio drafts', () => {
  it('learns only selected edits, using the measured map and no project or music text', () => {
    const show = createShow();
    show.name = 'private-project';
    const map = song(show);
    const after = agentDraft(show, { lines: ['cue 1 arc jade echo level 54', 'cue 2 arc rose'] }, 'seed').plan
      .show;
    const out = captureDirection(show, after, [1, 3], map);
    expect(out.samples).toEqual(checkedSamples(out.samples));
    expect(out.samples).toMatchObject([
      { live: false, energy: 72, bass: 65, air: 14, edits: { level: -20, palette: 'jade', shape: 'echo' } },
    ]);
    expect(out.sources).toEqual([1]);
    expect(out.skipped.map((s) => s.cue)).toEqual([3]);
    expect(JSON.stringify(out)).not.toMatch(/private|fixture|tim(e|ing)|project|\.wav/);
    expect(personalizeDirection(show, out.samples, [1], '', song(show, 0.23)).lines).toEqual([]);
    expect(personalizeDirection(show, out.samples, [1], '', map).lines).toEqual([
      'cue 1 arc artist jade echo level 80',
    ]);
  });

  it('does not capture locked, manually kept, blackout, invalid or personalized values', () => {
    const show = createShow(),
      after = structuredClone(show);
    for (const c of after.cues) c.arc = { ...neutralArc(), level: 80, palette: 'gold' };
    setKept(show.cues[0], 'arc.palette', true);
    setKept(after.cues[0], 'arc.shape', true);
    show.cues[1].arc = { ...neutralArc(), locked: true };
    after.cues[2].arc!.locked = true;
    after.cues[3].arc!.reason = artistReason;
    after.cues[4].arc!.level = 0;
    after.cues[5].arc!.motion = 999;
    show.cues[6].arc = { ...neutralArc(), reason: artistReason };
    const out = captureDirection(show, after, [7, 6, 5, 4, 3, 2, 1]);
    expect(out.sources).toEqual([1]);
    expect(out.samples[0].edits).toEqual({ level: -20 });
    expect(out.skipped.map((s) => s.cue)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it('requires explicit valid example addresses and rejects timeline misalignment', () => {
    const show = createShow();
    for (const ids of [[], [0], [1, 1], [1.25], [8], Array.from({ length: 49 }, (_, i) => i + 1)]) {
      expect(() => captureDirection(show, show, ids)).toThrow(/cue numbers/);
      expect(() => personalizeDirection(show, [], ids)).toThrow(/cue numbers/);
    }
    const after = structuredClone(show);
    after.cues[1].id = 'other';
    expect(() => captureDirection(show, after, [1])).toThrow(/identities/);
    expect(() => captureDirection(show, { ...show, bpm: show.bpm + 1 }, [1])).toThrow(/timing/);
  });

  it('uses the entire Nightfall rig, preserves the baseline and survives native reload without drift', () => {
    const show = nightfallShowcase();
    const before = serializeNative(show);
    const after = agentDraft(show, { lines: ['cue 7 arc jade echo level 78 motion 85 width 81'] }, 'seed')
      .plan.show;
    const out = captureDirection(show, after, [7]);
    const meter = evidence(show)[6];
    expect(out.samples[0]).toMatchObject({ energy: meter.energy, bass: meter.bass, air: meter.air });
    const result = personalizeDirection(show, out.samples, [7]);
    expect(result.changes.map((c) => c.field).sort()).toEqual(Object.keys(out.samples[0].edits).sort());
    expect(result.changes.every((c) => c.cue === 7 && c.examples[0] === 1 && c.strength === 100)).toBe(true);
    const next = agentDraft(show, { lines: result.lines }, 'seed').plan.show;
    result.verify(next);
    expect(next.cues[6].arc?.reason).toBe(artistReason);
    expect(serializeNative(show)).toEqual(before);
    const restored = validateShow(JSON.parse(serializeNative(next)));
    expect(personalizeDirection(restored, out.samples, [7]).lines).toEqual([]);
    expect(captureDirection(show, restored, [7]).samples).toEqual([]);
    expect(personalizeDirection(show, out.samples, [7]).lines).toEqual(result.lines);
    next.cues[6].layers[0].level = 0.1234;
    expect(() => result.verify(next)).toThrow(/replay differs/);
  }, 20000);

  it('packs a complete touring show and verifies every reported field without a second pass', () => {
    const show = nightfallShowcase(),
      edited = structuredClone(show);
    edited.cues.forEach((cue, i) => {
      cue.arc = {
        palette: i % 2 ? 'gold' : 'jade',
        shape: 'echo',
        level: 72 + (i % 19),
        width: 42 + i,
        motion: 36 + i,
      };
    });
    const captured = captureDirection(
      show,
      edited,
      show.cues.map((_, i) => i + 1),
    );
    const result = personalizeDirection(show, captured.samples, undefined);
    expect(result.lines.length).toBeLessThanOrEqual(24);
    expect(result.lines.some((line) => line.includes(' | '))).toBe(true);
    expect(result.changes.length).toBeGreaterThan(80);
    const next = agentDraft(show, { lines: result.lines }, 'seed').plan.show;
    result.verify(next);
    for (const change of result.changes)
      expect(Reflect.get(next.cues[change.cue - 1].arc!, change.field)).toBe(change.after);
    expect(personalizeDirection(next, captured.samples, undefined).changes).toEqual([]);
  }, 20000);

  it('retains the origin through manual edits, locks and relative directions until reset', () => {
    const show = createShow();
    const samples = examples(show);
    const result = personalizeDirection(show, samples, [1]);
    const next = agentDraft(show, { lines: result.lines }, 'seed').plan.show;
    const color = alterArc(next, [0], { palette: 'rose' });
    const ramp = gradient(color, [0, 1], 'motion', 40, 70);
    const relative = directLighting(ramp, { scope: { label: 'Cue 1', ids: [0] }, words: '5 dimmer' });
    const opened = setLocks(setLocks(relative, [0], true), [0], false);
    const edited = agentDraft(opened, { lines: ['cue 1 arc gold'] }, 'seed').plan.show;
    expect(edited.cues[0].arc).toMatchObject({
      palette: 'gold',
      motion: 40,
      level: 83,
      reason: artistReason,
    });
    const restored = validateShow(JSON.parse(serializeNative(edited)));
    expect(personalizeDirection(restored, samples, [1]).lines).toEqual([]);
    expect(captureDirection(show, restored, [1]).samples).toEqual([]);
    const reset = agentDraft(restored, { lines: ['cue 1 arc reset'] }, 'seed').plan.show;
    expect(reset.cues[0].arc).toBeUndefined();
    expect(personalizeDirection(reset, samples, [1]).lines).toEqual(result.lines);
  });

  it('appends only new absolute steps and recomputes field sources when reverting a parent edit', () => {
    const show = createShow();
    const source = agentDraft(show, { lines: ['cue 1 arc level 90', 'cue 3 arc rose'] }, 'seed');
    const parent = source.plan.show;
    const captured = captureDirection(parent, show, [1]);
    const change = personalizeDirection(parent, captured.samples, [1], source.draft.text, undefined, show);
    expect(change.lines).toEqual(['cue 1 arc artist level 100']);
    const next = agentDraft(show, { lines: change.lines }, 'seed', source).plan.show;
    change.verify(next);
    expect(next.cues[0].arc?.reason).toBe(artistReason);
    expect(next.cues[0].program?.fields?.['arc.level']).toBeUndefined();
    expect(next.cues[2]).toEqual(parent.cues[2]);
    expect(parent.cues[0].arc?.level).toBe(90);
    expect(parent.cues[0].program?.fields?.['arc.level']).toBe('assistant');
    const modified = structuredClone(next);
    setKept(modified.cues[0], 'arc.width', true);
    expect(() => change.verify(modified)).toThrow(/replay differs/);
    next.fixtures[0].enabled = false;
    expect(() => change.verify(next)).toThrow(/replay differs/);
  });

  it('honors cue and field locks and reports channels reserved for the production score', () => {
    const show = createShow();
    const samples = examples(show);
    samples[0].surface = 'matrix';
    Object.assign(samples[0].edits, { pattern: 'orbit', pixelLevel: 10, backing: 'jade', optic: 'fan' });
    setKept(show.cues[0], 'arc.palette', true);
    show.cues[0].program!.fields = { 'arc.level': 'operator' };
    const result = personalizeDirection(show, samples, [1]);
    expect(result.unsupported.sort()).toEqual(['backing', 'optic', 'pattern', 'pixelLevel']);
    expect(result.lines).toEqual(['cue 1 arc artist echo']);
    result.verify(agentDraft(show, { lines: result.lines }, 'seed').plan.show);
    show.cues[0].arc = { ...neutralArc(), locked: true };
    expect(personalizeDirection(show, samples, [1]).lines).toEqual([]);
    expect(() => agentDraft(show, { lines: ['cue 1 arc artist unlock'] }, 'seed')).toThrow();
    expect(() => agentDraft(show, { lines: ['cue 2 arc artist reset'] }, 'seed')).toThrow();
  });

  it('never writes normalized mover defaults onto a strip-only project', () => {
    const show = createShow('blank');
    show.fixtures = [fixture('strip', 'center', 0.2, 0.3, 0.1, { ledCount: 120 })];
    show.cues[0].arc = { ...neutralArc(), motion: 62, width: 78 };
    const after = structuredClone(show);
    after.cues[0].arc = { ...neutralArc(), palette: 'rose', motion: 30, width: 58 };
    const map = song(show),
      out = captureDirection(show, after, [1], map);
    expect(out.samples[0].edits).toEqual({ palette: 'rose' });
    Object.assign(out.samples[0].edits, { width: -20, motion: -15 });
    const result = personalizeDirection(show, out.samples, undefined, '', map);
    expect(result.lines).toEqual(['cue 1 arc artist rose']);
    const next = agentDraft(show, { lines: result.lines }, 'seed').plan.show;
    result.verify(next);
    expect(next.cues[0].arc).toMatchObject({ motion: 62, width: 78, palette: 'rose' });
  });

  it('learns just the changes visible before and after replacing a rig', () => {
    const show = createShow(),
      after = structuredClone(show);
    after.fixtures = [fixture('strip', 'center', 0.2, 0.3, 0.1, { ledCount: 120 })];
    after.cues[0].arc = { ...neutralArc(), motion: 38, width: 53, palette: 'rose' };
    expect(captureDirection(show, after, [1]).samples[0].edits).toEqual({ palette: 'rose' });
    after.fixtures[0].enabled = false;
    expect(captureDirection(show, after, [1]).samples).toEqual([]);
  });

  it('packs adjacent artist changes within the shared draft step budget', () => {
    const show = createShow();
    const parent = agentDraft(
      show,
      { lines: Array.from({ length: 23 }, (_, i) => 'cue 5 arc level ' + (i + 1)) },
      'seed',
    );
    const after = agentDraft(show, { lines: ['cue 1-2 arc gold | rose'] }, 'seed', parent).plan.show;
    const out = captureDirection(parent.plan.show, after, [1, 2]);
    const result = personalizeDirection(
      parent.plan.show,
      out.samples,
      [1, 2],
      parent.draft.text,
      undefined,
      show,
    );
    expect(result.lines).toEqual(['cue 1-2 arc artist gold | rose']);
    const next = agentDraft(show, { lines: result.lines }, 'seed', parent).plan.show;
    result.verify(next);
    expect(next.cues.slice(0, 2).every((c) => c.arc?.reason === artistReason)).toBe(true);
  });
});
