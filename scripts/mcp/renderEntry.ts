// Built in memory. Only Studio's seek and drawing modules run in the page.
import { commonRecording, pairedFrame } from '../../src/studio/pairedFrames';
import { RehearsalRenderer, type RehearsalCamera } from '../../src/studio/rehearsalRender';
import { validateShow } from '../../src/studio/model';

type Request = { left: string; right: string; camera: RehearsalCamera; wall: 'show' | 'patch'; times: number[] };
export function render({ left, right, camera, wall, times }: Request) {
  const original = validateShow(JSON.parse(left));
  const draft = right === left ? original : validateShow(JSON.parse(right));
  const width = 640, height = 360;
  const renderer = new RehearsalRenderer(width, height);
  try {
    // Use a lossless, unlabelled image for each half. The model can compare
    // these pixels directly, without seeing editor notes or the desired answer.
    const images: string[] = [];
    const samples = times.map(time => {
      const { before, after, metrics } = pairedFrame(renderer, original, draft, time, camera, undefined, wall);
      for (const image of [before, after]) {
        const png = image.toDataURL('image/png');
        if (!png.startsWith('data:image/png;base64,')) throw Error('The preview image was unavailable.');
        images.push(png.slice(png.indexOf(',') + 1));
      }
      return metrics;
    });
    return { images, data: {
      width, height, camera, samples,
      audio: commonRecording(original, draft) ? 'Nightfall recording analysis at unit sensitivity' : 'Neutral input',
      order: 'Images are paired by sample, left then right for each time.',
      scope: 'Independent score seeks. Screen appearance only. No external media, live inputs, executors, motor history or hardware.',
      units: 'Display sRGB. Luma and coverage in percent. Coverage uses any component ≥46. Bright luma ≥80%. Clipped means any component at 255. Changed means ≥8 difference in any component. Mean absolute RGB uses 0–255. Centers from top left. Colors are main, secondary, highlight.',
    } };
  } finally {
    renderer.dispose();
  }
}
