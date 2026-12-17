import { clamp01 } from '../engine/math';
import type { AudioAnalysisFrame, SongSection } from '../types';

// Keep the original two-minute synthesizer distinct from the 3:02 recording.
// Existing show files and player commands still use the legacy source IDs.
export const SYNTH_STUDY = 'Synth study';
export const NIGHTFALL_LENGTH = 120;
export const DEMO_RATE = 24000;
const TAU = Math.PI * 2;

// F#m9, Dmaj7, Aadd9, E6. Each four-note voicing has a separate sub-bass root.
const VOICINGS = [
  [30, 57, 61, 64, 68],
  [26, 54, 57, 61, 66],
  [33, 57, 59, 61, 64],
  [28, 56, 59, 61, 64],
];
const MELODY = [1, 3, 2, 4, 3, 2, 1, 2, 1, 3, 2, 4, 3, 4, 1, 3];

interface Step {
  section: SongSection;
  kick: number;
  snare: number;
  hat: number;
  bass: number;
  keys: number;
  chord: number[];
  melody: number;
  tension: number;
  impact: number;
}

/** A shared sixteenth-note score keeps silent rehearsal, seeking and the stereo mix aligned. */
export class Nightfall {
  private steps: Step[] = [];
  private stepLength: number;

  constructor(readonly bpm = 128) {
    this.stepLength = 15 / bpm;
    const barAt = (seconds: number) => Math.round((seconds * bpm) / 240);
    const [rise, drop, bridge, lift, finale] = [30, 45, 75, 90, 105].map(barAt);
    for (let i = 0; i * this.stepLength < NIGHTFALL_LENGTH; i++) {
      const bar = Math.floor(i / 16);
      const pos = i % 16;
      const section: SongSection =
        bar < rise
          ? 'verse'
          : bar < drop
            ? 'build'
            : bar < bridge
              ? 'drop'
              : bar < lift
                ? 'breakdown'
                : bar < finale
                  ? 'build'
                  : 'drop';
      const big = section === 'drop';
      const soft = section === 'breakdown';
      const building = section === 'build';
      const tension = !building
        ? 0
        : bar < drop
          ? (i / 16 - rise) / (drop - rise)
          : (i / 16 - lift) / (finale - lift);
      const distance = i - 16 * (bar < bridge ? drop : finale);
      const fill = bar % 4 === 3 && pos >= 12;
      const rest = building && distance >= -2;
      const chord = VOICINGS[Math.floor(bar / 2) % 4];
      const melody = chord[MELODY[(i + Math.floor(i / 8)) % 16]] + (bar % 8 >= 6 ? 12 : 0);
      // Leave holes before phrase changes, accent downbeats and vary velocity between hands.
      const opening = section === 'verse' && bar < 4;
      const pocket = 0.92 + 0.08 * Math.sin(i * 2.73 + bar);
      const phrase = opening
        ? 0.52 + 0.1 * bar
        : building
          ? 0.68 + tension * 0.32
          : (0.92 + 0.08 * Math.cos((bar * Math.PI) / 2)) * (fill ? 0.65 : 1);
      const roll = pos % (tension > 0.72 ? 1 : 2) === 0;
      this.steps.push({
        section,
        tension,
        chord,
        melody,
        kick:
          rest || soft || pos % 4 !== 0 || (opening && pos === 12)
            ? 0
            : phrase * (pos ? pocket : 1) * (big ? 1 : building ? 0.65 - tension * 0.35 : 0.76),
        snare:
          rest || soft || bar < 2
            ? 0
            : pocket *
              (building
                ? roll
                  ? 0.3 + 0.65 * tension
                  : 0
                : pos % 8 === 4
                  ? big
                    ? 0.95
                    : 0.72
                  : fill && pos === 15
                    ? 0.52
                    : 0),
        hat:
          rest || bar < 1
            ? 0
            : pocket *
              (soft
                ? pos === 6
                  ? 0.26
                  : 0
                : pos % 4 === 2
                  ? big
                    ? 0.94
                    : 0.66
                  : pos % 2 === 0
                    ? 0.38
                    : (big || fill || building) && pos % 4 === 3
                      ? 0.3
                      : 0),
        bass: rest
          ? 0
          : soft
            ? pos === 0
              ? 0.31
              : 0
            : phrase * (pos % 4 === 2 ? (big ? 1 : 0.57) : fill && pos === 15 ? 0.55 : 0),
        keys: rest
          ? 0
          : pocket *
            (pos % 4 === 0
              ? soft
                ? 0.42
                : 0.74
              : soft
                ? 0
                : pos % 4 === 3
                  ? 0.55
                  : (big || building) && pos % 4 === 2
                    ? 0.76
                    : 0),
        impact: big && distance === 0 ? 1 : 0,
      });
    }
  }

  analysis(seconds: number, sensitivity: number): AudioAnalysisFrame {
    const step = Math.min(this.steps.length - 1e-7, (Math.max(0, seconds) * this.bpm) / 15);
    const index = Math.floor(step);
    const s = this.steps[index];
    const beat = Math.floor(step / 4);
    let kick = 0,
      snare = 0,
      hat = 0,
      keys = 0,
      sub = 0,
      impact = 0;
    // Envelopes depend on musical time, never display frame rate or the previous seek.
    for (let i = index; i >= Math.max(0, index - 16); i--) {
      const v = this.steps[i];
      const t = (step - i) * this.stepLength;
      kick = Math.max(kick, v.kick * Math.exp(-9 * t));
      snare = Math.max(snare, v.snare * Math.exp(-11 * t));
      hat = Math.max(hat, v.hat * Math.exp(-18 * t));
      keys = Math.max(keys, v.keys * Math.exp(-3 * t));
      sub = Math.max(sub, v.bass * Math.exp(-6 * t));
      impact = Math.max(impact, v.impact * Math.exp(-3.2 * t));
    }
    const level = (v: number) => clamp01(v * sensitivity);
    const bass = level(kick + sub * 0.72);
    const mid = level(0.14 + keys * 0.62 + snare * 0.42);
    const treble = level(hat + keys * 0.14 + snare * 0.22);
    return {
      active: true,
      bass,
      mid,
      treble,
      bands5: [level(sub + kick * 0.64), bass, level(keys + 0.12), mid, treble],
      kickOnset: level(kick),
      snareOnset: level(snare),
      hihatOnset: level(hat),
      overall: 0.45 * bass + 0.35 * mid + 0.2 * treble,
      songSection: s.section,
      buildTension: s.tension,
      dropImpact: impact,
      beatCount: beat,
      bpmEstimate: this.bpm,
      beatPhase: (step / 4) % 1,
      barBeat: beat % 4,
      barCount: Math.floor(beat / 4),
      dominantPitch: (s.melody - 48) / 36,
      spectralCentroid: 0.27 + 0.5 * treble,
      silenceSec: 0,
    };
  }

  /** Mix once into stereo PCM. Cached one-shots avoid per-sample synthesis on the show thread. */
  render(): [Float32Array, Float32Array] {
    const samples = DEMO_RATE * NIGHTFALL_LENGTH;
    const left = new Float32Array(samples),
      right = new Float32Array(samples);
    const voices = new Map<string, Float32Array>();
    let seed = 941;
    const noise = () => (seed = (Math.imul(1664525, seed) + 1013904223) | 0) / 2147483648;
    let offset = 0;
    const mix = (
      kind: 'kick' | 'snare' | 'hat' | 'keys' | 'pad' | 'bass',
      note: number,
      velocity: number,
      pan = 0,
    ) => {
      if (!velocity) return;
      const key = kind + note;
      let wave = voices.get(key);
      if (!wave) {
        const freq = 440 * 2 ** ((note - 69) / 12);
        const duration = {
          kick: 0.36,
          snare: 0.24,
          hat: 0.1,
          keys: 0.83,
          pad: 20 * this.stepLength,
          bass: 2 * this.stepLength,
        }[kind];
        wave = new Float32Array(Math.ceil(DEMO_RATE * duration));
        let previous = 0;
        for (let j = 0; j < wave.length; j++) {
          const t = j / DEMO_RATE;
          const phase = t * freq * TAU;
          let v: number;
          if (kind === 'kick') {
            v = 0.42 * Math.sin(TAU * (48 * t + 2.8 * (1 - Math.exp(-65 * t)))) * Math.exp(-12 * t);
          } else if (kind === 'snare') {
            v = (0.14 * noise() + 0.08 * Math.sin(t * TAU * 190)) * Math.exp(-20 * t);
          } else if (kind === 'hat') {
            const current = noise();
            v = 0.072 * (current - previous) * Math.exp(-55 * t);
            previous = current;
          } else if (kind === 'bass') {
            v = (0.19 * Math.sin(phase) + 0.075 * Math.sin(phase * 2)) * Math.exp(-3 * t);
          } else if (kind === 'pad') {
            v = 0.037 * (Math.sin(phase) + Math.sin(phase * 1.004)) * Math.sin((Math.PI * t) / duration);
          } else {
            v =
              (0.12 * Math.sin(phase) + 0.045 * Math.sin(phase * 2.005) + 0.03 * Math.sin(phase * 3)) *
              Math.exp(-6.3 * t);
          }
          wave[j] = v * Math.min(1, t * (kind === 'kick' ? 1500 : 370), (duration - t) * 32);
        }
        voices.set(key, wave);
      }
      const a = velocity * (1 - pan),
        b = velocity * (1 + pan);
      for (let j = 0; j < wave.length && j + offset < samples; j++) {
        left[j + offset] += wave[j] * a;
        right[j + offset] += wave[j] * b;
      }
    };

    this.steps.forEach((s, i) => {
      offset = Math.round(i * this.stepLength * DEMO_RATE);
      mix('kick', 0, s.kick);
      mix('snare', 0, s.snare, -0.05);
      mix('hat', 0, s.hat, 0.3);
      mix('bass', s.chord[0], s.bass);
      mix('keys', s.melody, s.keys, i % 2 ? 0.38 : -0.38);
      if (i % 16 === 0) {
        for (let j = 1; j <= 4; j++)
          mix('pad', s.chord[j], s.section === 'breakdown' ? 0.85 : 0.55, j % 2 ? 0.5 : -0.5);
      }
    });
    // Cross-channel dotted eighth delay.
    const delay = Math.round(3 * this.stepLength * DEMO_RATE);
    for (let i = delay; i < samples; i++) {
      left[i] += 0.14 * right[i - delay];
      right[i] += 0.16 * left[i - delay];
      if (i >= samples - 500) {
        left[i] *= (samples - i) / 500;
        right[i] *= (samples - i) / 500;
      }
    }
    return [left, right];
  }
}
