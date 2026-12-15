import { wheelNames, wheelSuffix, wheelWord, type GoboWheel, type Spin } from './goboSlots';
import type { Aim } from './heads';
import type { PatchRow } from './patch';
import { isVl, readVl, vlNames } from './vlOptics';

type Wheels = NonNullable<NonNullable<PatchRow['custom']>['wheels']>;

// Console values need not be our writer's representative detents. Keep
// unsupported functions (shake, scroll, etc.) outside the slot ranges.
// Ayrton Rivale Profile V117 pp. 1–2 and Proteus Lucius DMX Traits pp. 2–4.
function selector(mode: string, key: GoboWheel, value: number, positions: Map<string, number>) {
  const lucius = mode === 'lucius-43' || mode === 'lucius-68';
  const rivale = mode === 'rivale-42' || mode === 'rivale-65';
  if (!lucius && !rivale) {
    for (const [token, byte] of positions) if (value === byte) return token;
    return;
  }
  let slot: number | string;
  if (key === 'prism1' || key === 'prism2') {
    if (lucius && key === 'prism1' && value >= 128) slot = 'macro' + (1 + ((value - 128) >> 3));
    else slot = value < (lucius ? 64 : 128) ? 0 : 1;
  } else {
    const last = lucius && key === 'indexedGobo' ? 69 : rivale && key === 'fixedGobo' ? 99 : 77;
    if (value > last) return;
    slot = Math.floor(value / 10);
  }
  const token = mode + ':' + slot;
  if (positions.has(token)) return token;
}

// Build tables once from the writer, preserving its coarse-byte ties.
// Always search inside one function so index and spin can never alias.
function driveTable(kind: Spin, width: 1 | 2) {
  const entries = new Set<number>();
  for (let percent = kind === 'index' ? 0 : 1; percent <= 100; percent++) {
    const word = wheelWord({ kind, percent });
    entries.add(width === 1 ? word >> 8 : word);
  }
  return Array.from(entries).sort((a, b) => a - b);
}
const tables = ([1, 2] as const).map((width) => ({
  index: driveTable('index', width),
  forward: driveTable('forward', width),
  reverse: driveTable('reverse', width),
}));

export function readDrive(word: number, width: 1 | 2) {
  const exact = wheelSuffix(word, width);
  if (exact !== undefined) return exact;
  const coarse = width === 1 ? word : word >> 8;
  // No rotation stops at an unknown orientation, unlike an explicit zero index.
  if (coarse >= 190 && coarse <= 193) return;
  const choices = tables[width - 1][coarse < 128 ? 'index' : coarse < 190 ? 'forward' : 'reverse'];
  let low = 0, high = choices.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (choices[mid] < word) low = mid;
    else high = mid;
  }
  const nearest = word - choices[low] <= choices[high] - word ? low : high;
  return wheelSuffix(choices[nearest], width);
}

/** Decode into the isolated preview only. Never modify the patch or incoming slots. */
export function readWheels(
  aim: Aim, slots: Uint8Array, base: number, mode: string, wheels: Wheels,
) {
  let warning: string | undefined;
  for (const [i, { key, drive, positions, banked }] of wheels) {
    const at = base + i;
    if (banked || (isVl(mode) && key === 'fixedGobo')) {
      const control = key === 'fixedGobo' ? slots[at + 1]
        : key === 'indexedGobo' || key === 'secondGobo' ? slots[at + 3] : 0;
      const value = readVl(key, slots[at], (slots[at + 1] << 8) | slots[at + 2]);
      const baseToken = value && mode + ':' + value.slot;
      if (control > 10) warning ??= vlNames[key] + ' · unsupported wheel control ' + control;
      else if (!value || !baseToken || !positions.has(baseToken))
        warning ??= vlNames[key] + ' · unsupported selector ' + slots[at];
      else {
        aim[key] = baseToken + (value.suffix ?? '');
        if (value.suffix === undefined) warning ??= vlNames[key] + ' · stopped at an unknown angle';
      }
      continue;
    }
    const token = selector(mode, key, slots[at], positions);
    if (!token) {
      warning ??= wheelNames[key] + ' · unsupported selector ' + slots[at];
      continue;
    }
    aim[key] = token;
    if (!drive || token.endsWith(':0') || token.includes(':macro')) continue;
    const word = drive === 1 ? slots[at + 1] : (slots[at + 1] << 8) | slots[at + 2];
    const suffix = readDrive(word, drive);
    if (suffix === undefined) warning ??= wheelNames[key] + ' · stopped at an unknown angle';
    else if (suffix) aim[key] += suffix;
  }
  return warning;
}
