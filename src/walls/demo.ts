import type { Show } from '../studio/model';
import type { Stage } from '../studio/stage';
import { demoMap } from '../studio/score';
import { recordingHash, recordingLength } from '../studio/nightfallRecording';
import { exposure, scoreFlashes, type Flash } from '../studio/flashScore';
import { arrange, wallFrame } from './score';
import { Display, type Frame } from './display';

type Track = 'recording' | 'original' | 'tell';
type Cut = [seconds: number, preset: number, level: number];

export function demoTrack(s: Show): Track | undefined {
  const first = s.fixtures[0]?.id;
  if (s.name === 'Nightfall' && s.beatSha256 === recordingHash && s.duration === recordingLength &&
    ((first === 'night-arena-1' && s.fixtures.length === 48) ||
    (first === 'night-amphitheatre-1' && s.fixtures.length === 400))) return 'recording';
  if (s.fixtures.length !== 400) return;
  if (s.name === 'Who Else Did You Tell' && s.cues[0]?.id === 'tell-q1' && s.duration === 207.16) return 'tell';
  if (s.name === 'Nightfall' && s.duration === 120 && !s.beatSha256) return 'original';
}

function soundtrack(track: Track, s: Show) {
  const presets = arrange();
  if (track === 'recording') return (t: number) => wallFrame(presets, t);
  let cuts: Cut[], hits: Flash[];
  if (track === 'tell') {
    // The dialogue and title returns follow the authored SoundCloud score.
    const bar = (n: number) => .09 + (1 + 4*n) * 60 / 134;
    cuts = [[0, 5, 41], [bar(8), 1, 68], [bar(24), 3, 78], [bar(28), 2, 89],
      [bar(36), 5, 46], [bar(52), 1, 72], [bar(56), 6, 93], [bar(64), 4, 32],
      [bar(80), 3, 65], [bar(84), 7, 93], [bar(91), 2, 84], [bar(100), 6, 89],
      [bar(112), 5, 0]];
    hits = [8,24,27,28,29,32,33,52,55,56,57,60,61,80,82,84,91,95,100,106]
      .map((n, i) => ({ time: bar(n), kind: [28,56,91].includes(n) ? 2 : [3,5,4][i%3], strength: .85 }));
  } else {
    const map = demoMap(s.duration, s.bpm);
    cuts = map.moments.map((m, i) => [m.time, [0,5,1,3,3,2,7,4,1,1,6][i], m.scene === 'suspense' ? 0 : 82]);
    hits = scoreFlashes(map);
  }
  return (t: number) => {
    const i = Math.max(0, cuts.findLastIndex(c => c[0] <= t));
    const [start, index, level] = cuts[i];
    const scene = presets[index];
    const end = cuts[i + 1]?.[0] ?? s.duration;
    const beat = (t - (track === 'tell' ? .09 : 0)) * s.bpm / 60;
    const kick = Math.exp(-5 * (beat - Math.floor(beat)));
    return { ...scene, seconds: (t-start)*scene.speed/100,
      gain: level * Math.max(0, Math.min(1,(end-t)/.25)),
      stems: [kick, kick*.6, .3], photo: exposure(hits, t, 1, scene.power) };
  };
}

// Scoped to preview rendering. The handle is detached immediately after each
// draw so it can't leak into a desk frame, a comparison or a different project.
export class DemoWall {
  private display?: Display;
  private key = '';
  private frame?: (seconds: number) => ReturnType<typeof wallFrame>;
  constructor(private stage: Stage) {
    stage.gpu.layer.addEventListener('webglcontextlost', () => { this.display = undefined; });
  }
  attach(show: Show, t: number, flashes: boolean) {
    const track = demoTrack(show);
    if (!track || !(t >= 0 && t < show.duration) || !show.master || !show.levels.center) return;
    // Keep the matrix's authored typography, silent cuts and solid-white cue intact.
    const cue = show.cues.findLast(c => c.time <= t);
    if (!cue || !cue.layers.some(l => l.level > 0)) return;
    if (track === 'tell' && (cue.name === 'White screen' || !cue.layers.some(l =>
      l.target === 'center' && l.level && l.name.startsWith('Screen · ')))) return;
    const arena = show.fixtures.length === 48;
    if (!arena) {
      let n = 0;
      for (const f of show.fixtures) {
        if (f.kind !== 'matrix') continue;
        if (!f.enabled || f.group !== 'center' || Math.abs(f.depth - .96) > .001 ||
          Math.abs(f.x - (.285 + (n % 16) * .43 / 15)) > .001 ||
          Math.abs(f.y - (.35 + Math.floor(n/16) * .064)) > .001) return;
        n++;
      }
      if (n !== 128) return;
    }
    const key = track + show.bpm;
    if (!this.frame || key !== this.key) {
      this.frame = soundtrack(track, show);
      this.key = key;
    }
    const frame: Frame = { ...this.frame(t), mix: 0, mask: 0, mesh: false };
    frame.gain *= show.master * show.levels.center * (arena ? .72 : .85);
    if (!flashes) frame.photo = undefined;
    this.stage.gpu.surface = (gl, camera, w, h) => {
      this.display ??= new Display(gl, true);
      this.display.draw(frame, camera, w, h, show.venue, arena);
    };
  }
  detach() { this.stage.gpu.surface = undefined; }
}
