import { equipmentMesh } from './equipmentMesh';
import { glbMesh, type MvrMesh } from './mvrMesh';

// Both the import preview and the return verifier use this coordinate convention.
// Legacy 3DS uses right-handed XYZ millimetres. The editor mesh reader
// supplies metres. Match the GLB reader's Y-up convention before placement.
export function modelMesh(file: string, bytes: Uint8Array): MvrMesh {
  if (/\.glb$/i.test(file)) return glbMesh(bytes);
  const mesh = equipmentMesh(bytes, '3ds');
  for (const data of [mesh.vertices, mesh.indices]) {
    for (let i = 0; i < data.length; i += 3) {
      const y = data[i + 1];
      data[i + 1] = data[i + 2];
      data[i + 2] = y;
    }
  }
  return mesh;
}
