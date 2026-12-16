/** Anonymous music and equipment context for the repeatable local model check. */
import { productionContext } from '../src/studio/cadProduction';
import { productionNightfall } from '../src/studio/nightfallRig';
import { recordingMap } from '../src/studio/nightfallRecording';

console.log(productionContext(productionNightfall(false, 'redrocks'), recordingMap()));
