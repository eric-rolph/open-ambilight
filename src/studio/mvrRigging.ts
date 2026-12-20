import { DOMParser, XMLSerializer, type Element } from '@xmldom/xmldom';
import { activeFrames, sameFrame } from './cadSupports';
import type { Fixture, RigFrame } from './model';
import { children, IDENTITY, lightingRevision, stableUuid, transform } from './mvr';
import { hangManifest, rigRevision, scenicPieceId, type HangDrawing } from './mvrHangs';
import { formatMatrix, localMatrix } from './mvrLocal';
import type { SetPiece } from './scenic';

/** A shared clamp or truss has exactly one parent and pose. Never let the
 * first fixture silently decide for the other members of a split selection. */
export function plotRigging(fixtures: readonly Fixture[], set: readonly SetPiece[], reserved: Set<string>) {
  const owners = new Map<string, string>();
  for (const p of set) {
    if (p.fixtureId === undefined)
      for (const id of p.hung ?? []) owners.set(id, scenicPieceId(p.id));
  }
  const frames = new Map<string, { frame: RigFrame; parent?: string }>();
  const paths = new Map<string, RigFrame[]>();
  for (const f of fixtures) {
    const path = activeFrames(f, owners.get(f.id) ?? null);
    if (!path) continue;
    let parent: string | undefined;
    for (const frame of path) {
      if (frame.kind === 'GroupObject' && reserved.has(frame.uuid))
        throw Error('CAD group ' + frame.name + ' shares a UUID with a plot object.');
      const seen = frames.get(frame.uuid);
      if (seen && (seen.parent !== parent || !sameFrame(seen.frame, frame)))
        throw Error('Conflicting CAD parents or transforms on ' + frame.name +
          '. Review all fixtures sharing this support together.');
      frames.set(frame.uuid, { frame, parent });
      parent = frame.uuid;
    }
    paths.set(stableUuid(f.id).toLowerCase(), path);
  }
  return paths;
}

// Rebuild only verified frames from numeric data in the approved show. The
// input XML here is Studio's freshly generated portable plot, never CAD XML.
export function nestRigging(
  source: string, fixtures: readonly Fixture[], floor: number,
  paths: Map<string, RigFrame[]>, supports: HangDrawing, models: Record<string, Uint8Array>,
) {
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  const root = doc.documentElement!;
  const [lighting, scenery] = children(children(children(root, 'Scene')[0], 'Layers')[0], 'Layer');
  const list = children(lighting, 'ChildList')[0];
  const key = (node: Element) => node.getAttribute('uuid')!.toLowerCase();
  const glbs = new Map(children(children(scenery, 'ChildList')[0], 'SceneObject').map((n) => [key(n), n]));
  const placed = new Map<string, { list: Element; world: number[] }>();
  const flat = { list, world: IDENTITY };
  const nodes = children(list, 'Fixture');
  function place(node: Element, parent: number[], world: number[]) {
    const matrix = children(node, 'Matrix')[0] ?? node.appendChild(doc.createElement('Matrix'));
    matrix.textContent = formatMatrix(localMatrix(parent, world));
    const actual = transform(node, parent);
    if (actual.some((v, i) => Math.abs(v - world[i]) > (i < 9 ? 1e-8 : 1e-6)))
      throw Error('Cannot preserve the pose of ' + node.getAttribute('name') + ' in this CAD frame.');
    return actual;
  }
  const rows: Parameters<typeof lightingRevision>[0] = nodes.map((node, i) => {
    const uuid = key(node);
    const f = fixtures[i];
    const path = paths.get(uuid);
    let world = transform(node, IDENTITY);
    if (path) {
      let parent = flat;
      for (const frame of path) {
        let next = placed.get(frame.uuid);
        if (!next) {
          const group = doc.createElement(frame.kind);
          group.setAttribute('uuid', frame.uuid);
          group.setAttribute('name', frame.name);
          const pose = place(group, parent.world, frame.world);
          if (frame.kind !== 'GroupObject') {
            const piece = glbs.get(frame.uuid)!;
            group.setAttribute('name', piece.getAttribute('name')!);
            const mesh = children(piece, 'Geometries')[0];
            const origin = transform(piece, IDENTITY);
            // Studio bakes mesh orientation into the GLB. Compensate the
            // public support basis and pivot exactly once, on the model.
            if (pose.some((v, j) => v !== origin[j])) place(children(mesh, 'Geometry3D')[0], pose, origin);
            group.appendChild(mesh);
            piece.parentNode!.removeChild(piece);
          }
          const childrenList = doc.createElement('ChildList');
          group.appendChild(childrenList);
          next = { list: childrenList, world: pose };
          if (parent === flat) list.insertBefore(group, node);
          else parent.list.appendChild(group);
          placed.set(frame.uuid, next);
        }
        parent = next;
      }
      world = place(node, parent.world, world);
      parent.list.appendChild(node);
    }
    return [
      uuid, node.getAttribute('name')!, world,
      (f.dmxUniverse - 1) * 512 + f.dmxChannel, children(node, 'GDTFSpec')[0].textContent!,
      children(node, 'GDTFMode')[0].textContent!, f.mvr?.sourceId === f.id ? f.mvr.focusPoint : undefined,
    ];
  });
  const data = children(children(root, 'UserData')[0], 'Data')[0];
  const metadata = JSON.parse(data.textContent!);
  metadata.deliveredPlot = lightingRevision(rows, floor);
  const drawing = { ...supports, scenery: rigRevision(lighting, scenery, models) };
  metadata.hangs = hangManifest(drawing, metadata.deliveredPlot, nodes.map(key));
  data.textContent = JSON.stringify(metadata);
  return new XMLSerializer().serializeToString(doc);
}
