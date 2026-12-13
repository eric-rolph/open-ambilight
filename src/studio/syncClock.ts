import { fps, formatCode, framesPerDay, parseCode, rates, type Rate } from './timecode';

export type Mark = { at: number; name: string; color: string };
export type ClockSettings = { rate: Rate; origin: number; markers: Mark[] };
export const defaultClock = (): ClockSettings => ({ rate: '30', origin: 108000, markers: [] });
export const getClock = (s: { timecode?: ClockSettings }) => s.timecode ?? defaultClock();
export const atCode = (c: ClockSettings, at: number) =>
  formatCode(c.origin + Math.round(at * fps(c.rate)), c.rate);
export const rateName = (r: Rate) => (r === '29.97df' ? '29.97 DF' : r === '29.97' ? '29.97 NDF' : r);

export function codeAtSeconds(c: ClockSettings, text: string, near = 0) {
  const day = framesPerDay(c.rate);
  const frame = (parseCode(text.trim(), c.rate) - c.origin + day) % day;
  const span = day / fps(c.rate),
    t = frame / fps(c.rate);
  return near >= span && Math.abs(t + span - near) < Math.abs(t - near) ? t + span : t;
}
// Retain the clock face when changing rate. Convert the subsecond field, and
// advance to the first legal label if the new clock skips 00 and 01.
export function convertRate(c: ClockSettings, rate: Rate) {
  if (c.rate === rate) return c;
  const base = atCode(c, 0);
  const minutes = +base.slice(3, 5),
    sec = +base.slice(6, 8);
  const n = Math.round(fps(rate));
  const fraction = Math.min(n - 1, Math.round((+base.slice(-2) * n) / Math.round(fps(c.rate))));
  const start = rate === '29.97df' && minutes % 10 !== 0 && !sec ? Math.max(2, fraction) : fraction;
  const origin = parseCode(
    base.slice(0, 8) + (rate === '29.97df' ? ';' : ':') + String(start).padStart(2, '0'),
    rate,
  );
  return { ...c, rate, origin };
}
export function validateClock(c: ClockSettings, duration: number) {
  const shape = (x: unknown, keys: string) =>
    !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).sort().join(' ') === keys;
  if (
    !shape(c, 'markers origin rate') ||
    !rates.includes(c.rate) ||
    !Number.isInteger(c.origin) ||
    c.origin < 0 ||
    c.origin >= framesPerDay(c.rate) ||
    !Array.isArray(c.markers) ||
    c.markers.length > 1024
  )
    throw Error('Check the timecode start, rate and marker count (maximum 1,024).');
  for (const m of c.markers) {
    if (
      !shape(m, 'at color name') ||
      !Number.isFinite(m.at) ||
      m.at < 0 ||
      m.at > duration ||
      typeof m.name !== 'string' ||
      !m.name.trim() ||
      /[\x00-\x1f]/.test(m.name) ||
      m.name.length > 100 ||
      typeof m.color !== 'string' ||
      !/^#[\da-f]{6}$/i.test(m.color)
    )
      throw Error('Each marker needs a name, color and position within this show.');
  }
  return c;
}
export function scaleClock(clock: ClockSettings | undefined, scale: number, duration: number) {
  return (
    clock && { ...clock, markers: clock.markers.map((m) => ({ ...m, at: Math.min(duration, m.at * scale) })) }
  );
}
export function saveClock(clock: ClockSettings) {
  return JSON.stringify({ format: 'open-ambilight/timecode/1', ...clock }, null, 2);
}
export function readClock(raw: string, duration: number): ClockSettings {
  if (raw.length > 512 * 1024) throw Error('Choose a Studio timecode file under 512 KiB.');
  const { format, ...c } = JSON.parse(raw);
  if (format !== 'open-ambilight/timecode/1') throw Error('Choose a Studio timecode map.');
  return validateClock(c, duration);
}
