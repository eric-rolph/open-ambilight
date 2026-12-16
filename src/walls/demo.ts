import type { Show } from '../studio/model';
import type { Frame as DeskFrame } from '../studio/engine';
import type { Stage } from '../studio/stage';
import { demoMap } from '../studio/score';
import { recordingHash, recordingLength } from '../studio/nightfallRecording';
import { exposure, type Flash } from '../studio/flashScore';
import { effectsFor } from './playback';
import { endOf } from './edl';
import { arrange, wallFlashes, wallFrame, sceneAt, type Scene, type Score } from './score';
import { Display, type Frame } from './display';

type Track = 'recording' | 'original' | 'tell';
type Cut = [seconds: number, preset: number, level: number];

export function demoTrack(s: Show): Track | undefined {
  const first = s.fixtures[0]?.id;
  if (
    s.name === 'Nightfall' &&
    s.beatSha256 === recordingHash &&
    s.duration === recordingLength &&
    ((first === 'night-arena-1' && s.fixtures.length === 48) ||
      (first === 'night-amphitheatre-1' && s.fixtures.length === 400))
  )
    return 'recording';
  if (s.fixtures.length !== 400) return;
  if (s.name === 'Who Else Did You Tell' && s.cues[0]?.id === 'tell-q1' && s.duration === 207.16)
    return 'tell';
  if (s.name === 'Nightfall' && s.duration === 120 && !s.beatSha256) return 'original';
}

function soundtrack(track: Track, s: Show) {
  const presets = arrange();
  if (track === 'recording') return (t: number) => wallFrame(presets, t);
  let cuts: Cut[], hits: Flash[];
  if (track === 'tell') {
    // The dialogue and title returns follow the authored SoundCloud score.
    const bar = (n: number) => 0.09 + ((1 + 4 * n) * 60) / 134;
    cuts = [
      [0, 5, 41],
      [bar(8), 1, 68],
      [bar(24), 3, 78],
      [bar(28), 2, 89],
      [bar(36), 5, 46],
      [bar(52), 1, 72],
      [bar(56), 6, 93],
      [bar(64), 4, 32],
      [bar(80), 3, 65],
      [bar(84), 7, 93],
      [bar(91), 2, 84],
      [bar(100), 6, 89],
      [bar(112), 5, 0],
    ];
    hits = [8, 24, 27, 28, 29, 32, 33, 52, 55, 56, 57, 60, 61, 80, 82, 84, 91, 95, 100, 106].map((n, i) => ({
      time: bar(n),
      kind: [28, 56, 91].includes(n) ? 2 : [3, 5, 4][i % 3],
      strength: 0.85,
    }));
  } else {
    const map = demoMap(s.duration, s.bpm);
    cuts = map.moments.map((m, i) => [
      m.time,
      [0, 5, 1, 3, 3, 2, 7, 4, 1, 1, 6][i],
      m.scene === 'suspense' ? 0 : 82,
    ]);
    hits = wallFlashes(map);
  }
  return (t: number) => {
    const i = Math.max(
      0,
      cuts.findLastIndex((c) => c[0] <= t),
    );
    const [start, index, level] = cuts[i];
    const scene = presets[index];
    const end = cuts[i + 1]?.[0] ?? s.duration;
    const beat = ((t - (track === 'tell' ? 0.09 : 0)) * s.bpm) / 60;
    const kick = Math.exp(-5 * (beat - Math.floor(beat)));
    return {
      ...scene,
      seconds: ((t - start) * scene.speed) / 100,
      beats: (t - start) * scene.speed * s.bpm / 6000,
      gain: level * Math.max(0, Math.min(1, (end - t) / 0.25)),
      stems: [kick, kick * 0.6, 0.3],
      photo: exposure(hits, t, 1, scene.power),
    };
  };
}

// A wall source owns only procedural score and raster buffers. Independent
// audition views must never share their pixels or a live stage attachment.
export class DemoWallSource {
  private key = '';
  private frame?: (seconds: number) => ReturnType<typeof wallFrame>;
  private preview?: { cue: Scene; base: Show['effects']; effects: Show['effects']; end: number; bpm: number };
  private overlay?: Show;
  renderShow(show: Show) {
    return this.overlay ?? show;
  }
  detach() {
    this.overlay = undefined;
  }
  private raster?: Frame['rgb'];
  sample(show: Show, t: number, flashes: boolean, edit?: Score, output?: DeskFrame,
    process?: (frame: Frame) => Frame, requireMatrix = false) {
    this.overlay = undefined;
    const track = demoTrack(show);
    if (!track || !(t >= 0 && t < show.duration) || !show.master || !show.levels.center) return;
    // Keep the matrix's authored typography, silent cuts and solid-white cue intact.
    const cue = show.cues.findLast((c) => c.time <= t);
    if (!cue || !cue.layers.some((l) => l.level > 0)) return;
    if (
      track === 'tell' &&
      (cue.name === 'White screen' ||
        !cue.layers.some((l) => l.target === 'center' && l.level && l.name.startsWith('Screen · ')))
    )
      return;
    const arena = show.fixtures.length === 48;
    const native = output?.matrixImage;
    // Use the emitters themselves on other plots. A generic overlay must
    // never obscure a programmed, muted or differently mapped surface.
    if ((native || requireMatrix) && arena) return;
    if (!arena) {
      let n = 0;
      for (const f of show.fixtures) {
        if (f.kind !== 'matrix') continue;
        if (
          !f.enabled || ((native || requireMatrix) && (f.ledCount !== 64 || f.width !== .027 || f.height !== .059 ||
            f.rotation || ('projection' in f && f.projection) || output?.rgb.get(f.id)?.length !== 192)) ||
          f.group !== 'center' ||
          Math.abs(f.depth - 0.96) > 0.001 ||
          Math.abs(f.x - (0.285 + ((n % 16) * 0.43) / 15)) > 0.001 ||
          Math.abs(f.y - (0.35 + Math.floor(n / 16) * 0.064)) > 0.001
        )
          return;
        n++;
      }
      if (n !== 128) return;
    }
    const key = track + show.bpm;
    if (!this.frame || key !== this.key) {
      this.frame = soundtrack(track, show);
      this.key = key;
    }
    const list = track === 'recording' && !native ? edit : undefined;
    const frame: Frame = {
      ...(list ? wallFrame(list.scenes, t, list.events) : this.frame(t)),
      mix: 0,
      mask: list?.mask ?? 0,
      mesh: list?.mesh ?? false,
    };
    // The GPU sees the replacement laser layer only during this render.
    // Never write imported cues to the patch, project or output frame.
    if (list) {
      const i = sceneAt(list.scenes, t),
        cut = list.scenes[i];
      const end = endOf(list.scenes, i, show.duration);
      if (cut.laser && cut.laser !== 'score') {
        const cached = this.preview;
        if (
          !cached ||
          cached.cue !== cut ||
          cached.end !== end ||
          cached.base !== show.effects ||
          cached.bpm !== show.bpm
        )
          this.preview = {
            cue: cut,
            base: show.effects,
            end,
            bpm: show.bpm,
            effects: effectsFor(show.effects ?? [], cut, end, show.bpm),
          };
        this.overlay = { ...show, effects: this.preview!.effects };
      }
    }
    frame.gain *= show.master * show.levels.center * (arena ? 0.72 : 0.85);
    if (native) {
      // 64 RGB points per cabinet, wired in alternating rows. Mirror the
      // plotting rule in computeFixtureLedCoords, including its partial row.
      const columns = Math.round(Math.sqrt(64 * .027 / .059)), rows = Math.ceil(64 / columns);
      const width = 16 * columns, height = 8 * rows;
      const raster = this.raster ??= { width, height, data: new Uint8Array(width * height * 4) };
      let tile = 0;
      for (const f of show.fixtures) {
        if (f.kind !== 'matrix') continue;
        const bytes = output.rgb.get(f.id)!;
        for (let i = 0; i < 64; i++) {
          const r = Math.floor(i / columns), c = r % 2 ? columns - 1 - i % columns : i % columns;
          const dest = ((Math.floor(tile / 16) * rows + r) * width + tile % 16 * columns + c) * 4;
          raster.data[dest] = bytes[i * 3];
          raster.data[dest + 1] = bytes[i * 3 + 1];
          raster.data[dest + 2] = bytes[i * 3 + 2];
          raster.data[dest + 3] = 255;
        }
        tile++;
      }
      frame.rgb = raster;
      frame.gain = 100;
      frame.photo = undefined;
    }
    if (!flashes) frame.photo = undefined;
    // Native pixels have already passed through the stage preview. Only process a procedural frame once.
    const display = !native && process ? process(frame) : frame;
    return { frame: display, arena };
  }
}

// Scoped to preview rendering. The handle is detached immediately after each
// draw so it can't leak into a desk frame, a comparison or a different project.
export class DemoWall {
  private display?: Display;
  constructor(private stage: Stage) {
    stage.gpu.layer.addEventListener('webglcontextlost', () => {
      this.display = undefined;
    });
  }
  private readonly source = new DemoWallSource();
  renderShow(show: Show) {
    return this.source.renderShow(show);
  }
  attach(show: Show, t: number, flashes: boolean, edit?: Score, output?: DeskFrame,
    process?: (frame: Frame) => Frame) {
    const sample = this.source.sample(show, t, flashes, edit, output, process);
    if (!sample) return;
    this.stage.gpu.surface = (gl, camera, w, h) => {
      this.display ??= new Display(gl, true);
      this.display.draw(sample.frame, camera, w, h, show.venue, sample.arena);
    };
  }
  detach() {
    this.source.detach();
    this.stage.gpu.surface = undefined;
  }
}
