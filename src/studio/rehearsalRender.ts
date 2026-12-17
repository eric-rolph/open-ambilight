import type { AudioAnalysisFrame } from '../types';
import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { Display, type Frame as WallFrame } from '../walls/display';
import { comparisonPose } from './cadCamera';
import { PairedWalls, prepareStage, type CadStageSource } from './cadStageRenderer';
import { ShowEngine, type Frame } from './engine';
import { cameraAngles, type Viewpoint } from './gpu/camera';
import { defaults, type Settings } from './gpu/quality';
import { Renderer, type LightReference } from './gpu/renderer';
import { isLamp } from './heads';
import type { Show } from './model';
import { recordingAnalysis, recordingHash, recordingLength } from './nightfallRecording';
import { seatAt, type HouseView } from './redBowl';
import type { PlaybackPair } from './replayFrames';
import type { TraceSource } from './outputTrace';
import { recordedWall } from './replayMusic';
import { renderScoreSample } from './scoreSample';

export type RehearsalCamera = 'front' | 'wide' | 'side' | 'audience' | 'rear' | 'pixels';
export type RehearsalWallMode = 'show' | 'patch';
type Source = CadStageSource | 'demo + matrix' | 'RGB rows';
type Stage = { renderer: Renderer; walls: PairedWalls; display?: Display };
const settings: Settings = { ...defaults, quality: 'high' };

export function rehearsalPosition(before: Show, after: Show, camera: RehearsalCamera, seat?: HouseView): Viewpoint | undefined {
  if (camera === 'pixels') return;
  const v = before.venue, w = after.venue;
  if (v.width !== w.width || v.depth !== w.depth || v.height !== w.height)
    throw Error('Align both venue dimensions or compare fixture pixels.');
  switch (camera) {
    case 'front': return cameraAngles[0];
    case 'wide': return { ...cameraAngles[0], zoom: .76 };
    case 'side': return cameraAngles[1];
    case 'audience': return cameraAngles[6];
    case 'rear':
      if (v.backdrop !== 'rock' || w.backdrop !== 'rock')
        throw Error('Rear view needs a Red Rocks venue on both sides.');
      return comparisonPose('seat', seat ?? { ...seatAt(69), standing: true, crowd: 'seated' });
    default: throw Error('Choose a rehearsal camera.');
  }
}

function nightfall(show: Show) {
  return show.beatSha256 === recordingHash && show.duration === recordingLength;
}

// Do not inherit motion or effect history from another timestamp or proposal.
function sample(show: Show, time: number, audio: AudioAnalysisFrame) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  return renderScoreSample(engine, show, time, audio).frame;
}

function newStage(): Stage {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
  if (!gl) throw Error('3D rehearsal needs WebGL 2. Use the pixels view for RGB output.');
  try {
    return { renderer: new Renderer(gl), walls: new PairedWalls() };
  } catch (error) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    throw error;
  }
}

/** Fixed-resolution stills. One disposable GPU stage serves both
 * sides. No live desk state, media, autonomous cameras or output connections. */
export class RehearsalRenderer {
  private stage?: Stage;
  private disposed = false;
  seat?: HouseView;

  constructor(private readonly width: number, private readonly height: number) {
    if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4096))
      throw Error('Choose whole image dimensions from 1 to 4096.');
  }

  render(show: Show, time: number, camera: RehearsalCamera, measured: boolean,
    audio?: AudioAnalysisFrame, wallMode: RehearsalWallMode = 'show', source?: TraceSource) {
    return this.capture(show, undefined, time, camera, measured, audio, wallMode, undefined, source).before;
  }

  pair(before: Show, after: Show, time: number, camera: RehearsalCamera, measured: boolean,
    audio?: AudioAnalysisFrame, wallMode: RehearsalWallMode = 'show', playback?: PlaybackPair, source?: TraceSource) {
    return this.capture(before, after, time, camera, measured, audio, wallMode, playback, source);
  }

  private capture(before: Show, proposal: Show | undefined, time: number, camera: RehearsalCamera,
    measured: boolean, audio: AudioAnalysisFrame | undefined, wallMode: RehearsalWallMode, playback?: PlaybackPair,
    audioSource?: TraceSource) {
    if (this.disposed) throw Error('Rehearsal renderer was disposed.');
    if (playback && playback.time !== time) throw Error('Playback and stage timestamps must match.');
    const after = proposal ?? before;
    const pose = rehearsalPosition(before, after, camera, this.seat);
    const input = audio ?? (!playback && measured && nightfall(before) && nightfall(after)
      ? recordingAnalysis(time, 1) : EMPTY_AUDIO_ANALYSIS);
    const a = playback?.before ?? sample(before, time, input);
    const b = playback?.after ?? (proposal ? sample(after, time, input) : a);
    if (!pose) return this.pixelPair(before, proposal, a, b);
    const stage = this.stage ??= newStage();
    // Use the player's exact tick at a cue boundary. A decimal request can be
    // just to either side of it after conversion to the 40 Hz time base.
    const at = playback?.before.fxTime ?? time;
    const wallMusic = recordedWall(before, after, playback?.history.audio ?? audioSource)
      ? playback ? playback.wallMusic : audio
      : undefined;
    const wall = wallMode === 'show'
      ? stage.walls.show(before, after, a, b, at, wallMusic)
      : stage.walls.sample(before, after, a, b, at, true);
    const source: Source = wall?.source ?? 'fixture pixels';
    const reference = { fixtures: before.fixtures.length, lamps: before.fixtures.filter(isLamp).length };
    const left = this.draw(stage, wall?.leftShow ?? before, a, pose, at, reference, wall?.original);
    const right = proposal ? this.draw(stage, wall?.rightShow ?? after, b, pose, at, reference, wall?.proposed) : left;
    return { before: left, after: right, source };
  }

  pixelPair(before: Show, proposal: Show | undefined, a: Frame, b: Frame) {
    const after = proposal ?? before;
    const rows = new Map<string, number>();
    for (const f of [...before.fixtures, ...after.fixtures])
      rows.set(f.id, Math.max(rows.get(f.id) ?? 0, f.ledCount));
    const left = this.pixels(a, rows);
    return { before: left, after: proposal ? this.pixels(b, rows) : left, source: 'RGB rows' as const };
  }

  private target() {
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!ctx) throw Error('Cannot allocate the rehearsal image.');
    return ctx;
  }

  // Align rows by fixture ID and keep the cell pitch fixed when a fixture
  // changes size. Missing rows or cells remain dark on that side.
  private pixels(frame: Frame, rows: Map<string, number>) {
    const ctx = this.target();
    const w = this.width, h = this.height;
    ctx.fillStyle = '#090c13';
    ctx.fillRect(0, 0, w, h);
    const pad = Math.min(10, Math.floor(Math.min(w, h) / 20));
    const count = Math.min(h - 2 * pad, rows.size);
    const dy = (h - 2 * pad) / count;
    const height = Math.max(1, Math.min(Math.floor(dy * .8), Math.ceil(h / 3)));
    const order = Array.from(rows);
    for (let y = 0; y < count; y++) {
      const [id, len] = order[Math.floor((y + .5) * rows.size / count)];
      const rgb = frame.rgb.get(id);
      if (!rgb) continue;
      const cols = Math.min(w - 2 * pad, len), dx = (w - 2 * pad) / cols;
      const top = pad + Math.floor((y + .5) * dy - height / 2);
      for (let x = 0; x < cols; x++) {
        const i = 3 * Math.round(x * (len - 1) / Math.max(1, cols - 1));
        if (i + 2 >= rgb.length) break;
        const start = Math.floor(x * dx);
        ctx.fillStyle = 'rgb(' + rgb[i] + ',' + rgb[i + 1] + ',' + rgb[i + 2] + ')';
        ctx.fillRect(pad + start, top, Math.floor((x + 1) * dx) - start - (dx >= 4 ? 1 : 0), height);
      }
    }
    return ctx.canvas;
  }

  private draw(stage: Stage, show: Show, frame: Frame, pose: Viewpoint, time: number,
    reference: LightReference, wall?: WallFrame) {
    const { renderer } = stage, gl = renderer.gl;
    if (gl.isContextLost()) throw Error('Rehearsal lost its graphics context.');
    prepareStage(renderer, show);
    renderer.draw(show, frame, !show.master, pose, settings, this.width, this.height, 1, true,
      Math.max(.001, time * 1000), wall ? (gl, camera, w, h) => {
        const display = stage.display ??= new Display(gl, true);
        display.draw(wall, camera, w, h, show.venue, show.fixtures.length === 48);
      } : undefined, reference);
    // Copy immediately, before the next upload or browser compositing pass.
    const ctx = this.target();
    ctx.drawImage(gl.canvas, 0, 0, this.width, this.height);
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR)
      throw Error('WebGL could not finish the rehearsal image.');
    return ctx.canvas;
  }

  dispose() {
    this.disposed = true;
    const stage = this.stage;
    this.stage = undefined;
    if (!stage) return;
    const gl = stage.renderer.gl;
    if (gl.isContextLost()) return;
    try {
      stage.display?.destroy();
      stage.renderer.destroy();
    } finally {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
}
