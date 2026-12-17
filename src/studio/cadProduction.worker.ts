import {
  prepareProduction,
  productionContext,
  virtualReplacements,
  type ProductionReview,
} from './cadProduction';
import type { Passage } from './sectionScore';
import { cadReplacements } from './cadReplacements';
import type { Show } from './model';
import type { SongMap } from './songScan';

export type Request = {
  show: Show;
  active: Set<string>;
  choices: Map<string, string>;
  style: string;
  music?: SongMap;
  suggest: boolean;
  sections?: Passage[];
};
export type Response = { error: string } | { review: ProductionReview } | { context: string };
const host = self as unknown as {
  onmessage: (e: MessageEvent<Request>) => void;
  postMessage: (result: Response) => void;
};
host.onmessage = ({ data }) => {
  try {
    const { show, choices, style, music, suggest, active } = data;
    if (suggest) {
      const design = virtualReplacements(active, cadReplacements(show, choices), new Set(choices.keys()));
      host.postMessage({ context: productionContext(design, music) });
    } else host.postMessage({ review: prepareProduction(show, choices, style, music, active, data.sections) });
  } catch (error) {
    host.postMessage({
      error: error instanceof Error ? error.message : 'Could not prepare the proposed revision.',
    });
  }
};
