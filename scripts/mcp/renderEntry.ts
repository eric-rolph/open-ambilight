// Built in memory. Only Studio's offline rehearsal modules run in the page.
import { alterArc } from '../../src/studio/arcPlan';
import { solveLook, type LookGoal, type LookSolution } from '../../src/studio/lookSolver';
import { commonRecording, pairedFrame } from '../../src/studio/pairedFrames';
import { RehearsalRenderer, type RehearsalCamera } from '../../src/studio/rehearsalRender';
import { validateShow, type Show } from '../../src/studio/model';

type Request = { left: string; right: string; camera: RehearsalCamera; wall: 'show' | 'patch'; times: number[] };
type LookRequest = Pick<LookGoal, 'wall' | 'cameras'> & {
  show: string; goals: Pick<LookGoal, 'cue' | 'delta' | 'palette'>[];
};
const audioFor = (a: Show, b: Show) =>
  commonRecording(a, b) ? 'Nightfall recording analysis at unit sensitivity' : 'Neutral input';
const scope = 'Independent score seeks. Screen appearance only. No external media, live inputs, executors, motor history or hardware.';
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

export function render(request: Request | LookRequest) {
  if ('goals' in request) return rehearsal(request);
  const { left, right, camera, wall, times } = request;
  const original = validateShow(JSON.parse(left));
  const draft = right === left ? original : validateShow(JSON.parse(right));
  const renderer = new RehearsalRenderer(width, height);
  try {
    // Use a lossless, unlabelled image for each half. The model can compare
    // these pixels directly, without seeing editor notes or the desired answer.
    const images: string[] = [];
    const cache = new Map<number, { at: number; metrics: ReturnType<typeof pairedFrame>['metrics'] }>();
    const samples = times.map(time => {
      const prior = cache.get(time);
      if (prior) {
        images.push(images[prior.at], images[prior.at + 1]);
        return prior.metrics;
      }
      const { before, after, metrics } = pairedFrame(renderer, original, draft, time, camera, undefined, wall);
      for (const image of [before, after]) {
        const png = image.toDataURL('image/png');
        if (!png.startsWith('data:image/png;base64,')) throw Error('The preview image was unavailable.');
        images.push(png.slice(png.indexOf(',') + 1));
      }
      cache.set(time, { at: images.length - 2, metrics });
      return metrics;
    });
    return { images, data: {
      width, height, camera, samples,
      audio: audioFor(original, draft),
      order: 'Images are paired by sample, left then right for each time.',
      scope,
      units: 'Display sRGB. Luma and coverage in percent. Coverage uses any component ≥46. Bright luma ≥80%. Clipped means any component at 255. Changed means ≥8 difference in any component. Mean absolute RGB uses 0–255. Centers from top left. Colors are main, secondary, highlight.',
    } };
  } finally {
    renderer.dispose();
  }
}
