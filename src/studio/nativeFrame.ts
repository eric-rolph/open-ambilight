import type { Channel, Personality } from './personalities';

// Native motor order, independent of the geometric GDTF cut/angle model.
// Rivale V117 p.2, Proteus Lucius p.7 and VL3600 Profile IP p.5.
export const nativeLanes = [
  'blade1a','blade1b','blade2a','blade2b','blade3a','blade3b','blade4a','blade4b','moduleturn',
] as const;
export type NativeLane = typeof nativeLanes[number];
export type NativeFrame = Partial<Record<NativeLane,number>>;
export const isNative = (key: string): key is NativeLane => nativeLanes.some(k => k === key);
export function nativeLabel(key: NativeLane) {
  return key === 'moduleturn' ? 'Module turn' : 'Blade ' + key.slice(-2).toUpperCase();
}
export function nativeSlots(fine: boolean): Channel[] {
  return nativeLanes.flatMap((key): Channel[] => {
    const name = nativeLabel(key);
    const coarse: Channel = { name, role: 'nativeMotor' };
    return fine ? [coarse, { name: name + ' fine', role: 'nativeTrim' }] : [coarse];
  });
}
export interface NativeMap {
  offset: number;
  stride: number;
  center: number;
  maximum: number;
  arc: number;
}
export function nativeMap(p?: Personality): NativeMap | undefined {
  if (!p?.catalog) return;
  const offset = p.channels.findIndex(c => c.role === 'nativeMotor');
  if (offset < 0) return;
  const fine = p.channels[offset+1]?.role === 'nativeTrim';
  const lucius = p.catalog.startsWith('lucius-');
  return {
    offset, stride: fine ? 2 : 1,
    center: (lucius ? 127 : 128) * (fine ? 256 : 1),
    maximum: fine ? 65535 : 255,
    arc: lucius ? 45 : p.catalog.startsWith('rivale-') ? 90 : 60,
  };
}
export function validNative(key: NativeLane, value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= (key === 'moduleturn' ? -1 : 0) && value <= 1;
}
export function writeNative(target: Uint8Array, start: number, map: NativeMap, native?: NativeFrame) {
  const { offset, stride, maximum, center } = map;
  let pos = start + offset;
  for (const key of nativeLanes) {
    const travel = native?.[key] ?? 0;
    if (!validNative(key, travel)) throw Error('Invalid native framing travel for ' + nativeLabel(key) + '.');
    const word = Math.round(key === 'moduleturn'
      ? center + travel * (travel < 0 ? center : maximum - center)
      : travel * maximum);
    if (stride === 2) target[pos++] = word >> 8;
    target[pos++] = word & 255;
  }
}
export function readNative(source: Uint8Array, start: number, map: NativeMap): NativeFrame {
  const { offset, stride, maximum, center } = map;
  const native: NativeFrame = {};
  let pos = start + offset;
  for (const key of nativeLanes) {
    const word = stride === 2 ? source[pos++] * 256 + source[pos++] : source[pos++];
    native[key] = key === 'moduleturn' ? (word-center) / (word < center ? center : maximum-center) : word/maximum;
  }
  return native;
}
