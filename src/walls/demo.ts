import type { Show } from '../studio/model';
import type { AudioAnalysisFrame } from '../types';
import type { Frame as DeskFrame } from '../studio/engine';
import type { Stage } from '../studio/stage';
import { demoMap } from '../studio/score';
import { recordingHash, recordingLength } from '../studio/nightfallRecording';
import { projectWall } from '../studio/projectWall';
import { fieldKept } from '../studio/programFields';
import { exposure, type Flash } from '../studio/flashScore';
import { effectsFor } from './playback';
import { endOf } from './edl';
import { arrange, lookPresets, wallFlashes, wallFrame, sceneAt, type Scene, type Score } from './score';
import { Display, type Frame } from './display';
import { panelPlot } from './panelPlot';

type Track = 'recording' | 'original' | 'tell';
type Cut = [seconds: number, preset: number, level: number];

function nightfall(show: Show) {
  return show.beatSha256 === recordingHash && show.duration === recordingLength;
}

const band = (v: number) => Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;

/** The caller supplies only audio measured for this recording and time.
 * The editor can also audition a first draft before the show has a wall.
 * Match Wall Studio's band mapping without inventing a stem or flash list. */
export function projectWallFrame(show: Show, score: Score, t: number, music?: AudioAnalysisFrame) {
  const linked = !show.wallScore || !!projectWall(show);
  if (linked && nightfall(show)) return wallFrame(score.scenes, t, score.events);
  const levels = linked && show.beatSha256 && music?.active && t >= 0 && t < show.duration
    ? [band(music.kickOnset), band(music.bass), Math.max(band(music.mid), band(music.treble))]
    : [0, 0, 0];
  return wallFrame(score.scenes, t, score.events ?? [], show.duration, levels, undefined, show.bpm);
}

// The arena demo has a scenic screen and no corresponding RGB tiles.
// A renamed project can still recall this rig without inventing a wall
// behind an unrelated 48-fixture plot.
function arenaScreen(show: Show) {
  return show.fixtures.length === 48 && show.fixtures[0]?.id === 'night-arena-1' &&
    !show.fixtures.some(f => f.kind === 'matrix');
}

function festivalScreen(show: Show, output?: DeskFrame) {
  let n = 0;
  for (const f of show.fixtures) {
    if (f.kind !== 'matrix') continue;
    if (!f.enabled || f.ledCount !== 64 || f.width !== .027 || f.height !== .059 ||
        f.rotation || ('projection' in f && f.projection) || (output && output.rgb.get(f.id)?.length !== 192) ||
        f.group !== 'center' || Math.abs(f.depth - 0.96) > 0.001 ||
        Math.abs(f.x - (0.285 + ((n % 16) * 0.43) / 15)) > 0.001 ||
        Math.abs(f.y - (0.35 + Math.floor(n / 16) * 0.064)) > 0.001)
      return false;
    n++;
  }
  return n === 128;
}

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

// Who Else follows the pickup and syncopated rail pattern of the stage score.
// Duplex answers across the centre. The doorway closes in reverse after “Us”.
function tellWall(duration: number) {
  const bpm = 134, beat = 60 / bpm;
  const bar = (n: number) => .09 + (1 + 4 * n) * beat;
  const presets = lookPresets();
  const shot = (n: number, look: number, gain: number, speed = 100, dip = false): Scene => ({
    ...presets[look],
    time: n === 0 ? 0 : bar(n),
    speed: Math.abs(speed), reverse: speed < 0, gain,
    transition: dip ? 'dip' : 'cut',
  });
  const scenes = [
    // Separate openings for the two voices, four source beats apart.
    shot(0, 14, 50),
    { ...shot(0, 14, 57), time: 4.08 },
    { ...shot(0, 14, 57), time: 7.69, inPoint: 4 * beat },
    shot(8, 13, 83), shot(12, 13, 82, -100), shot(14.375, 14, 43, 50, true),
    shot(16, 14, 62, 50), shot(20, 14, 59, -50, true),
    shot(23, 7, 76), shot(24, 7, 80), shot(27, 7, 89, 200),
    shot(28, 14, 96), shot(32, 8, 90), shot(36, 14, 85, 200), shot(40, 10, 85),
    shot(44, 14, 64, -50, true), shot(48, 13, 72, -50, true), shot(52, 7, 85),
    shot(55, 7, 90, 200), shot(56, 14, 98, -100), shot(60, 9, 88),
    shot(64, 14, 31, 50), shot(72, 13, 83), shot(74, 13, 83, -100),
    shot(84, 11, 90), shot(86, 14, 84, 200), shot(88, 14, 84, -100),
    shot(92, 14, 95), shot(96, 8, 89), shot(100, 15, 98),
    shot(106, 13, 70, -50, true), shot(108, 14, 50, 50, true),
  ];
  const hits: Flash[] = [8, 24, 27, 28, 32, 36, 52, 55, 56, 60, 84, 92, 96, 100, 104].map((n, i) => ({
    time: bar(n), kind: [28, 56, 92].includes(n) ? 2 : [3, 7, 6][i % 3],
    strength: [28, 56, 92, 100].includes(n) ? .84 : .63,
  }));
  return (t: number) => {
    const phase = ((t - bar(0)) / beat + 4 + 1e-8) % 4;
    const kick = t < bar(8) ? 0 : Math.exp(-5 * (phase >= 2.5 ? phase - 2.5 : phase));
    return wallFrame(scenes, t, hits, duration, [kick, .65 * kick, .28], undefined, bpm);
  };
}

function soundtrack(track: Track, s: Show) {
  if (track === 'tell') return tellWall(s.duration);
  const presets = arrange(track === 'recording' ? 'patterns' : 'original');
  if (track === 'recording') return (t: number) => wallFrame(presets, t);
  const map = demoMap(s.duration, s.bpm);
  const cuts: Cut[] = map.moments.map((m, i) => [
    m.time,
    [0, 5, 1, 3, 3, 2, 7, 4, 1, 1, 6][i],
    m.scene === 'suspense' ? 0 : 82,
  ]);
  const hits = wallFlashes(map);
  return (t: number) => {
    const i = Math.max(
      0,
      cuts.findLastIndex((c) => c[0] <= t),
    );
    const [start, index, level] = cuts[i];
    const scene = presets[index];
    const end = cuts[i + 1]?.[0] ?? s.duration;
    const beat = (t * s.bpm) / 60;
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
    process?: (frame: Frame, power: number) => Frame, requireMatrix = false, music?: AudioAnalysisFrame) {
    this.overlay = undefined;
    const track = demoTrack(show);
    const saved = projectWall(show);
    if ((!track && !saved) || !(t >= 0 && t < show.duration) || !show.master) return;
    // A custom video can play over an unlit stage. Keep explicit blackouts,
    // operator holds, external video calls and the demos' authored dark cuts.
    const cue = show.cues.findLast((c) => c.time <= t);
    if (!cue || cue.videoCall || fieldKept(cue, 'videoCall') || cue.arc?.level === 0 ||
        cue.balance?.all?.gain === 0 || cue.balance?.matrix?.gain === 0 || cue.balance?.pixels?.gain === 0) return;
    if (!cue.layers.some(l => l.enabled && l.level > 0) &&
        (!saved || track || (nightfall(show) && cue.id.startsWith('night-q')) || fieldKept(cue, 'layers') ||
          cue.layers.some(l => fieldKept(l, l.enabled ? 'level' : 'enabled')))) return;
    const tell = track === 'tell' || (show.cues[0]?.id === 'tell-q1' && show.duration === 207.16);
    const screen = tell && cue.layers.find(l => l.enabled && l.target === 'center' && l.level && l.name.startsWith('Screen · '));
    if (tell && (cue.name === 'White screen' || !screen)) return;
    const arena = arenaScreen(show);
    const native = !!output?.matrixImage;
    const list = !native ? (nightfall(show) ? edit : undefined) ?? saved : undefined;
    if ((native || requireMatrix) && arena) return;
    // A custom surface requires an explicit saved score. If a matrix
    // program owns the frame, leave it with the real LED renderer.
    const custom = !arena && !festivalScreen(show, output);
    const plot = custom && saved && list ? panelPlot(show, output, cue.balance) : undefined;
    if (custom ? !plot : !show.levels.center || cue.balance?.center?.gain === 0) return;
    const key = track + ':' + show.bpm;
    if (track && !list && (!this.frame || key !== this.key)) {
      this.frame = soundtrack(track, show);
      this.key = key;
    }
    const cueFrame = list ? projectWallFrame(show, list, t, music) : track ? this.frame!(t) : undefined;
    if (!cueFrame) return;
    const frame: Frame = {
      ...cueFrame,
      ...(plot ? { plot } : {}),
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
    if (screen) {
      // The dedicated video edit supplies the palette. Keep intentional
      // screen overrides, the level and the demo's original spectral foils.
      if (!list || fieldKept(screen, 'colors')) [frame.ink, frame.flare] = screen.colors;
      frame.gain *= screen.level;
    }
    // Custom panels have independent faders applied by the vertex pass.
    const power = show.master * (plot ? 1 : show.levels.center);
    frame.gain *= power * (arena ? 0.72 : 0.85);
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
    const display = !native && process ? process(frame, power) : frame;
    if (screen && !list && !fieldKept(screen, 'colors') && !screen.program?.fields?.colors &&
        display.ink === frame.ink && display.flare === frame.flare) display.authoredScreen = true;
    return { frame: display, arena, project: !!list && list === saved };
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
    process?: (frame: Frame, power: number) => Frame, music?: AudioAnalysisFrame) {
    const sample = this.source.sample(show, t, flashes, edit, output, process, false, music);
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
