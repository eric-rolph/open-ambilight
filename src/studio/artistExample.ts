import { readArtist } from './artistBook';
import example from './nightfallOrchid.json';

// Four synthetic examples for rehearsal, separate from the operator's library.
export const artistExample = { name: 'Nightfall Orchid (example)', samples: readArtist(example).samples };
