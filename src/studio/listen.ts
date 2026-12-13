import type { AudioAnalysisFrame } from '../types';
import { clamp } from './model';
import type { Moment, Scene } from './songScan';

type Level = { time: number; bass: number; energy: number; brightness: number; flux: number };
const avg = (sum: number, n: number) => sum / Math.max(1, n);

// Estimate the pulse from repeated attacks, including missing beats. Adjacent
// kicks aren't necessarily consecutive downbeats in a syncopated production.
export function pulse(onsets: number[]) {
  if (onsets.length < 5) return 0;
  let best = 0,
    score = 0;
  for (let bpm = 76; bpm <= 176; bpm++) {
    const beat = 60 / bpm;
    let fit = 0;
    for (let i = 1; i < onsets.length; i++) {
      for (let j = i - 1; j >= 0 && j >= i - 8; j--) {
        const gap = onsets[i] - onsets[j],
          n = Math.round(gap / beat);
        if (n < 1 || n > 10) continue;
        fit += Math.exp(-((gap - n * beat) ** 2) / 0.003) / (1 + 0.13 * (n - 1));
      }
    }
    if (fit > score) {
      score = fit;
      best = bpm;
    }
  }
  // A random pattern can fit some pairwise intervals by chance. Check that the
  // attacks cluster around a common phase of the proposed beat too.
  const phase = onsets.map((t) => (t * best * Math.PI) / 30);
  const concentration =
    Math.hypot(
      phase.reduce((s, x) => s + Math.cos(x), 0),
      phase.reduce((s, x) => s + Math.sin(x), 0),
    ) / onsets.length;
  return score > onsets.length * 0.97 && concentration > 0.5 ? best : 0;
}
function measure(list: Level[], t: number, from: number, to: number) {
  let energy = 0,
    bass = 0,
    brightness = 0,
    peak = 0,
    n = 0,
    flux = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const a = list[i],
      age = t - a.time;
    if (age > to) break;
    if (age < from) continue;
    n++;
    energy += a.energy;
    bass += a.bass;
    brightness += a.brightness;
    flux += a.flux;
    peak = Math.max(peak, a.bass);
  }
  return {
    energy: avg(energy, n),
    bass: avg(bass, n),
    brightness: avg(brightness, n),
    peak,
    flux: avg(flux, n),
    n,
  };
}

export function moment(scene: Scene, time: number, reason: string, energy = 0.6, confidence = 1): Moment {
  return { scene, time, reason, energy, bass: energy, brightness: energy, confidence, motif: 0 };
}

/** Causal section tracker. No future samples and no requests on the beat path. */
export class Listener {
  private history: Level[] = [];
  private onsets: number[] = [];
  private lastDrop = -100;
  private drops = 0;
  private start = -1;
  private bassPeak = 0.2;
  private lastLift = -100;
  private lastBody = -100;
  private silentAt = -1;
  private lastTempo = -10;
  private origin = 0;
  private lockedAt = -Infinity;
  private lastT = -1;
  private motif = 0;
  bpm = 0;
  tension = 0;
  impact = 0;
  energy = 0;
  bass = 0;
  brightness = 0;
  scene: Moment = moment('intro', 0, 'Listening for a pulse', 0.38, 0);
  beatAt(t: number) {
    if (this.bpm && t - this.lockedAt < 12) return ((t - this.origin) * this.bpm) / 60;
  }
  recentLevels(t: number) {
    const { energy, bass, brightness } = measure(this.history, t, 0, 1);
    return { energy, bass, brightness };
  }
  force(scene: Scene, t: number, reason = 'Operator cue', confidence = 1) {
    if (scene === 'drop' || scene === 'finale') {
      this.lastDrop = t;
      this.drops++;
      this.impact = 1;
      this.lastLift = -100;
    }
    const v = this.history.at(-1);
    const m = moment(scene, t, reason, v?.energy ?? 0.65, confidence);
    m.bass = v?.bass ?? m.energy;
    m.brightness = v?.brightness ?? m.energy;
    m.motif = scene === 'groove' ? 1 + (this.motif++ % 3) : this.drops % 4;
    return (this.scene = m);
  }
  update(a: AudioAnalysisFrame, t: number, bins?: ArrayLike<number>) {
    const last = this.history.at(-1);
    if (last && t - last.time < 0.014) return;
    if (this.start < 0) {
      this.start = t;
      if (this.scene.confidence === 0) this.scene.time = t;
    }
    const dt = clamp(t - this.lastT, 0.001, 0.12);
    this.lastT = t;
    // The application loopback delivers dB values *before* AGC. Retaining that
    // envelope lets us distinguish a sparse vocal from a full-band return.
    const band = (start: number, end: number) => {
      let s = 0;
      for (let i = start; i < end; i++) s += bins![i];
      return s / (end - start) / 255;
    };
    const low = bins ? clamp((band(1, 3) - 0.12) * 1.72) : clamp(a.bass * 0.55 + a.bands5[0] * 0.45);
    const bright = bins ? clamp(band(15, 92) * 2.65) : a.treble;
    const energy = bins ? clamp(low * 0.45 + band(3, 15) * 0.74 + bright * 0.21) : a.overall;
    if (this.scene.scene === 'outro' && energy > 0.075) {
      Object.assign(this, new Listener());
      this.start = t;
      this.lastT = t;
      return this.force('intro', t, 'New sound after silence.', 0.86);
    }
    const flux = Math.max(0, low - (last?.bass ?? low));
    const highFlux = Math.max(0, bright - (last?.brightness ?? bright));
    this.history.push({ time: t, bass: low, energy, brightness: bright, flux: highFlux });
    while (this.history.length && t - this.history[0].time > 14) this.history.shift();
    this.bassPeak = Math.max(0.22, low, this.bassPeak * Math.exp(-dt * 0.065));
    this.energy = energy;
    this.bass = low;
    this.brightness = bright;
    const onset = flux > 0.085 && low > 0.36 * this.bassPeak;
    if (onset && t - (this.onsets.at(-1) ?? -10) > 0.235) {
      this.onsets.push(t);
      this.onsets = this.onsets.filter((x) => x > t - 12).slice(-28);
      if (t - this.lastTempo > 1) {
        this.lastTempo = t;
        const rate = pulse(this.onsets);
        if (rate) {
          this.bpm = rate;
          // Fit phase as well as tempo. The generic DSP's clock can drift from
          // a more stable pattern measured on the uncompressed input.
          const radians = (rate * Math.PI) / 30;
          let x = 0,
            y = 0;
          for (const hit of this.onsets) {
            x += Math.cos(hit * radians);
            y += Math.sin(hit * radians);
          }
          this.origin = Math.atan2(y, x) / radians;
          this.lockedAt = t;
        }
      }
    }
    const beat = 60 / clamp(this.bpm || a.bpmEstimate || 124, 65, 190);
    const age = t - this.scene.time,
      elapsed = t - this.start;
    const recent = measure(this.history, t, 0.04, beat * 1.7);
    const body = measure(this.history, t, 0.07, beat * 4);
    const before = measure(this.history, t, beat * 4, beat * 13);
    const gap = measure(this.history, t, 0.04, 0.23);
    const sparse = body.bass < this.bassPeak * 0.39;
    const climbing =
      (recent.brightness > before.brightness + 0.067 || recent.flux > before.flux * 1.55 + 0.006) &&
      recent.brightness > 0.12 &&
      recent.energy > 0.14;
    const driving = body.bass > 0.42 * this.bassPeak && body.energy > 0.22;
    if (driving) this.lastBody = t;
    // A gated kick can decay all the way to silence on every beat. Compare
    // adjacent beat peaks and the multi-beat envelope before treating the
    // short gap as negative space. Upper percussion alone is not a bass break.
    const steadyKicks =
      this.bpm > 0 &&
      recent.peak > this.bassPeak * 0.8 &&
      body.peak > this.bassPeak * 0.8 &&
      (elapsed < beat * 8 || body.bass > before.bass * 0.72);
    // A tab that loses focus can receive just one frame per second. A
    // missing sample must never be interpreted as a quiet beat.
    const continuous = !!last && t - last.time < 0.2 && recent.n >= 4 && body.n >= 10;
    // A single pitched riser occupies very few high-frequency bins. Evaluate
    // the increase above the song's own floor when the bass has cleared.
    const exposedRise =
      t - this.lastBody < 9 &&
      sparse &&
      body.peak < 0.55 * this.bassPeak &&
      recent.brightness > 0.057 &&
      recent.brightness > before.brightness + 0.033 &&
      recent.energy > 0.11;
    const building =
      continuous &&
      (!steadyKicks || (climbing && recent.brightness > before.brightness + 0.09)) &&
      (exposedRise || climbing || a.buildTension > 0.45) &&
      elapsed > 2.6 &&
      before.n > 8 &&
      (sparse || body.bass < before.bass * 0.93 || a.buildTension > 0.64);
    this.tension = clamp(this.tension + dt * (building ? 0.73 : -0.21));
    if (this.tension > 0.4) this.lastLift = t;
    this.impact = clamp(Math.exp(-3.8 * (t - this.lastDrop)));
    if (energy < 0.02) {
      if (this.silentAt < 0) this.silentAt = t;
      if (t - this.silentAt > 1.35 && this.scene.scene !== 'outro' && elapsed > 2)
        return this.force('outro', t, 'The signal fell to silence. Let the last color decay.', 0.98);
    } else this.silentAt = -1;
    if (elapsed < 2.25) return;
    const current = this.scene.scene;
    const release = t - this.lastLift < 3 || current === 'build' || current === 'suspense';
    const suckedOut =
      continuous &&
      !steadyKicks &&
      gap.n >= 3 &&
      gap.energy < Math.min(Math.max(0.07, before.energy * 0.44), recent.energy * 0.62) &&
      gap.bass < this.bassPeak * 0.26;
    const liftBack = recent.bass < low * 0.52 && recent.peak < low * 0.82 && low - body.bass > 0.19;
    const strong = low >= Math.max(0.39, 0.79 * this.bassPeak) && energy > 0.29;
    // One kick on an established four-on-the-floor beat isn't a drop. Require
    // prior tension or a sustained loss of low end, plus a real attack.
    const comeback =
      sparse &&
      body.peak < low * 0.78 &&
      body.energy > 0.066 &&
      (t - this.lastBody < 18 || body.brightness > 0.16 || body.energy > 0.14);
    if (
      continuous &&
      t - this.lastDrop > Math.max(6, beat * 14) &&
      strong &&
      (onset || low - gap.bass > 0.17) &&
      ((release && (suckedOut || liftBack || low > body.peak * 1.2)) ||
        (comeback && liftBack && energy > body.energy * 1.28) ||
        (suckedOut && body.bass < low * 0.49 && body.energy > 0.17 && before.n > 15 && low > body.peak * 1.06))
    ) {
      this.tension = 0;
      return this.force(
        this.drops % 2 ? 'finale' : 'drop',
        t,
        release
          ? 'Bass returned after a rising phrase. Open the full rig.'
          : 'The low end returned over the exposed upper part.',
        release ? 0.93 : 0.82,
      );
    }
    if (elapsed < 3 || age < 0.18) return;
    if (current === 'outro') return;
    if (energy < 0.02 && this.silentAt >= 0 && t - this.silentAt > 1.25) return;
    if (current === 'suspense') {
      if (age > 2.1) return this.force('breakdown', t, 'The pause held. Keep the room small.', 0.68);
      return;
    }
    if ((current === 'drop' || current === 'finale') && age < beat * 8) return;
    if (release && suckedOut && recent.energy > 0.105 && age > 0.8 && t - this.lastDrop > 6)
      return this.force('suspense', t, 'A gap opened in the rise. Pull back the wash.', 0.84);
    if (age < beat * 3.8) return;
    if (this.tension > 0.48 && current !== 'build' && t - this.lastDrop > 5)
      return this.force('build', t, 'Upper percussion is rising as bass recedes.', 0.78);
    if (current === 'build' && age < beat * 9) return;
    // A vocal, piano or string passage can sustain the show without a kick.
    // Answer a change in timbre, or let a long quiet phrase evolve on its own.
    if (current === 'breakdown' && !driving && body.energy > 0.075 && age > beat * 8) {
      const change = Math.abs(body.brightness - before.brightness) + Math.abs(body.energy - before.energy);
      if (change > 0.16 || age > beat * 24) {
        const phrase = this.force(
          'breakdown',
          t,
          change > 0.16
            ? 'The texture shifted. Change the leading voice.'
            : 'A sustained phrase continues. Move the reflection.',
          0.56,
        );
        phrase.motif = 1 + (this.motif++ % 3);
        return phrase;
      }
    }
    if (
      current !== 'breakdown' &&
      (body.energy < 0.115 || (sparse && (body.bass < before.bass * 0.64 || t - this.lastBody > 3.5))) &&
      body.n > 15
    )
      return this.force('breakdown', t, 'Low frequencies receded. Bring the melody forward.', 0.8);
    if (
      driving &&
      (current === 'intro' ||
        current === 'breakdown' ||
        (current === 'build' && this.tension < 0.13) ||
        ((current === 'drop' || current === 'finale') && age > beat * 15.7))
    )
      return this.force('groove', t, 'The beat has settled. Trade phrases across the room.', 0.77);
    if (current === 'groove' && age >= beat * 31.7 && (onset || age > beat * 33))
      return this.force('groove', t, 'Eight bars elapsed. Invert the answering pattern.', 0.63);
    if (current === 'intro' && age > 7 && body.energy > 0.12)
      return this.force('groove', t, 'A sustained phrase emerged.', 0.64);
  }
}
