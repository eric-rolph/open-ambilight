import type { EquipmentBody, Vector3 } from './equipment';
import { articulate, extents, place } from './equipmentPose';
import { writeGLB } from './scenicGltf';

export function posedBody(body: EquipmentBody, pan: number, tilt: number) {
  const pose = articulate(body, pan, -tilt);
  const vertices: number[] = [];
  for (const part of body.parts) {
    const m = pose[part.joint];
    for (const index of part.indices) {
      const [x, y, z] = place(m, part.vertices.slice(index * 3, index * 3 + 3) as Vector3);
      vertices.push(x, z, -y);
    }
  }
  if (!vertices.length) throw Error('This mode has no housing to export.');
  return writeGLB(
    new Float32Array(vertices),
    body.parts.some((p) => p.doubleSided),
  );
}

export function poseReport(body: EquipmentBody, pan: number, tilt: number) {
  const pose = articulate(body, pan, -tilt);
  const { min, max, size } = extents(body, pose);
  return {
    format: 'open-ambilight/fixture-study/1',
    name: body.name,
    mode: body.mode,
    coordinates:
      'GDTF root, X right, Y upstage, Z up, metres. Visual angle in degrees. Positive tilt rotates around the negative tilt axis.',
    pan,
    tilt,
    pose,
    bounds: { min, max, size },
    parts: body.parts.map(({ name, source, joint, indices }) => ({
      name,
      source,
      joint,
      triangles: indices.length / 3,
    })),
    beams: body.beams.map((b) => ({
      ...b,
      origin: place(pose[b.joint], b.origin),
      direction: place(pose[b.joint], b.direction, 0),
    })),
    warnings: body.warnings,
  };
}
