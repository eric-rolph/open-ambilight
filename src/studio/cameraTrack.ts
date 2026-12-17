import { seatValid } from './redBowl';
import { cameraAngles, type Viewpoint } from './gpu/camera';

export type Shot = Viewpoint & { time: number; endYaw?: number; endElevation?: number; endZoom?: number };

export function cameraTrack(duration: number, shots: Shot[] = [{ time: 0, ...cameraAngles[0] }]) {
  if (!Array.isArray(shots) || shots[0]?.time !== 0) throw Error('Start the camera list at zero.');
  for (const [i, shot] of shots.entries()) {
    const { time, yaw, elevation, zoom, endZoom = zoom, endYaw = yaw, endElevation = elevation } = shot;
    const h = shot.house;
    if (h !== undefined && (!h || !['seat', 'mix', 'bowl'].includes(h.view)
      || typeof h.standing !== 'boolean' || typeof h.fit !== 'boolean'
      || (h.crowd !== undefined && !['standing', 'seated', 'empty'].includes(h.crowd))
      || !seatValid(h.row, h.seat)))
      throw Error('Invalid house position for camera ' + (i + 1));
    if (![time, yaw, elevation, zoom, endYaw, endElevation, endZoom].every(Number.isFinite)
      || time >= duration || (i && time <= shots[i - 1].time) || Math.min(zoom, endZoom) <= 0)
      throw Error('Invalid camera ' + (i + 1));
  }
  return (seconds: number): Viewpoint => {
    // A seek or a loop can go backwards. Never rely on previous frames.
    const t = Math.max(0, Math.min(duration, seconds));
    const i = shots.findLastIndex(shot => shot.time <= t);
    const { time, yaw, elevation, zoom, endYaw = yaw, endElevation = elevation, endZoom = zoom } = shots[i];
    const x = (t - time) / ((shots[i + 1]?.time ?? duration) - time);
    const m = x * x * (3 - 2 * x);
    return {
      ...(shots[i].house ? { house: shots[i].house } : {}),
      yaw: yaw + (endYaw - yaw) * m,
      elevation: elevation + (endElevation - elevation) * m,
      zoom: zoom + (endZoom - zoom) * m,
    };
  };
}
