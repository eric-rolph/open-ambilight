import {
  prepareProduction,
  productionContext,
  virtualReplacements,
  type ProductionReview,
} from './cadProduction';
import type { Passage } from './sectionScore';
import { adaptedReplacements, rehearsalIds, spareIds, type CadAdaptation } from './cadAdapt';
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
  adaptations?: Map<string, CadAdaptation>;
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
      const design = virtualReplacements(
        active,
        adaptedReplacements(show, choices, data.adaptations),
        rehearsalIds(choices, data.adaptations),
        spareIds(data.adaptations),
      );
      host.postMessage({ context: productionContext(design, music) });
    } else
      host.postMessage({
        review: prepareProduction(show, choices, style, music, active, data.sections, data.adaptations),
      });
  } catch (error) {
    host.postMessage({
      error: error instanceof Error ? error.message : 'Could not prepare the proposed revision.',
    });
  }
};
