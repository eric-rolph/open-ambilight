import { XMLSerializer } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { children, IDENTITY, readScene, transform } from './mvr';
import { replaceScene } from './mvrArchive';
import { formatMatrix } from './mvrLocal';
import { exportPortablePlot } from './portablePlot';
import { serializeTourShow } from './tourShow';
import type { Show } from './model';

// Only called with a newly generated example. Retain public UUIDs and GDTFs,
// and make the return pass the same checks as a drawing from another editor.
export function practiceDrawings(show: Show) {
  const original = exportPortablePlot(show.fixtures, show.venue, show.set);
  const scene = readScene(original);
  const data = children(scene, 'UserData')[0];
  if (data) scene.removeChild(data);
  const row = Array.from(scene.getElementsByTagName('Fixture')).filter(
    node => node.getAttribute('name')?.startsWith('Truss 1 '),
  );
  if (row.length !== 24) throw Error('The Nightfall practice rig needs 24 heads on Truss 1.');
  for (const head of row) {
    const xyz = transform(head, IDENTITY);
    xyz[11] -= 3000;
    children(head, 'Matrix')[0].textContent = formatMatrix(xyz);
  }
  const returned = replaceScene(original, strToU8(new XMLSerializer().serializeToString(scene)));
  return { original, returned };
}

export function practiceArchive(show: Show, files: ReturnType<typeof practiceDrawings>) {
  return zipSync({
    'Nightfall.show.json': strToU8(serializeTourShow(show)),
    '01 Original.mvr': files.original,
    '02 Lower 24 heads.mvr': files.returned,
    'Start here.txt': strToU8([
      'Open Ambilight / Nightfall / CAD practice',
      'Synthetic MVR exchange for offline study. No venue measurements or audio are included.',
      'Save your work first. Use a private Studio window with outputs disconnected.',
      'Open Nightfall.show.json from the project menu. Press / and search for CAD revision.',
      'Open 02 Lower 24 heads.mvr. Choose Compare original MVR and select 01 Original.mvr.',
      'Choose Preview in 3D, Cue 7 and Cue start. Enable Demo wall for the practice look.',
      'Inspect mounts. The first row moved down 3000 mm while the truss stayed in place.',
      'Use Split view, trace DMX channels and save a pair. Cancel to leave the example unchanged.',
    ].join('\r\n')),
  }, { level: 3 });
}
