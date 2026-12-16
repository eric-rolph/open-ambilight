import {
  prepareProduction,
  productionContext,
  virtualReplacements,
  type ProductionReview,
} from './cadProduction';
import { cadReplacements } from './cadReplacements';
import type { Show } from './model';
import type { SongMap } from './songScan';

export type Request = {
  show: Show;
  choices: Map<string, string>;
  style: string;
  music?: SongMap;
  suggest: boolean;
};
export type Response = { error: string } | { review: ProductionReview } | { context: string };
const host = self as unknown as {
  onmessage: (e: MessageEvent<Request>) => void;
  postMessage: (result: Response) => void;
};
host.onmessage = ({ data }) => {
  try {
    const { show, choices, style, music, suggest } = data;
    if (suggest) {
      const design = virtualReplacements(show, cadReplacements(show, choices), new Set(choices.keys()));
      host.postMessage({ context: productionContext(design, music) });
    } else host.postMessage({ review: prepareProduction(show, choices, style, music) });
  } catch (error) {
    host.postMessage({
      error: error instanceof Error ? error.message : 'Could not prepare the proposed revision.',
    });
  }
};
