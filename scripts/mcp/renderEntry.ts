// Built in memory. Only Studio's offline rehearsal modules run in the page.
import { SYNTH_STUDY } from '../../src/studio/nightfall';
import { compareLooks } from '../../src/studio/compareLooks';
import { auditionColor, type ColorGoal } from '../../src/studio/colorAudition';
import { alterArc } from '../../src/studio/arcPlan';
import { solveLook, type LookGoal, type LookSolution } from '../../src/studio/lookSolver';
import { commonRecording, pairedFrame } from '../../src/studio/pairedFrames';
import { RehearsalRenderer, type RehearsalCamera } from '../../src/studio/rehearsalRender';
import { replaySamples, type PlaybackPair, type Replay } from '../../src/studio/replayFrames';
import { EvidenceError } from '../../src/studio/replayInput';
import { validateShow, type Show } from '../../src/studio/model';

type Request = {
  left: string; right: string; camera: RehearsalCamera; wall: 'show' | 'patch'; times: number[];
  replay?: Replay;
};
type LookRequest = Pick<LookGoal, 'wall' | 'cameras'> & {
  show: string; goals: Pick<LookGoal, 'cue' | 'delta' | 'palette'>[];
};
const audioFor = (a: Show, b: Show) =>
  commonRecording(a, b) ? 'Nightfall recording analysis at unit sensitivity' : 'Neutral input';
const scope = 'Independent score seeks. Screen appearance only. No external media, live inputs, executors, motor history or hardware.';
const sources = { measured: 'Nightfall recording analysis', nightfall: SYNTH_STUDY,
  recording: 'Recording spectrum', clock: 'Show clock' };
const width = 640, height = 360;

async function rehearsal({ show, goals, cameras, wall }: LookRequest) {
  const baseline = validateShow(JSON.parse(show));
  let staged = baseline;
  const renderer = new RehearsalRenderer(width, height);
  const solutions: LookSolution[] = [];
  try {
    for (const goal of goals) {
      // Earlier changes can affect the outgoing look in the next fade.
      // Keep the requested reference fixed as the new timeline evolves.
      const result = await solveLook(renderer, staged, { ...goal, cameras, wall }, { baseline });
      solutions.push(result);
      if (result.line) staged = alterArc(staged, [goal.cue - 1], { level: result.level, palette: result.palette });
    }
    return { images: [], data: { audio: audioFor(baseline, staged), solutions, scope } };
  } finally {
    renderer.dispose();
  }
}

type ColorRequest = { show: string; audition: ColorGoal; music: Replay['music'] };

async function paletteReview(request: ColorRequest) {
  const renderer = new RehearsalRenderer(width, height);
  try {
    const show = validateShow(JSON.parse(request.show));
    const data = await auditionColor(renderer, show, request.audition, request.music);
    return { images: [], data };
  } catch (error) {
    if (error instanceof EvidenceError) throw error;
    throw Error('Could not measure this cue. Check the patch, recording and camera, or choose pixels.');
  } finally {
    renderer.dispose();
  }
}

export function render(request: Request | LookRequest | ColorRequest) {
  if ('audition' in request) return paletteReview(request);
  if ('goals' in request) return rehearsal(request);
  // Invalid private patches and parser diagnostics may contain show text.
  try {
    return comparison(request);
  } catch (e) {
    if (!request.replay || e instanceof EvidenceError) throw e;
    throw Error('Could not render the playback. Check the patch and camera, or try the pixels view.');
  }
}

function comparison(request: Request) {
  const { left, right, camera, wall, times, replay } = request;
  const original = validateShow(JSON.parse(left));
  const draft = right === left ? original : validateShow(JSON.parse(right));
  const renderer = new RehearsalRenderer(width, height);
  try {
    // Use a lossless, unlabelled image for each half. The model can compare
    // these pixels directly, without seeing editor notes or the desired answer.
    const cache = new Map<number, { images: string[]; metrics: ReturnType<typeof pairedFrame>['metrics'] }>();
    function capture(time: number, pair?: PlaybackPair) {
      const { before, after, metrics } = pairedFrame(renderer, original, draft, time, camera, undefined, wall, pair);
      const images = [before, after].map(image => {
        const png = image.toDataURL('image/png');
        if (!png.startsWith('data:image/png;base64,')) throw Error('The preview image was unavailable.');
        return png.slice(png.indexOf(',') + 1);
      });
      cache.set(time, { images, metrics });
    }
    if (replay) replaySamples(original, draft, times, replay, pair => capture(pair.time, pair));
    else for (const time of new Set(times)) capture(time);
    const images = times.flatMap(time => cache.get(time)!.images);
    const samples = times.map(time => cache.get(time)!.metrics);
    // Number the actual image blocks so a small model need not map A/B or
    // before/after onto the picture order, particularly for repeated samples.
    const pictureGuide = samples.map(({delta:{color}}, i) => {
      const first = 2*i+1, second = first+1;
      const change = (n: number, warm: boolean) => 'Picture '+n+' has '+(warm?'warmer':'cooler')+' lighting.';
      const rich = (n: number, more: boolean) => 'Picture '+n+' has '+(more?'richer':'softer')+' color.';
      const warmth = color.direction, chroma = color.colorfulnessDirection;
      return {
        left: first, right: second,
        warmth: warmth==='warmer' || warmth==='cooler'
          ? change(first,warmth==='cooler')+' '+change(second,warmth==='warmer') : warmth,
        colorfulness: chroma==='richer' || chroma==='softer'
          ? rich(first,chroma==='softer')+' '+rich(second,chroma==='richer') : chroma,
      };
    });
    return { images, data: {
      width, height, camera, samples, pictureGuide, choiceGuide: compareLooks(samples),
      audio: replay ? `${sources[replay.music.audio]} at sensitivity ${replay.music.sensitivity}` : audioFor(original, draft),
      order: 'Images are paired by sample, left then right for each time.',
      scope: !replay ? scope : (replay.start === undefined
        ? 'Independent timeline seeks with recorded takes, no prior motor travel.'
        : 'Continuous 40 Hz timeline with recorded takes and motor travel from the playback start.')
        + ' Simulated stage and wall only. No external media, live inputs or hardware.',
      units: 'Display sRGB. Luma and coverage in percent. Coverage uses any component ≥46. Bright luma ≥80%. Clipped means any component at 255. Changed means ≥8 difference in any component. Mean absolute RGB uses 0–255. Centers from top left. Colors are main, secondary, highlight. delta.color compares the right image to the left. Use its direction and colorfulnessDirection. Uncertain means insufficient evidence. Warmth from -100 (cool) to 100 (warm), colorfulness from 0 to 100.',
    } };
  } finally {
    renderer.dispose();
  }
}
