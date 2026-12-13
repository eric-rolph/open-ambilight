import type { Venue } from '../model';

export interface Viewpoint {
  yaw: number;
  elevation: number;
  zoom: number;
}
type Vec = [number, number, number];

// World axes agree with the fixture patch. +Y is down, +Z points upstage.
// Use a shared projection for selection, rasterization and primary ray generation.
export function cameraFor(v: Venue, pose: Viewpoint, width: number, height: number) {
  const yaw = (pose.yaw * Math.PI) / 180,
    pitch = (pose.elevation * Math.PI) / 180;
  const cx = Math.cos(yaw),
    sx = Math.sin(yaw),
    cy = Math.cos(pitch),
    sy = Math.sin(pitch);
  const right: Vec = [cx, 0, sx],
    down: Vec = [sx * sy, cy, -cx * sy],
    forward: Vec = [-sx * cy, sy, cx * cy];
  const W = v.width,
    H = v.height,
    D = v.depth;
  const distance = Math.max(W, H, D) * 1.72;
  const focal = distance * Math.min((width * 0.87) / W, (height * 0.65) / H) * pose.zoom;
  const eye: Vec = [
    0.5 * W - distance * forward[0],
    0.54 * H - distance * forward[1],
    0.5 * D - distance * forward[2],
  ];
  const near = distance * 0.035,
    far = distance * 3.5;
  const a = (far + near) / (far - near),
    b = (-2 * far * near) / (far - near);
  const dot = (q: Vec) => eye[0] * q[0] + eye[1] * q[1] + eye[2] * q[2];
  const vp = new Float32Array(16);
  for (let i = 0; i < 4; i++) {
    const x = i === 3 ? -dot(right) : right[i],
      y = i === 3 ? -dot(down) : down[i],
      z = i === 3 ? -dot(forward) : forward[i];
    vp[4 * i] = (x * 2 * focal) / width;
    vp[4 * i + 1] = (-y * 2 * focal) / height + 0.032 * z;
    vp[4 * i + 2] = a * z + (i === 3 ? b : 0);
    vp[4 * i + 3] = z;
  }
  function project(x: number, y: number, z: number) {
    x = x * W - eye[0];
    y = y * H - eye[1];
    z = z * D - eye[2];
    const f = focal / Math.max(near, x * forward[0] + y * forward[1] + z * forward[2]);
    return {
      x: width * 0.5 + f * (x * right[0] + z * right[2]),
      y: height * 0.484 + f * (x * down[0] + y * down[1] + z * down[2]),
    };
  }
  return { vp, eye, right, down, forward, focal, near, far, project };
}
export type Camera = ReturnType<typeof cameraFor>;
