import { touringModes } from './touring';
import { applyPersonality } from './personalities';
import { type Show, validateShow } from './model';
import { autoPatch, buildPatch } from './patch';
import type { Study } from './rockPlots';

export const studyModes = {
  waves: {
    'x4-bar-20-88+jdc1-easy-11': 'GLP X4 Bar 20 · SPix + JDC1 · Easy 11',
    'x4-bar-20-89+jdc1-easy-11': 'GLP X4 Bar 20 · SPixH + JDC1 · Easy 11',
    'x4-bar-20-88': 'GLP X4 Bar 20 · SPix + STRIKE Array 4 · 4ch',
    'x4-bar-20-89': 'GLP X4 Bar 20 · SPixH + STRIKE Array 4 · 4ch',
  },
  sandstone: {
    'rivale-42': 'Ayrton Rivale Profile · Standard 42',
    'rivale-65': 'Ayrton Rivale Profile · Extended 65',
  },
  breakup: {
    'vl3600-49': 'Vari-Lite VL3600 Profile IP · 49 ch',
    'vl3600-54': 'Vari-Lite VL3600 Profile IP · 54 ch',
    'lucius-43': 'Substitute · Proteus Lucius · Standard 43',
    'lucius-68': 'Substitute · Proteus Lucius · Extended 68',
  },
} as const;
export function configureStudy(show: Show, study: Study, id: string): Show {
  if (!Object.hasOwn(studyModes[study], id)) throw Error('Choose an available mode for this study.');
  const modes = touringModes();
  const [main, accent = 'strike-array-4-4'] = id.split('+');
  const devices = show.fixtures.map((f) => {
    const key = study === 'waves' && f.optic === 'hybrid' ? accent : main;
    const mode = modes.find((p) => p.catalog === key);
    if (!mode) throw Error('Missing fixture chart for ' + key);
    // New Show runs with the bridge disconnected. The enabled visualizer
    // uses this chart's cells. Local output requires a separate mode review.
    return applyPersonality(f, mode, true);
  });
  const fixtures = autoPatch(devices);
  const patch = buildPatch(fixtures);
  if (!patch.valid) throw Error(patch.errors[0]);
  return validateShow({ ...show, fixtures });
}
