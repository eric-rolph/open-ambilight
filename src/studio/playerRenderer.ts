import { validFraming } from './framing';
import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { PlayerCore, type ExternalPosition } from './playerCore';
import { createPlayerProbe, PLAYER_AUDIO_BINS, PLAYER_AUDIO_HZ } from './playerAudio';
import { encodeDmx } from './patch';
import { Nightfall, NIGHTFALL_LENGTH } from './nightfall';
import { matchesNightfallRecording, recordingAnalysis } from './nightfallRecording';
import type { PlayerPlan } from './playerPackage';

/** Shared by the portable player and Studio's silent snapshot transport.
 * The bundled recording has measured envelopes and an authored pickup.
 * Its hash never replaces the mandatory OAP spectrum or its size checks. */
export function snapshotProbe(
  show: Pick<PlayerPlan['show'], 'beatSha256' | 'duration'>,
  bins: Uint8Array,
  sensitivity: number,
) {
  const probe = createPlayerProbe(bins, sensitivity);
  const measured = matchesNightfallRecording(show);
  if (!measured) return { sample: probe, measured };
  const duration = bins.length / (PLAYER_AUDIO_BINS * PLAYER_AUDIO_HZ);
  if (Math.abs(duration - show.duration) > 0.13) throw Error('Recording length does not match the show.');
  const gain = Number.isFinite(sensitivity) ? sensitivity : 1;
  const sample = (t: number) =>
    t >= 0 && t < duration ? recordingAnalysis(t, gain) : EMPTY_AUDIO_ANALYSIS;
  return { sample, measured };
}

/** Only Studio can request the bundled analysis without supplying audio.
 * Never infer that choice from a show hash or write it into a portable plan. */
export function studioSignal(plan: PlayerPlan, bins: Uint8Array, measured = false) {
  if (typeof measured !== 'boolean' || (measured && (
    !matchesNightfallRecording(plan.show) || plan.audio !== 'clock' || bins.length
  ))) throw Error('Measured Nightfall rehearsal requires a matching show on the clock without spectrum data.');
  return measured ? (t: number) => recordingAnalysis(t, plan.sensitivity) : playerSignal(plan, bins);
}

export function playerSignal({ show, audio, sensitivity }: PlayerPlan, bins: Uint8Array) {
  if (audio === 'nightfall') {
    const score = new Nightfall(show.bpm);
    return (t: number) => (t < NIGHTFALL_LENGTH ? score.analysis(t, sensitivity) : EMPTY_AUDIO_ANALYSIS);
  }
  const probe = audio === 'recording' ? snapshotProbe(show, bins, sensitivity) : undefined;
  if (probe?.measured) return probe.sample;
  return (t: number) => {
    const beat = Math.max(0, ((t - (show.beatOffset ?? 0)) * show.bpm) / 60);
    return {
      ...(probe ? probe.sample(t) : EMPTY_AUDIO_ANALYSIS),
      bpmEstimate: show.bpm,
      beatCount: Math.floor(beat),
      beatPhase: beat % 1,
      barBeat: Math.floor(beat) % 4,
      barCount: Math.floor(beat / 4),
    };
  };
}

// A desk meter, never a source of DMX. Collapse the entire pixel stream
// into a fixed number of equal-width segments, preserving fixture order.
export function previewSamples(rgb: ReadonlyMap<string, Uint8Array>, pixels: number) {
  const samples = new Uint8Array(60 * 3);
  let lit = 0,
    index = 0;
  if (pixels > 0) {
    for (const colors of rgb.values()) {
      let visible = false;
      for (let offset = 0; offset < colors.length; offset += 3, index++) {
        const r = colors[offset],
          g = colors[offset + 1],
          b = colors[offset + 2];
        const brightness = Math.max(r, g, b);
        if (brightness > 2) visible = true;
        if (!brightness) continue;
        const a = Math.floor((index * 60) / pixels),
          end = Math.max(a + 1, Math.floor(((index + 1) * 60) / pixels));
        for (let j = a * 3; j < end * 3; j += 3) {
          if (brightness <= Math.max(samples[j], samples[j + 1], samples[j + 2])) continue;
          samples[j] = r;
          samples[j + 1] = g;
          samples[j + 2] = b;
        }
      }
      if (visible) lit++;
    }
  }
  const monitor = Array.from({ length: 60 }, (_, i) => {
    const n = i * 3;
    return (
      '#' + (0x1000000 + samples[n] * 65536 + samples[n + 1] * 256 + samples[n + 2]).toString(16).slice(1)
    );
  });
  return { monitor, lit };
}

/** Render only. A worker never opens an output socket, even when promoted. */
export class PlayerRenderer {
  private core: PlayerCore;
  // Compile the chase and crossfade paths before the desk becomes eligible
  // for a lease. A disposable core keeps its motion, effect state, cue,
  // synthetic clock generation and packets entirely separate from GO.
  static preparedChase(
    plan: PlayerPlan,
    bins: Uint8Array,
    prepareTransfer?: (packet: Uint8Array<ArrayBuffer>) => void,
  ) {
    if (plan.mode !== 'timeline') throw Error('A chase requires timeline playback.');
    const probe = new PlayerRenderer(plan, bins);
    const last = plan.show.duration - .001;
    const transition = plan.show.cues[1]?.time ?? Math.min(0.5, last);
    // Exercise the same dark start, discrete 25 fps labels and 40 Hz motor
    // ticks as a paired chase. Warm both sides of the first crossfade before
    // the two desks and authority start competing for CPU time.
    const dark = probe.sample(0, undefined, { locked: false, generation: 0, position: null });
    // Workers transfer ownership of every packet. Exercise that path before
    // optimizing the lit frames. The in-process authority keeps its packets.
    prepareTransfer?.(dark.packet);
    const half = 20;
    for (let i = 0; i < 2 * half; i++) {
      const offset = Math.floor((i % half) * 25 / 40) / 25;
      const position = Math.min(last, i < half ? Math.min(offset, transition) : transition + offset);
      const frame = probe.sample((i + 1) * 25, i === 0 ? { action: 'go' } : undefined,
        { locked: true, generation: 1, position });
      if(frame.error||frame.status.state!=='playing') throw Error(frame.error??'Chase preparation failed.');
    }
    return new PlayerRenderer(plan,bins);
  }
  constructor(plan: PlayerPlan, bins: Uint8Array) {
    this.core = new PlayerCore(plan.show, plan.mode, playerSignal(plan, bins), 'output');
  }

  sample(t: number, command?: { action: string; value?: number }, external?: ExternalPosition) {
    const player = this.core;
    let error: string | undefined;
    if (command) {
      try {
        player.command(command.action, t, command.value, external);
      } catch (e) {
        error = e instanceof Error ? e.message : 'Invalid player action.';
      }
    }
    const frame = player.tick(t, external);
    const status = player.status();
    for (const a of frame.aim.values())
      if (
        (a.framing !== undefined && !validFraming(a.framing)) ||
        !Number.isFinite(a.pan) || !Number.isFinite(a.tilt) ||
        !Number.isFinite(a.zoom ?? 0) || !Number.isFinite(a.focusDistance ?? 0) ||
        !Number.isFinite(a.iris ?? 1) || !Number.isFinite(a.frost ?? 0)
      )
        throw Error('Non-finite motor target. Playback stopped.');
    // During blackout PlayerCore freezes motion, retaining the last rendered targets.
    const packet = encodeDmx(player.patch, frame.rgb, status.blackout, frame.aim);
    return {
      status: { ...status, ...previewSamples(frame.rgb, status.blackout ? 0 : player.patch.pixels) },
      packet,
      error,
    };
  }
}
