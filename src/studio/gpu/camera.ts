import type { Venue } from '../model';
import { housePoint, type HouseView } from '../redBowl';

export interface Viewpoint {
  yaw: number;
  elevation: number;
  zoom: number;
  house?: HouseView;
}
// House positions keep the apron in shot and leave room on the near side
// for beams that leave the stage. Audience looks just over the front rows.
export const cameraAngles: (Viewpoint & { name: string })[] = [
  { name: 'Front view', yaw: 0, elevation: 7, zoom: 1 },
  { name: 'Stage left', yaw: -32, elevation: 7, zoom: 1 },
  { name: 'Stage right', yaw: 32, elevation: 7, zoom: 1 },
  { name: 'Balcony', yaw: 0, elevation: 28, zoom: 1 },
  { name: 'House left', yaw: -21, elevation: 5.5, zoom: 0.9 },
  { name: 'House right', yaw: 21, elevation: 5.5, zoom: 0.9 },
  { name: 'Audience', yaw: 0, elevation: 1.5, zoom: 1.06 },
];

type Vec = [number, number, number];

// World axes agree with the fixture patch. +Y is down, +Z points upstage.
// Use a shared projection for selection, rasterization and primary ray generation.
export function cameraFor(v: Venue, pose: Viewpoint, width: number, height: number) {
  const W = v.width, H = v.height, D = v.depth;
  const house = v.backdrop === 'rock' ? pose.house : undefined;
  const bowl = house?.view === 'bowl';
  const place = house && housePoint(house);
  const run = (bowl ? -39 : .42*D) - (place?.z ?? 0);
  const yaw = (pose.yaw * Math.PI) / 180 + (place ? Math.atan2(place.x,run) : 0);
  const pitch = (pose.elevation * Math.PI) / 180 +
    (place ? Math.atan2(place.rise - (bowl ? 12 : .34*H),Math.hypot(place.x,run)) : 0);
  const cx = Math.cos(yaw),
    sx = Math.sin(yaw),
    cy = Math.cos(pitch),
    sy = Math.sin(pitch);
  const right: Vec = [cx, 0, sx],
    down: Vec = [sx * sy, cy, -cx * sy],
    forward: Vec = [-sx * cy, sy, cx * cy];
  const distance = Math.max(W, H, D) * 1.72;
  const eye: Vec = place ? [W*.5+place.x,H-place.rise,place.z] : [
    0.5 * W - distance * forward[0],
    0.54 * H - distance * forward[1],
    0.5 * D - distance * forward[2],
  ];
  // Keep a constant lens when walking the house. Optional framing changes
  // the field of view without moving the spectator or altering parallax.
  let lens = distance * Math.min((width * 0.87) / W, (height * 0.65) / H);
  if (house) {
    lens = bowl ? Math.min(width*.87,height*.93) : Math.min(width*.70,height*1.16);
    if (house.fit && !bowl) {
      const range = Math.hypot(place!.x,run,place!.rise-.34*H);
      lens = range * Math.min(.83*width/W,.64*height/H);
    }
  }
  const focal = lens*pose.zoom;
  const near = house ? .12 : distance * 0.035,
    far = house ? Math.max(310,distance*3.5) : distance * 3.5;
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
  // Intersect a viewport ray with the selected upstage plane. Keep the same
  // lens shift and CSS-pixel coordinates as project(), even on Retina displays.
  function onDepth(px: number, py: number, depth: number) {
    const u = (px - width * 0.5) / focal,
      v = (py - height * 0.484) / focal;
    const axis = (i: number) => forward[i] + u * right[i] + v * down[i];
    const dz = axis(2);
    if (Math.abs(dz) < 1e-7) return;
    const t = (D * depth - eye[2]) / dz;
    if (!Number.isFinite(t) || t < near || t > far) return;
    return { x: (eye[0] + t * axis(0)) / W, y: (eye[1] + t * axis(1)) / H };
  }
  return { vp, eye, right, down, forward, focal, near, far, project, onDepth };
}
export type Camera = ReturnType<typeof cameraFor>;
