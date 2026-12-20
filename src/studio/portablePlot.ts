import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportMvr, lightingLayerId, stableUuid } from './mvr';
import { scenicPieceId, sceneryLayerId, hangDrawing } from './mvrHangs';
import { patchProfile, xml } from './patchProfile';
import { buildPatch, type PatchRow } from './patch';
import type { Fixture, Venue } from './model';
import { origin, triangles, validateSet, type SetPiece } from './scenic';
import { writeGLB } from './scenicGltf';
import { nestRigging, plotRigging } from './mvrRigging';

const scene = 'GeneralSceneDescription.xml';
export { sceneryLayerId, scenicPieceId };
export function checkPlotIds(fixtures: readonly Fixture[], set: readonly SetPiece[]) {
  const reserved = new Set([lightingLayerId]);
  if (set.length) {
    reserved.add(sceneryLayerId);
    for (const piece of set) {
      const key = scenicPieceId(piece.id);
      if (reserved.has(key))
        throw Error(
          piece.name + ' shares a UUID with a layer or set piece. Assign a unique ID before exporting.',
        );
      reserved.add(key);
    }
  }
  for (const f of fixtures) {
    if (reserved.has(stableUuid(f.id).toLowerCase()))
      throw Error(
        f.name + ' shares a UUID with a layer or set piece. Assign a unique fixture ID in the drawing.',
      );
    const target = f.mvr?.sourceId === f.id && f.mvr.focusPoint;
    if (target && reserved.has(target.uuid.toLowerCase()))
      throw Error('Plot target on ' + f.name + ' shares a UUID with a layer or set piece.');
  }
  if (!fixtures.some((f) => f.mvr?.rigging)) return;
  for (const f of fixtures) {
    reserved.add(stableUuid(f.id).toLowerCase());
    if (f.mvr?.sourceId === f.id && f.mvr.focusPoint) reserved.add(f.mvr.focusPoint.uuid.toLowerCase());
  }
  return plotRigging(fixtures, set, reserved);
}
const MiB = 1024 * 1024;
type Profile = ReturnType<typeof patchProfile>;
export function fitsPlotAddress({ fixture, spans }: PatchRow) {
  return (
    spans.length === 1 && spans[0].universe === fixture.dmxUniverse && spans[0].channel === fixture.dmxChannel
  );
}
export function plotProfiles(fixtures: readonly Fixture[]) {
  if (!fixtures.length) throw Error('Add fixtures before exporting a lighting plot.');
  const patch = buildPatch(fixtures);
  if (!patch.valid) throw Error(patch.errors[0] || 'Check the patch before exporting.');
  const profiles = new Map<string, Profile>();
  const names = new Map<string, Profile & { count: number }>();
  let budget = 32 * MiB;
  const links = patch.rows.map((row) => {
    const { fixture: f, channels } = row;
    if (!fitsPlotAddress(row))
      throw Error(
        f.name +
          ' spans universes. Split the fixture into single-universe segments or use a native production ZIP.',
      );
    const signature = JSON.stringify([f.profile, f.personality, f.ledCount]);
    let p = profiles.get(signature);
    if (!p) {
      if (profiles.size >= 256) throw Error('Export at most 256 different patch profiles.');
      p = patchProfile(f);
      if (p.slots !== channels) throw Error('Unexpected footprint on ' + f.name + '.');
      profiles.set(signature, p);
      if (!names.has(p.file)) {
        if ((budget -= p.expanded) < 0)
          throw Error('Reduce the number of profiles. Descriptions exceed 32 MiB.');
        names.set(p.file, { ...p, count: 0 });
      }
    }
    names.get(p.file)!.count++;
    return p;
  });
  return { links, profiles: [...names.values()], universes: patch.universes.length, slots: patch.channels };
}

export function pieceModel(p: SetPiece) {
  const verts: number[] = [];
  triangles(p, [0, 0, 0], (a, b, c) => {
    for (const [u, v, w] of [a, c, b]) verts.push(u, v, -w);
  });
  return new Uint8Array(writeGLB(new Float32Array(verts), p.mesh?.doubleSided));
}

// Geometry is in metres, Y up, Z downstage in GLB. The MVR matrix
// places the local origin in millimetres about the centre of the deck.
function scenicLayer(
  set: SetPiece[],
  venue: Venue,
  fixtures: readonly Fixture[],
  files: Record<string, Uint8Array>,
) {
  validateSet(set, venue);
  const mounts = new Map(fixtures.map((f) => [f.id, f]));
  const nodes = set.map((p) => {
    const xyz = origin(p, venue, mounts);
    if (!xyz) throw Error('Relink ' + p.name + ' before exporting.');
    const [x, y, z] = xyz;
    const id = scenicPieceId(p.id);
    const file = 'set-' + id + '.glb';
    files[file] = pieceModel(p);
    const pos = [
      (x - venue.width / 2) * 1000,
      (z - venue.depth / 2) * 1000,
      y * 1000 + (venue.mvrFloorMm ?? 0),
    ];
    return `<SceneObject uuid="${id}" name="${xml(p.name)}"><Matrix>{1,0,0}{0,1,0}{0,0,1}{${pos.join(',')}}</Matrix><Geometries><Geometry3D fileName="${file}"/></Geometries></SceneObject>`;
  });
  return `<Layer uuid="${sceneryLayerId}" name="Scenery"><ChildList>${nodes.join('')}</ChildList></Layer>`;
}
export function exportPortablePlot(
  fixtures: readonly Fixture[],
  venue: Venue,
  set: SetPiece[] = [],
): Uint8Array<ArrayBuffer> {
  const paths = checkPlotIds(fixtures, set);
  const { links, profiles } = plotProfiles(fixtures);
  const models: Record<string, Uint8Array> = {};
  const layer = set.length ? scenicLayer(set, venue, fixtures, models) : '';
  const supports = layer ? hangDrawing(set, fixtures, stableUuid, layer, models) : undefined;
  const files = unzipSync(exportMvr(fixtures, venue, links, supports));
  for (const p of profiles) files[p.file] = p.bytes;
  if (set.length) {
    Object.assign(files, models);
    // Only the XML we just built is modified. Imported XML uses reviseMvr.
    const source = strFromU8(files[scene]);
    if (!source.includes('</Layers>')) throw Error('No layer list in the exported plot.');
    const xml = source.replace('</Layers>', () => layer + '</Layers>');
    files[scene] = strToU8(paths?.size
      ? nestRigging(xml, fixtures, venue.mvrFloorMm ?? 0, paths, supports!, models) : xml);
    if (files[scene].length > 32 * MiB) throw Error('The MVR scene exceeds 32 MiB.');
  }
  return zipSync(files, { level: 3, mtime: new Date(2020, 0, 1) });
}
