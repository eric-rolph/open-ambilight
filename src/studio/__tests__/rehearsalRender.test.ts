import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { arrange } from '../../walls/score';
import { cueLoop } from '../cadLoop';
import { FrameMotion } from '../frameMotion';
import { cameraAngles } from '../gpu/camera';
import { cueAt } from '../model';
import { nightfallRecordingShow, recordingAnalysis } from '../nightfallRecording';
import { productionNightfall } from '../nightfallRig';
import { pixelDefaults } from '../pixelLook';
import { createShow, fixture } from '../presets';
import { bindWall } from '../projectWall';
import { assistantRecording } from '../rehearsalInput';
import { tracePlayer, traceSignal } from '../outputTrace';
import { RehearsalRenderer } from '../rehearsalRender';
import { replaySamples } from '../replayFrames';
import { replayMotion, type MotionRequest } from '../replayMotion';
import { rehearsalSignal } from '../replayMusic';
import type { ScoreRequest } from '../scoreMotion.worker';
import * as score from '../scoreSample';

vi.mock('../gpu/renderer', () => ({
  Renderer: class {
    constructor(readonly gl: ReturnType<typeof setup>['gl']) {}
    prepare() {}
    get draw() { return this.gl.draw; }
    get destroy() { return this.gl.destroy; }
  },
}));

vi.mock('../../walls/display', () => ({
  Display: class {
    constructor(readonly gl: ReturnType<typeof setup>['gl']) {}
    get draw() { return this.gl.wall; }
    get destroy() { return this.gl.closeWall; }
  },
}));

// The real ShowEngine and wall sampler feed an instrumented WebGL boundary.
function setup(available = true) {
  const release = vi.fn(), webgl = vi.fn();
  const gl = {
    canvas: {}, NO_ERROR: 0, getError: vi.fn(() => 0), isContextLost: vi.fn(() => false),
    draw: vi.fn(), destroy: vi.fn(), wall: vi.fn(), closeWall: vi.fn(),
    getExtension: () => ({ loseContext: release }),
  };
  gl.draw.mockImplementation((...args) => args[10]?.(gl, {}, args[5], args[6]));
  const contexts: { drawImage: ReturnType<typeof vi.fn>; fillRect: ReturnType<typeof vi.fn> }[] = [];
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn(), getContext: (type: string) => {
        if (type === 'webgl2') {
          webgl();
          gl.canvas = canvas;
          return available ? gl : null;
        }
        const ctx = { canvas, drawImage: vi.fn(), fillRect: vi.fn() };
        contexts.push(ctx);
        return ctx;
      } };
      return canvas;
    },
  });
  return { gl, webgl, release, contexts, renderer: new RehearsalRenderer(480, 270) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('linked recording previews', () => {
  function linked() {
    const s = createShow('blank');
    s.fixtures = [fixture('matrix', 'center')];
    s.duration = 8;
    s.cues = [s.cues[0]];
    s.beatSha256 = 'c'.repeat(64);
    s.beatOffset = 0;
    s.wallScore = bindWall(s, { format: 'open-ambilight/walls-1',
      mask: 0, mesh: false, mix: 0, scenes: [arrange()[0]] });
    const draft = structuredClone(s);
    draft.wallScore!.score.scenes[0].look = 9;
    const input = { audio: 'recording' as const, sensitivity: .85,
      bins: new Uint8Array(256 * 40 * s.duration).fill(115) };
    return { s, draft, input };
  }

  it('rejects truncated analysis and stops waiting comparisons when the Assistant closes', async () => {
    const { s, input } = linked();
    const fail = vi.fn(), abort = new AbortController();
    const preview = assistantRecording(s, async () => ({ ...input, bins: input.bins.slice(0, 256) }), abort.signal, fail);
    await expect(preview.music(abort.signal, vi.fn())).rejects.toThrow(/Recording analysis unavailable/);
    expect(fail).toHaveBeenCalledTimes(1);
    expect(preview.sample(s, 0)).toBeUndefined();
    const waiting = assistantRecording(s, async () => input, abort.signal, fail);
    const comparison = waiting.music(new AbortController().signal, vi.fn());
    abort.abort();
    await expect(comparison).rejects.toMatchObject({ name: 'AbortError' });
    expect(waiting.sample(s, 0)).toBeUndefined();
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it.each(['score', 'take', 'start'] as const)('presents the %s motion sample to both GPU walls', mode => {
    const { renderer, gl } = setup();
    const { s, draft, input } = linked();
    const sample = vi.fn(traceSignal(s, input));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    vi.stubGlobal('Worker', class {
      onmessage!: (e: { data: unknown }) => void;
      terminate() {}
      postMessage(request: ScoreRequest | Extract<MotionRequest, { kind: 'start' }>) {
        const time = request.time;
        if ('kind' in request) this.onmessage({ data: { pair: replayMotion(request)(time) } });
        else this.onmessage({ data: { time, before: score.scoreSampler(s)(time, request.audio),
          after: score.scoreSampler(draft)(time, request.audio) } });
      }
    });
    const motion = new FrameMotion(), pause = vi.fn(), paint = vi.fn();
    motion.play({ left: s, draft, source: s, input, sample, renderer, camera: 'front', wall: 'show',
      mode, time: 1, loop: cueLoop(0, s.duration), speed: 1, layout: () => 'pair',
      progress: vi.fn(), pause, paint });
    expect(pause).not.toHaveBeenCalled();
    expect(paint).toHaveBeenCalledTimes(1);
    expect(sample).toHaveBeenCalledTimes(mode === 'score' ? 1 : 0);
    const signal = traceSignal(s, input)(1);
    const bands = [signal.kickOnset, signal.bass, Math.max(signal.mid, signal.treble)];
    expect(gl.wall.mock.calls.map(([f]) => f.stems)).toEqual([bands, bands]);
    motion.dispose();
    renderer.dispose();
  });

  it('keeps linked Assistant, score and player wall samples synchronized on both GPU passes', async () => {
    const { renderer, gl } = setup();
    const { s, draft, input } = linked();
    const at = 6;
    input.bins.fill(230, 256 * 240, 256 * 241);
    const abort = new AbortController(), fail = vi.fn();
    const load = vi.fn(async () => input);
    const assistant = assistantRecording(s, load, abort.signal, fail);
    expect(await assistant.music(abort.signal, vi.fn())).toBe(input);
    expect(load).toHaveBeenCalledTimes(1);
    const retimed = { ...s, duration: s.duration - .0005 };
    expect(rehearsalSignal(s, retimed, retimed, input).audio).toBe('clock');
    const sample = assistant.sample(s, at)!;
    expect(sample).toEqual(traceSignal(s, input)(at));
    expect(sample.active).toBe(true);
    expect(sample.bass).toBeGreaterThan(0);
    expect(assistant.sample(draft, at)).toBe(sample);
    expect(assistant.sample({ ...s, duration: 7 }, at)).toBeUndefined();
    expect(assistant.sample({ ...s, beatSha256: 'a'.repeat(64) }, at)).toBeUndefined();
    expect(fail).not.toHaveBeenCalled();
    const both = (frame?: typeof sample) => {
      const stems = frame ? [frame.kickOnset, frame.bass, Math.max(frame.mid, frame.treble)] : [0, 0, 0];
      expect(gl.wall.mock.calls.map(([f]) => f.stems)).toEqual([stems, stems]);
      gl.wall.mockClear();
    };
    renderer.pair(s, draft, at, 'front', false, sample, 'show', undefined, input.audio);
    both(sample);
    renderer.pair(s, draft, at, 'front', false, sample, 'show', undefined, 'nightfall');
    both();
    const trace = tracePlayer(s, input, 0);
    for (let i = 0; i <= 240; i++) trace.player.tick(i * 25);
    replaySamples(s, draft, [at], { start: 0, music: input }, pair => {
      expect(pair.wallMusic).toEqual(trace.analysis);
      renderer.pair(s, draft, at, 'front', false, EMPTY_AUDIO_ANALYSIS, 'show', pair);
      both(trace.analysis);
    });
    abort.abort();
    expect(assistant.sample(s, at)).toBeUndefined();
    renderer.dispose();
  });
});

describe('isolated rehearsal stills', () => {
  it('sends the exact player frames to the stage and wall, without falling back to independent score seeks', () => {
    const { renderer, gl } = setup();
    const samples = vi.spyOn(score, 'renderScoreSample');
    const left = nightfallRecordingShow('arena'), right = structuredClone(left);
    right.master = .2;
    const request = 31 - 1e-11;
    replaySamples(left, right, [request], { start: 30.95, music: { audio: 'measured', sensitivity: 1 } }, pair => {
      const result = renderer.pair(left, right, request, 'front', true, undefined, 'show', pair);
      expect(samples).not.toHaveBeenCalled();
      expect(result.source).toBe('demo wall');
      expect(gl.wall).toHaveBeenCalledTimes(2);
      expect(gl.draw.mock.calls[0][1]).toBe(pair.before);
      expect(gl.draw.mock.calls[1][1]).toBe(pair.after);
      expect(gl.draw.mock.calls[0][9]).toBe(31000);
      expect(gl.draw.mock.calls[1][9]).toBe(31000);
      expect(() => renderer.pair(left, right, 32, 'front', true, undefined, 'show', pair)).toThrow(/timestamps/);
    });
    renderer.dispose();
  });

  it('shares the camera, exposure reference and sample time, then copies each side before the next draw', () => {
    const { renderer, gl, contexts, webgl, release } = setup();
    const s = createShow('blank');
    s.fixtures = [fixture('moving_head', 'truss')];
    const b = structuredClone(s);
    b.fixtures.push(fixture('moving_head', 'truss', .75, .5, .5, { enabled: false }));
    const { before, after, source } = renderer.pair(s, b, 11.125, 'side', false);
    expect(before).not.toBe(after);
    expect(source).toBe('fixture pixels');
    expect(contexts[0].drawImage.mock.invocationCallOrder[0]).toBeLessThan(gl.draw.mock.invocationCallOrder[1]);
    for (const [index, args] of gl.draw.mock.calls.entries()) {
      expect(args[1].fxTime).toBe(11.125);
      expect(args[3]).toBe(cameraAngles[1]);
      expect(args[4]).toMatchObject({ quality: 'high', exposure: 0 });
      expect(args.slice(5)).toEqual([480, 270, 1, true, 11125, undefined, { fixtures: 1, lamps: 1 }]);
      expect(contexts[index].drawImage).toHaveBeenCalledWith(gl.canvas, 0, 0, 480, 270);
    }
    renderer.render(s, 0, 'audience', false);
    expect(gl.draw.mock.calls[2][3]).toBe(cameraAngles[6]);
    expect(gl.draw.mock.calls[2][9]).toBeGreaterThan(0);
    expect(webgl).toHaveBeenCalledTimes(1);
    renderer.dispose();
    renderer.dispose();
    expect(release).toHaveBeenCalledTimes(1);
    expect(gl.destroy).toHaveBeenCalledTimes(1);
    expect(() => renderer.render(s, 0, 'pixels', false)).toThrow(/disposed/);
  });

  it('requires comparable camera positions and a working WebGL context for stage images', () => {
    const { renderer, gl, webgl } = setup();
    const s = createShow('blank');
    const b = structuredClone(s);
    b.venue.depth++;
    expect(() => renderer.pair(s, b, 0, 'front', true)).toThrow(/venue/);
    expect(() => renderer.render(s, 0, 'rear', true)).toThrow(/Red Rocks/);
    expect(() => renderer.render(s, s.duration, 'front', false)).toThrow(/score/);
    expect(webgl).not.toHaveBeenCalled();
    gl.getError.mockReturnValue(1285);
    expect(() => renderer.render(s, 0, 'front', false)).toThrow(/WebGL/);
    gl.isContextLost.mockReturnValue(true);
    expect(() => renderer.render(s, 0, 'front', false)).toThrow(/context/);
    renderer.dispose();
  });

  it('keeps fixture rows and pitch registered across reorder, removal and resize without a GPU', () => {
    const { renderer, contexts, webgl } = setup(false);
    const s = createShow('blank');
    s.fixtures = [fixture('strip', 'truss', 0, 0, 0, { ledCount: 120 }), fixture('spot', 'rim')];
    const b = structuredClone(s);
    b.fixtures.pop();
    b.fixtures[0].ledCount = 72;
    b.fixtures.unshift(fixture('spot', 'rim'));
    expect(renderer.pair(s, b, 2, 'pixels', false).source).toBe('RGB rows');
    expect(webgl).not.toHaveBeenCalled();
    const [a, c] = contexts.map(ctx => ctx.fillRect.mock.calls);
    expect(a).toHaveLength(122);
    expect(c).toHaveLength(74);
    expect(c.slice(1, 73)).toEqual(a.slice(1, 73));
    expect(c.at(-1)![1]).toBeGreaterThan(a.at(-1)![1]);
    expect(() => renderer.render(s, 2, 'wide', false)).toThrow(/WebGL 2/);
    renderer.dispose();
  });

  it('uses shared measured analysis only on matched recordings and gives explicit audio precedence', () => {
    const { renderer, gl } = setup();
    const samples = vi.spyOn(score, 'renderScoreSample');
    const s = nightfallRecordingShow('arena');
    const t = 30.43939125;
    expect(renderer.pair(s, s, t, 'front', true).source).toBe('demo wall');
    expect(gl.wall.mock.calls[0][5]).toBe(true);
    expect(samples.mock.calls[0][3]).toEqual(recordingAnalysis(t, 1));
    expect(samples.mock.calls[1][3]).toBe(samples.mock.calls[0][3]);
    const b = { ...s, beatSha256: undefined };
    renderer.pair(s, b, t, 'front', true);
    expect(samples.mock.calls[2][3]).toBe(EMPTY_AUDIO_ANALYSIS);
    expect(samples.mock.calls[3][3]).toBe(EMPTY_AUDIO_ANALYSIS);
    const audio = { ...EMPTY_AUDIO_ANALYSIS, bass: .93 };
    renderer.pair(s, s, t, 'pixels', true, audio);
    expect(samples.mock.calls[4][3]).toBe(audio);
    expect(samples.mock.calls[5][3]).toBe(audio);
    renderer.dispose();
  });

  it('keeps Studio cuts on a general color change and reveals explicit pixel edits independently', () => {
    const { renderer, gl } = setup();
    const s = productionNightfall(false, 'redrocks');
    const t = 30.43939125;
    const b = structuredClone(s);
    b.master = .2;
    expect(renderer.pair(s, b, t, 'rear', true).source).toBe('demo wall');
    expect(gl.draw.mock.calls[0][3].house).toMatchObject({ row: 69, seat: 45, standing: true, crowd: 'seated' });
    expect(gl.wall.mock.calls[0][0].rgb).toBeUndefined();
    expect(gl.wall.mock.calls[1][0].rgb).toBeUndefined();
    expect(renderer.pair(s, s, t, 'front', true, undefined, 'patch').source).toBe('matrix program');
    expect(renderer.pair(s, b, t, 'front', true, undefined, 'patch').source).toBe('matrix program');
    expect(gl.wall.mock.calls[2][0].rgb).toBeDefined();
    expect(gl.wall.mock.calls[3][0].rgb).toBeDefined();
    b.cues[cueAt(b.cues, t)].pixels = { ...pixelDefaults };
    expect(renderer.pair(s, b, t, 'front', true).source).toBe('demo + matrix');
    expect(gl.wall.mock.calls[6][0].rgb).toBeUndefined();
    expect(gl.wall.mock.calls[7][0].rgb).toBeDefined();
    renderer.dispose();
    expect(gl.closeWall).toHaveBeenCalledTimes(1);
  });
});
