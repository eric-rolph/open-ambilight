import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { cadTimeline } from '../cadTimeline';
import { tracePlayer } from '../outputTrace';
import { factory } from '../patchCommands';
import { previewCue } from '../patchSample';
import { applyPersonality } from '../personalities';
import { checkPlaybackOutput, outputFrame } from '../playbackClock';
import { PlayerCore } from '../playerCore';
import { PlayerRenderer } from '../playerRenderer';
import { createShow, fixture, makeLayer } from '../presets';

const music = { audio: 'clock', sensitivity: 1 } as const;

function rig(factoryHead: boolean) {
  const show = createShow('blank');
  const head = fixture('moving_head', 'truss', 0.3, 0.15, 0.3, {
    id: 'returned',
    enabled: false,
    pan: 49,
    tilt: 24,
    dmxChannel: 21,
  });
  const mode = factory.find((p) => p.catalog === 'rivale-65')!;
  show.fixtures = [
    fixture('moving_head', 'truss', 0.6, 0.1, 0.5, { id: 'existing' }),
    factoryHead ? applyPersonality(head, mode) : head,
  ];
  show.master = show.levels.truss = 1;
  show.cues = [0, 2, 4].map((time, i) => ({
    id: 'scene' + i,
    name: 'Scene ' + i,
    notes: '',
    time,
    fade: i ? 1 : 0,
    focus: { existing: { pan: 18 + i * 5, tilt: -5 }, returned: { pan: -45, tilt: 8 } },
    layers: [makeLayer({ effect: 'solid', signal: 'off', level: 1 })],
  }));
  return show;
}

describe.each([false, true])('detached playback of a muted mover (factory mode %s)', (factoryHead) => {
  it('agrees with Patch and compares an unapproved return without inventing a held pose', () => {
    const show = rig(factoryHead);
    const trace = tracePlayer(show, music, 0);
    const { channels, spans } = trace.patch.rows[1];
    const start = spans[0].offset;
    const sample = previewCue(show, trace.patch, 0, 0, false, 1).slice(20, 20 + channels);
    expect(sample).toEqual(new Uint8Array(channels));
    for (const ms of [0, 25, 2000, 2500]) {
      expect(trace.read(ms).slice(start, start + channels)).toEqual(sample);
      expect(trace.player.preview.aim.has('returned')).toBe(true);
    }
    const other = structuredClone(show);
    other.fixtures[1].pan = -12;
    other.fixtures[1].tilt = 30;
    expect(cadTimeline(show, other, 0, music).current.delta).toMatchObject({
      changed: 0,
      compared: channels + 8,
      reassigned: 0,
    });
    other.fixtures[1].enabled = true;
    expect(cadTimeline(show, other, 0, music).current.delta.changed).toBeGreaterThan(0);
    other.fixtures.pop();
    for (const cue of other.cues) delete cue.focus.returned;
    expect(cadTimeline(other, show, 0, music).current.delta).toMatchObject({
      assigned: channels,
      compared: 8,
      changed: 0,
    });
  });

  it.each(['timeline', 'stack'] as const)('keeps unreviewed slots clear through %s playback and blackout', (mode) => {
    const show = rig(factoryHead);
    const core = new PlayerCore(show, mode, () => EMPTY_AUDIO_ANALYSIS);
    const renderer = new PlayerRenderer({ show, mode, ...music }, new Uint8Array());
    expect(() => checkPlaybackOutput(core, 40, core.patch.layoutKey)).toThrow(/muted/);
    const { channels, spans } = core.patch.rows[1];
    const start = spans[0].offset;
    let reuse: Uint8Array<ArrayBuffer> | undefined;
    function sample(ms: number, action?: string) {
      if (action) core.command(action, ms);
      reuse = outputFrame(core, ms, reuse);
      const standalone = renderer.sample(ms, action ? { action } : undefined);
      expect(standalone.error).toBeUndefined();
      expect(standalone.packet).toEqual(reuse);
      expect(reuse.slice(start, start + channels)).toEqual(new Uint8Array(channels));
      return reuse.slice(10, 18);
    }
    sample(0);
    sample(25, 'go');
    if (mode === 'stack') sample(100, 'go');
    const live = sample(250);
    expect(live[4]).toBeGreaterThan(0);
    expect(live.slice(0, 4).some(Boolean)).toBe(true);
    const dark = sample(250, 'blackout');
    expect(dark.slice(0, 4)).toEqual(live.slice(0, 4));
    expect(dark.slice(4)).toEqual(new Uint8Array(4));
    sample(500, 'restore');
    sample(600, mode === 'stack' ? 'back' : 'pause');
    sample(625, 'stop');
  });
});
