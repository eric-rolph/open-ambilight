import { RGB, ScheduleRule } from '../types';
import { clamp01 } from '../engine/math';
import { kelvinToRgb } from '../driver/protocol';

export const DEFAULT_SCHEDULE_RULES: ScheduleRule[] = [
  { id: 'sched-1', enabled: true, time: '07:00', label: 'Wake-Up Sunrise', action: 'sunrise', brightness: 0.85, dimToWarm: false },
  { id: 'sched-2', enabled: true, time: '09:00', label: 'Workday Circadian', action: 'circadian', brightness: 0.9, dimToWarm: false },
  { id: 'sched-3', enabled: true, time: '18:00', label: 'Evening Light Show', action: 'playlist', brightness: 0.9, dimToWarm: false },
  { id: 'sched-4', enabled: true, time: '22:00', label: 'Wind-Down Soothing', action: 'soothing', brightness: 0.5, dimToWarm: true },
  { id: 'sched-5', enabled: true, time: '23:45', label: 'Bedtime Auto-Off', action: 'power_off', brightness: 0.0, dimToWarm: true },
];

export function formatTimeHHMM(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Check if any enabled ScheduleRule matches the current HH:MM and hasn't fired yet this minute.
 */
export function findTriggeredRule(
  rules: readonly ScheduleRule[],
  now: Date,
  lastFiredKey: string | null
): { rule: ScheduleRule; key: string } | null {
  const hhmm = formatTimeHHMM(now);
  const dateStamp = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${hhmm}`;
  if (lastFiredKey === dateStamp) return null;

  const match = rules.find((r) => r.enabled && r.time === hhmm);
  if (!match) return null;
  return { rule: match, key: dateStamp };
}

/**
 * Render an organic Wake-Up Sunrise Ramp (progress 0.0 -> 1.0 over e.g. 15 minutes or 30s preview):
 * Deep midnight indigo -> glowing 1800K ember -> coral peach -> radiant 5200K morning sun.
 */
export function renderSunriseFrame(numLeds: number, progress: number, t: number): RGB[] {
  const n = Math.max(1, numLeds);
  const p = clamp01(progress);
  const out: RGB[] = new Array(n);

  // Color temperature climbs smoothly from 1650K ember to 5200K morning daylight
  const sunKelvin = 1650 + p * 3550;
  const sunRgb = kelvinToRgb(sunKelvin);
  const skyRgb: RGB = [
    0.02 + p * 0.34,
    0.02 + p * 0.48,
    0.10 + p * 0.72,
  ];
  const lum = Math.pow(p, 1.35);

  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) : 0.5;
    const horizon = Math.sin(u * Math.PI); // bright solar arch rising at center
    const shimmer = 0.94 + 0.06 * Math.sin(u * 5.0 + t * 0.25);
    const sunMix = clamp01(horizon * (0.35 + 0.65 * p));
    const r = (skyRgb[0] * (1 - sunMix) + sunRgb[0] * sunMix) * lum * shimmer;
    const g = (skyRgb[1] * (1 - sunMix) + sunRgb[1] * sunMix) * lum * shimmer;
    const b = (skyRgb[2] * (1 - sunMix) + sunRgb[2] * sunMix) * lum * shimmer;
    out[i] = [clamp01(r), clamp01(g), clamp01(b)];
  }
  return out;
}
