import { AudioAnalysisFrame, BeatOverlayMode, MusicRoutineId, RGB } from '../types';
import { clamp01, hsvToRgb } from './math';
import { rgbToHsv } from '../driver/postProcess';

export interface MusicRoutineMeta {
  id: Exclude<MusicRoutineId, 'auto'>;
  name: string;
  tag: string;
  description: string;
}

export const MUSIC_ROUTINES: readonly MusicRoutineMeta[] = [
  {
    id: 'stack5',
    name: '5-Strip Instrument Stack',
    tag: '5×24 EQ',
    description: 'Sub-Bass, Kick, Synths, Vocals & Air—one live band per strip with gravity peak-hold caps.',
  },
  {
    id: 'shockwave_arena',
    name: 'Kick-Drum Shockwave Arena',
    tag: 'EDM / Club',
    description: 'Every kick launches glowing neon rings outward from center while hi-hats sparkle on the edges.',
  },
  {
    id: 'concert_lasers',
    name: 'Concert Moving-Head Lasers',
    tag: 'Stage DMX',
    description: 'Theatrical sweeping searchlight beams that snap direction and strobe white-cyan on snare hits.',
  },
  {
    id: 'firework_beats',
    name: 'Firework Beat Bursts',
    tag: 'Festival',
    description: 'Dark velvet sky where kicks and snares launch sparkling physics fireworks with glowing embers.',
  },
  {
    id: 'liquid_plasma',
    name: 'Liquid Bass Plasma',
    tag: 'Dynamic',
    description: 'Serene oceanic nebula during quiet verses that erupts into iridescent waves on every drop.',
  },
  {
    id: 'bass_clash',
    name: 'Bass vs. Treble Clash',
    tag: 'Kinetic',
    description: 'Molten kick fire pushes from the left while cyan treble plasma pushes from the right—sparks at center.',
  },
  {
    id: 'synthwave_eq',
    name: 'Synthwave EQ Horizon',
    tag: 'Outrun',
    description: 'Molten sunset hills driven by low-end warmth with electric cyan treble shimmer across the horizon.',
  },
  {
    id: 'lofi_candle',
    name: 'Lo-Fi Acoustic Candlelight',
    tag: 'Chill',
    description: 'Ultra-smooth warm amber & rose breathing driven gently by vocals—zero harsh flashing.',
  },
];

interface ShockRing {
  radius: number; // 0..0.6 (normalized distance from center)
  speed: number;
  hue: number;
  intensity: number;
}

interface BeatSpark {
  pos: number; // 0..1
  vel: number;
  hue: number;
  life: number; // 1..0
}

/**
 * Stateful 8-routine Concert Music Light Show engine tailored for 5x24 (120-LED) strips.
 */
export class ConcertMusicEngine {
  private peakCaps: number[] = [0, 0, 0, 0, 0];
  private peakVel: number[] = [0, 0, 0, 0, 0];
  private rings: ShockRing[] = [];
  private sparks: BeatSpark[] = [];
  private laserDir = 1;
  private laserPhase = 0;
  private laserFlash = 0;
  private prevKick = 0;
  private prevSnare = 0;
  private smoothVocals = 0;
  private smoothBass = 0;
  private lastT = 0;

  private stepPhysics(analysis: AudioAnalysisFrame, t: number): number {
    const dt = Math.max(0.001, Math.min(0.08, t - this.lastT > 0 ? t - this.lastT : 0.016));
    this.lastT = t;

    const kickRising = analysis.kickOnset > 0.32 && analysis.kickOnset > this.prevKick + 0.08;
    const snareRising = analysis.snareOnset > 0.28 && analysis.snareOnset > this.prevSnare + 0.07;
    this.prevKick = analysis.kickOnset;
    this.prevSnare = analysis.snareOnset;

    this.smoothVocals += (analysis.mid - this.smoothVocals) * Math.min(1, dt * 4.0);
    this.smoothBass += (analysis.bass - this.smoothBass) * Math.min(1, dt * 6.0);

    // 1. Update gravity peak caps for 5-Strip Instrument Stack
    for (let b = 0; b < 5; b++) {
      const lvl = analysis.bands5[b] || 0;
      if (lvl >= this.peakCaps[b]) {
        this.peakCaps[b] = lvl;
        this.peakVel[b] = 0;
      } else {
        this.peakVel[b] += 1.45 * dt;
        this.peakCaps[b] = Math.max(0, this.peakCaps[b] - this.peakVel[b] * dt);
      }
    }

    // 2. Spawn shockwave rings on kick hits
    if (kickRising && this.rings.length < 8) {
      this.rings.push({
        radius: 0.01,
        speed: 0.42 + analysis.kickOnset * 0.45,
        hue: (t * 0.14 + analysis.treble * 0.4) % 1.0,
        intensity: clamp01(0.7 + analysis.kickOnset * 0.35),
      });
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].radius += this.rings[i].speed * dt;
      this.rings[i].intensity *= Math.pow(0.28, dt);
      if (this.rings[i].radius > 0.65 || this.rings[i].intensity < 0.03) {
        this.rings.splice(i, 1);
      }
    }

    // 3. Moving-head laser snap on snares
    if (snareRising) {
      this.laserDir *= -1;
      this.laserFlash = Math.min(1, 0.65 + analysis.snareOnset * 0.4);
    }
    this.laserPhase += dt * (1.2 + analysis.overall * 2.4) * this.laserDir;
    this.laserFlash *= Math.pow(0.06, dt);

    // 4. Firework beat bursts on kicks & snares
    if ((kickRising || snareRising) && this.sparks.length < 48) {
      const origin = 0.12 + Math.abs(Math.sin(t * 7.13 + analysis.bass * 9.0)) * 0.76;
      const baseHue = kickRising ? (t * 0.18) % 1.0 : (t * 0.18 + 0.5) % 1.0;
      const count = kickRising ? 10 : 7;
      for (let k = 0; k < count; k++) {
        const dir = k % 2 === 0 ? 1 : -1;
        const mag = 0.06 + ((k + 1) / count) * (0.28 + analysis.overall * 0.25);
        this.sparks.push({
          pos: origin,
          vel: dir * mag,
          hue: (baseHue + (k * 0.035)) % 1.0,
          life: 1.0,
        });
      }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.pos += sp.vel * dt;
      sp.vel *= Math.pow(0.32, dt);
      sp.life -= dt * 1.15;
      if (sp.life <= 0 || sp.pos < -0.05 || sp.pos > 1.05) {
        this.sparks.splice(i, 1);
      }
    }

    return dt;
  }

  private renderRoutine(
    routineId: Exclude<MusicRoutineId, 'auto'>,
    numLeds: number,
    analysis: AudioAnalysisFrame,
    t: number,
    stripSegments?: number[]
  ): RGB[] {
    const n = Math.max(1, numLeds);
    const out: RGB[] = new Array(n);

    // Gentle standby aurora when waiting for user to start audio capture
    if (!analysis.active) {
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        const wave = 0.5 + 0.5 * Math.sin(u * Math.PI * 3 - t * 1.4);
        out[i] = hsvToRgb((0.55 + u * 0.2 + t * 0.02) % 1, 0.85, 0.08 + wave * 0.14);
      }
      return out;
    }

    if (routineId === 'stack5') {
      const segs =
        stripSegments && stripSegments.length > 0 && stripSegments.reduce((a, b) => a + b, 0) === n
          ? stripSegments
          : [
              Math.floor(n / 5),
              Math.floor(n / 5),
              Math.floor(n / 5),
              Math.floor(n / 5),
              n - 4 * Math.floor(n / 5),
            ];
      const colors: RGB[] = [
        [1.0, 0.06, 0.34], // Sub-Bass
        [1.0, 0.44, 0.04], // Kick
        [0.05, 0.94, 0.48], // Synths
        [0.04, 0.78, 1.0], // Vocals
        [0.72, 0.32, 1.0], // Air/Treble
      ];

      let offset = 0;
      for (let s = 0; s < segs.length; s++) {
        const len = Math.max(1, segs[s]);
        const bIdx = Math.min(4, Math.floor((s / Math.max(1, segs.length)) * 5));
        const lvl = analysis.bands5[bIdx];
        const peakPos = this.peakCaps[bIdx] * (len - 1);
        const col = colors[bIdx];
        const fill = lvl * len;

        for (let i = 0; i < len && offset + i < n; i++) {
          const distFill = fill - i;
          const barV = distFill >= 1 ? 0.92 : distFill > 0 ? distFill * 0.92 : 0.04;
          const peakGlow = Math.exp(-Math.pow((i - peakPos) / 0.9, 2)) * (this.peakCaps[bIdx] > 0.06 ? 1 : 0);
          out[offset + i] = [
            clamp01(col[0] * barV + peakGlow * 0.95),
            clamp01(col[1] * barV + peakGlow * 0.95),
            clamp01(col[2] * barV + peakGlow),
          ];
        }
        offset += len;
      }
      return out;
    }

    if (routineId === 'shockwave_arena') {
      const centerGlow = 0.08 + analysis.kickOnset * 0.85;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const dCenter = Math.abs(u - 0.5);
        // Deep club floor pulse at center
        const core = Math.exp(-Math.pow(dCenter / 0.11, 2)) * centerGlow;
        const coreRgb = hsvToRgb((0.88 + analysis.bass * 0.12) % 1, 0.95, core);
        let r = coreRgb[0];
        let g = coreRgb[1];
        let b = coreRgb[2];

        // Expanding kick shockwave rings
        for (let k = 0; k < this.rings.length; k++) {
          const ring = this.rings[k];
          const w = Math.exp(-Math.pow((dCenter - ring.radius) / 0.045, 2)) * ring.intensity;
          if (w > 0.01) {
            const c = hsvToRgb(ring.hue, 0.95, w);
            r += c[0];
            g += c[1];
            b += c[2];
          }
        }

        // Crisp hi-hat sparkles on outer 30% of strips
        if (dCenter > 0.25 && analysis.hihatOnset > 0.15) {
          const hash = Math.abs(Math.sin(i * 19.37 + Math.floor(t * 20) * 3.71));
          if (hash > 0.86) {
            const sp = analysis.hihatOnset * 0.95;
            r += sp;
            g += sp * 0.95;
            b += sp;
          }
        }

        out[i] = [clamp01(r), clamp01(g), clamp01(b)];
      }
      return out;
    }

    if (routineId === 'concert_lasers') {
      const beamPositions = [
        0.5 + 0.42 * Math.sin(this.laserPhase),
        0.5 + 0.42 * Math.sin(this.laserPhase * 1.35 + 2.1),
        0.5 + 0.42 * Math.cos(this.laserPhase * 0.85 + 4.2),
      ];
      const beamHues = [(t * 0.06) % 1, (t * 0.06 + 0.33) % 1, (t * 0.06 + 0.62) % 1];
      const haze = 0.05 + analysis.bass * 0.22;

      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        let r = 0.04 * haze;
        let g = 0.02 * haze;
        let b = 0.18 * haze;

        for (let k = 0; k < beamPositions.length; k++) {
          const width = 0.028 + analysis.mid * 0.032;
          const beam = Math.exp(-Math.pow((u - beamPositions[k]) / width, 2));
          if (beam > 0.01) {
            const c = hsvToRgb(beamHues[k], 0.92, beam * (0.65 + analysis.overall * 0.4));
            r += c[0];
            g += c[1];
            b += c[2];
          }
        }

        // Crisp snare strobe accent
        if (this.laserFlash > 0.04) {
          const st = this.laserFlash * (0.55 + 0.45 * Math.sin(u * Math.PI));
          r += st * 0.75;
          g += st * 0.92;
          b += st;
        }
        out[i] = [clamp01(r), clamp01(g), clamp01(b)];
      }
      return out;
    }

    if (routineId === 'firework_beats') {
      for (let i = 0; i < n; i++) {
        out[i] = [0.01, 0.01, 0.03 + analysis.bass * 0.05];
      }
      for (let s = 0; s < this.sparks.length; s++) {
        const sp = this.sparks[s];
        const center = sp.pos * (n - 1);
        const lo = Math.max(0, Math.floor(center - 2));
        const hi = Math.min(n - 1, Math.ceil(center + 2));
        const col = hsvToRgb(sp.hue, 0.85, clamp01(sp.life * 1.15));
        for (let i = lo; i <= hi; i++) {
          const w = Math.exp(-Math.pow((i - center) / 1.1, 2));
          out[i] = [
            clamp01(out[i][0] + col[0] * w),
            clamp01(out[i][1] + col[1] * w),
            clamp01(out[i][2] + col[2] * w),
          ];
        }
      }
      return out;
    }

    if (routineId === 'liquid_plasma') {
      const surge = 0.35 + analysis.overall * 0.65 + analysis.kickOnset * 0.35;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        const p1 = Math.sin(u * 8.0 + t * (1.2 + analysis.bass * 2.5));
        const p2 = Math.sin(u * 14.0 - t * (0.9 + analysis.mid * 2.0) + p1 * 1.3);
        const hue = (0.56 + 0.25 * p2 + analysis.bass * 0.18 + t * 0.03) % 1;
        const val = clamp01((0.18 + 0.55 * (0.5 + 0.5 * p2)) * surge);
        out[i] = hsvToRgb(hue < 0 ? hue + 1 : hue, 0.88 + analysis.treble * 0.12, val);
      }
      return out;
    }

    if (routineId === 'bass_clash') {
      const split = clamp01(0.5 + (analysis.bass - analysis.treble) * 0.34);
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const distSplit = Math.abs(u - split);
        const clashSpark = Math.exp(-Math.pow(distSplit / 0.045, 2)) * (0.35 + analysis.snareOnset * 0.85 + analysis.kickOnset * 0.5);

        if (u < split) {
          const ratio = u / Math.max(0.05, split);
          const wave = 0.65 + 0.35 * Math.sin(u * 18 - t * 6.5);
          const v = clamp01((0.18 + analysis.bass * 0.85) * (0.55 + 0.45 * ratio) * wave);
          const c = hsvToRgb(0.02 + (1 - ratio) * 0.07, 0.98, v);
          out[i] = [clamp01(c[0] + clashSpark), clamp01(c[1] + clashSpark * 0.85), clamp01(c[2] + clashSpark * 0.6)];
        } else {
          const ratio = (1 - u) / Math.max(0.05, 1 - split);
          const wave = 0.65 + 0.35 * Math.sin(u * 22 + t * 7.2);
          const v = clamp01((0.18 + Math.max(analysis.treble, analysis.mid * 0.8) * 0.85) * (0.55 + 0.45 * ratio) * wave);
          const c = hsvToRgb(0.52 + (1 - ratio) * 0.14, 0.95, v);
          out[i] = [clamp01(c[0] + clashSpark * 0.85), clamp01(c[1] + clashSpark * 0.95), clamp01(c[2] + clashSpark)];
        }
      }
      return out;
    }

    if (routineId === 'synthwave_eq') {
      const hillRadius = 0.12 + analysis.bass * 0.38;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const d = Math.abs(u - 0.5);
        const hill = clamp01(1 - d / Math.max(0.05, hillRadius));
        const sunHue = 0.94 - hill * 0.12; // magenta -> warm sunset gold
        const sunRgb = hsvToRgb(sunHue < 0 ? sunHue + 1 : sunHue, 0.95, Math.pow(hill, 0.8) * (0.45 + analysis.bass * 0.6));
        const shimmer = (0.5 + 0.5 * Math.sin(u * 28 - t * 5.0)) * analysis.treble * (0.35 + d * 1.1);
        const cyanRgb: RGB = [0.02 * shimmer, 0.82 * shimmer, 1.0 * shimmer];
        out[i] = [
          clamp01(sunRgb[0] + cyanRgb[0]),
          clamp01(sunRgb[1] + cyanRgb[1]),
          clamp01(sunRgb[2] + cyanRgb[2]),
        ];
      }
      return out;
    }

    // lofi_candle: serene warm amber/rose breathing driven gently by vocals & acoustic warmth
    const warmth = clamp01(0.28 + this.smoothVocals * 0.55 + this.smoothBass * 0.25);
    for (let i = 0; i < n; i++) {
      const u = n > 1 ? i / (n - 1) : 0;
      const sway = 0.82 + 0.18 * Math.sin(u * 5.5 + t * 0.9) * Math.cos(u * 2.8 - t * 0.5);
      const hue = 0.055 + 0.03 * Math.sin(u * 3.1 + t * 0.35) - this.smoothVocals * 0.02;
      const sat = 0.82 - this.smoothVocals * 0.12;
      out[i] = hsvToRgb(hue < 0 ? hue + 1 : hue, sat, clamp01(warmth * sway));
    }
    return out;
  }

  public render(
    numLeds: number,
    routineId: MusicRoutineId,
    analysis: AudioAnalysisFrame,
    t: number,
    stripSegments?: number[],
    routineDurationSec = 24
  ): { pixels: RGB[]; activeRoutine: MusicRoutineMeta } {
    this.stepPhysics(analysis, t);

    if (routineId !== 'auto') {
      const meta = MUSIC_ROUTINES.find((r) => r.id === routineId) || MUSIC_ROUTINES[0];
      return {
        pixels: this.renderRoutine(meta.id, numLeds, analysis, t, stripSegments),
        activeRoutine: meta,
      };
    }

    // Auto-rotate through all 8 Concert Music routines with smooth 1.5s crossfade!
    const total = MUSIC_ROUTINES.length;
    const dur = Math.max(8, routineDurationSec);
    const cycle = total * dur;
    const pos = ((t % cycle) + cycle) % cycle;
    const idx = Math.floor(pos / dur);
    const localT = pos - idx * dur;
    const currMeta = MUSIC_ROUTINES[idx];
    const currPixels = this.renderRoutine(currMeta.id, numLeds, analysis, t, stripSegments);

    const fadeSec = 1.5;
    if (localT > dur - fadeSec) {
      const nextMeta = MUSIC_ROUTINES[(idx + 1) % total];
      const nextPixels = this.renderRoutine(nextMeta.id, numLeds, analysis, t, stripSegments);
      const mix = clamp01((localT - (dur - fadeSec)) / fadeSec);
      const blended: RGB[] = currPixels.map((c, i) => [
        c[0] * (1 - mix) + nextPixels[i][0] * mix,
        c[1] * (1 - mix) + nextPixels[i][1] * mix,
        c[2] * (1 - mix) + nextPixels[i][2] * mix,
      ]);
      return { pixels: blended, activeRoutine: currMeta };
    }

    return { pixels: currPixels, activeRoutine: currMeta };
  }
}

/**
 * Stateful Beat-Sync Overlay FX processor that layers Spotify/audio beats over ANY of the 43 scenes.
 */
export class BeatOverlayProcessor {
  private waves: ShockRing[] = [];
  private prevKick = 0;
  private kineticBoost = 1.0;
  private huePop = 0;

  public getKineticSpeedMultiplier(mode: BeatOverlayMode, analysis: AudioAnalysisFrame, dt: number): number {
    if (!analysis.active || mode !== 'kinetic') {
      this.kineticBoost = 1.0;
      return 1.0;
    }
    const target = 1.0 + analysis.kickOnset * 1.9 + analysis.bass * 0.45;
    if (target > this.kineticBoost) {
      this.kineticBoost = this.kineticBoost * 0.4 + target * 0.6;
    } else {
      this.kineticBoost += (1.0 - this.kineticBoost) * Math.min(1, dt * 4.5);
    }
    return Math.max(1.0, Math.min(3.2, this.kineticBoost));
  }

  public applyOverlay(
    pixels: RGB[],
    mode: BeatOverlayMode,
    analysis: AudioAnalysisFrame,
    t: number,
    dt: number
  ): RGB[] {
    if (!analysis.active) {
      this.waves = [];
      return pixels;
    }

    const n = pixels.length;
    const kickRising = analysis.kickOnset > 0.3 && analysis.kickOnset > this.prevKick + 0.08;
    this.prevKick = analysis.kickOnset;

    if (mode === 'pump') {
      // Musical club pump: verses rest at 0.72x so kick drums bloom crisply to 1.38x
      const mul = 0.72 + analysis.kickOnset * 0.58 + analysis.bass * 0.16;
      return pixels.map(([r, g, b]) => [clamp01(r * mul), clamp01(g * mul), clamp01(b * mul)] as RGB);
    }

    if (mode === 'kinetic') {
      // Complement speed surge with a clean electric boost on kick peaks
      const boost = 0.88 + analysis.kickOnset * 0.38;
      return pixels.map(([r, g, b]) => [clamp01(r * boost), clamp01(g * boost), clamp01(b * boost)] as RGB);
    }

    if (mode === 'shockwave') {
      if (kickRising && this.waves.length < 5) {
        this.waves.push({
          radius: 0.01,
          speed: 0.48 + analysis.kickOnset * 0.4,
          hue: (t * 0.16 + analysis.mid * 0.35) % 1.0,
          intensity: clamp01(0.6 + analysis.kickOnset * 0.38),
        });
      }
      for (let i = this.waves.length - 1; i >= 0; i--) {
        this.waves[i].radius += this.waves[i].speed * dt;
        this.waves[i].intensity *= Math.pow(0.24, dt);
        if (this.waves[i].radius > 0.62 || this.waves[i].intensity < 0.03) {
          this.waves.splice(i, 1);
        }
      }
      if (this.waves.length === 0) return pixels;

      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const d = Math.abs(u - 0.5);
        let [r, g, b] = pixels[i];
        for (let wIdx = 0; wIdx < this.waves.length; wIdx++) {
          const w = this.waves[wIdx];
          const ring = Math.exp(-Math.pow((d - w.radius) / 0.04, 2)) * w.intensity;
          if (ring > 0.01) {
            const c = hsvToRgb(w.hue, 0.9, ring * 0.85);
            r += c[0];
            g += c[1];
            b += c[2];
          }
        }
        out[i] = [clamp01(r), clamp01(g), clamp01(b)];
      }
      return out;
    }

    // sparkle: snare hue pop + diamond-white hi-hat twinkles layered over any scene
    if (analysis.snareOnset > 0.35) {
      this.huePop = Math.min(0.18, this.huePop + analysis.snareOnset * 0.06);
    } else {
      this.huePop *= Math.pow(0.15, dt);
    }

    const out: RGB[] = new Array(n);
    const frameBucket = Math.floor(t * 22);
    for (let i = 0; i < n; i++) {
      let [r, g, b] = pixels[i];
      if (this.huePop > 0.006) {
        const [h, s, v] = rgbToHsv(r, g, b);
        [r, g, b] = hsvToRgb((h + this.huePop) % 1, s, v);
      }
      if (analysis.hihatOnset > 0.14) {
        const hash = Math.abs(Math.sin(i * 23.17 + frameBucket * 5.93));
        if (hash > 0.88) {
          const sp = analysis.hihatOnset * 0.92;
          r = clamp01(r + sp);
          g = clamp01(g + sp * 0.95);
          b = clamp01(b + sp);
        }
      }
      out[i] = [r, g, b];
    }
    return out;
  }
}
