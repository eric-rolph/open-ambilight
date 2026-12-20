/** Synthetic, offline exchange for the 400-fixture Red Rocks Nightfall study.
 * The public MVR tree and linked GDTFs must carry the revision without any
 * Studio metadata. No native CAD application or site survey is implied. */
import { XMLSerializer } from '@xmldom/xmldom';
import { strToU8 } from 'fflate';
import { fixtureImpacts } from '../src/studio/cadFixtureImpact';
import type { Show } from '../src/studio/model';
import { children, IDENTITY, readScene, stableUuid, transform } from '../src/studio/mvr';
import { replaceScene } from '../src/studio/mvrArchive';
import { formatMatrix, localMatrix } from '../src/studio/mvrLocal';
import { factory } from '../src/studio/patchCommands';
import { applyPersonality } from '../src/studio/personalities';
import { exportPortablePlot, scenicPieceId } from '../src/studio/portablePlot';

export function archive(show: Show) {
  return exportPortablePlot(show.fixtures, show.venue, show.set);
}

const focus = stableUuid('Nightfall solo mark');
const house = 'venue-redrocks-piece-1';
const tour = 'venue-redrocks-piece-9';

/** Export this version first. In the separate Studio copy move the plot mark
 * to X = 150 mm. The returned drawing proposes X = 450 mm for the same UUID. */
export function drawingBase(show: Show): Show {
  const base = structuredClone(show);
  const head = base.fixtures[0];
  if (base.fixtures.length !== 400 || head.personality?.catalog !== 'rivale-65' ||
      !base.cues[0].tracking?.[head.id]?.fixedGobo ||
      !base.set?.some(p => p.id === house && p.hung?.includes(head.id)) ||
      !base.set.some(p => p.id === tour && p.kind === 'truss'))
    throw Error('Use the extended Nightfall Red Rocks rig with its original trusses and wheel programming.');
  head.mvr = { ...head.mvr, sourceId: head.id, focusPoint: {
    uuid: focus, name: 'Solo mark', world: [...IDENTITY],
  } };
  return base;
}

export function drawing(show: Show, incompatible = false): Uint8Array<ArrayBuffer> {
  const head = show.fixtures[0], apron = show.fixtures[399];
  if (head.mvr?.focusPoint?.uuid !== focus || apron?.id !== 'night-amphitheatre-400')
    throw Error('Generate the shared Nightfall drawing before synthesizing the return.');
  const refs = fixtureImpacts(show, new Set([apron.id])).get(apron.id)!;
  if (refs.some(r => r.release !== 'hung'))
    throw Error('The retirement case requires an apron fixture without stored references.');

  // Generate a complete profile, including the referenced geometry, rather
  // than changing only the channel count or the text of the mode label.
  const key = incompatible ? 'rogue-r2x-wash-15' : 'rivale-42';
  const fixtures = show.fixtures.slice();
  fixtures[0] = applyPersonality(head, factory.find(p => p.catalog === key)!, false);
  const bytes = archive({ ...show, fixtures });
  const scene = readScene(bytes);
  const doc = scene.ownerDocument!;
  scene.removeChild(children(scene, 'UserData')[0]);
  const find = (kind: string, id: string) => {
    const node = Array.from(scene.getElementsByTagName(kind)).find(n => n.getAttribute('uuid') === id);
    if (!node) throw Error('Missing ' + kind + ' ' + id + ' in Nightfall export.');
    return node;
  };

  const mark = find('FocusPoint', focus);
  const position = transform(mark, IDENTITY);
  position[9] = 450;
  children(mark, 'Matrix')[0].textContent = formatMatrix(position);
  const removed = find('Fixture', stableUuid(apron.id));
  removed.parentNode!.removeChild(removed);

  // Move the actual touring truss node, preserving its mesh, transform and
  // public UUID. Keep the head first in drawing order for manual pairing.
  const original = find('SceneObject', scenicPieceId(house));
  const target = find('SceneObject', scenicPieceId(tour));
  const unit = find('Fixture', stableUuid(head.id));
  const relative = localMatrix(transform(original, IDENTITY), transform(unit, IDENTITY));
  children(unit, 'Matrix')[0].textContent = formatMatrix(relative);
  const truss = doc.createElement('Truss');
  truss.setAttribute('uuid', scenicPieceId(tour));
  truss.setAttribute('name', target.getAttribute('name')!);
  for (const node of children(target)) truss.appendChild(node);
  target.parentNode!.removeChild(target);
  unit.parentNode!.insertBefore(truss, unit);
  const clamp = doc.createElement('GroupObject');
  clamp.setAttribute('uuid', stableUuid('Nightfall touring clamp'));
  clamp.setAttribute('name', 'Touring clamp');
  truss.appendChild(doc.createElement('ChildList')).appendChild(clamp);
  clamp.appendChild(doc.createElement('Matrix')).textContent = '{1,0,0}{0,1,0}{0,0,1}{250,0,0}';
  clamp.appendChild(doc.createElement('ChildList')).appendChild(unit);
  return replaceScene(bytes, strToU8(new XMLSerializer().serializeToString(scene)));
}
