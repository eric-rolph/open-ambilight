import type { Aim } from './heads';
import type { Fixture } from './model';
import type { Channel } from './personalities';
import { cycleMs } from './rigTiming';
import { touringChart, type Chart } from './touring';

// Fixture-local coordinates and expectations, independent of the patch
// compiler, encoder and console decoder. These are software chart checks.
type Role = 'panSpin' | 'tiltSpin' | 'strobe' | 'strobeDuration' | 'beamDimmer';
type Probe = { address: number; channel: Channel; role: Role; open?: Chart['open']; fallback?: Fixture['strobe'] };
export function accentProbes(f: Fixture) {
  const probes: Probe[] = [];
  f.personality?.channels.forEach((channel, i) => {
    const role = channel.role;
    if (role === 'panSpin' || role === 'tiltSpin' || role === 'strobe' || role === 'strobeDuration' || role === 'beamDimmer')
      probes.push({ role, channel, address: f.dmxChannel + i, fallback: f.strobe,
        open: role === 'strobe' ? touringChart(f.personality!)?.open : undefined });
  });
  // A missing shutter also suppresses duration. Diagnose the shutter first,
  // regardless of where the two slots sit on the personality.
  return probes.sort((a, b) => Number(b.role === 'strobe') - Number(a.role === 'strobe'));
}

export type AccentError = {
  role: Role;
  address: number;
  tick: number;
  blackout: boolean;
  expected: number | null;
  encoded: number;
  expectedValue: number | null;
  received: number | null;
  reason: string;
};

export const accentLabels: Record<Role,string> = {
  panSpin:'Pan spin', tiltSpin:'Tilt spin', strobe:'Shutter rate', strobeDuration:'Duration', beamDimmer:'Hybrid tube',
};

export function accentProblem(universe: number, error: AccentError) {
  const position = 'U' + universe + '.' + String(error.address).padStart(3, '0');
  const context = (error.blackout ? 'Blackout · ' : '') + accentLabels[error.role] + ' · ' + position;
  const units = error.role === 'strobe' ? ' Hz' : '';
  const display = (n: number | null) => n === null ? 'inactive' : String(+n.toFixed(5)) + units;
  const at = context + ' · ' + error.tick * cycleMs + ' ms · ' + error.reason;
  if (error.reason === 'Receiver')
    return at + ' · byte ' + error.encoded + ' · expected ' + display(error.expectedValue) + ', read ' + display(error.received);
  if (error.expected === null || error.expected === error.encoded)
    return at + '. Check the shutter range and Open setting against the fixture chart.';
  return at + ' · expected byte ' + error.expected + ', encoded ' + error.encoded;
}

export function accentSummary(t: ReturnType<typeof accentTotals>) {
  return 'Shutter, tube and spin · ' + t.samples.toLocaleString('en-US') + ' channel samples · ' +
    t.active.toLocaleString('en-US') + ' active · ' + t.blackouts.toLocaleString('en-US') + ' blackout checks · ' +
    t.byteErrors + ' encoding errors · ' + t.receiverErrors + ' receiver errors · ' + t.unverified + ' range issues';
}

export function accentTotals() {
  return { samples: 0, active: 0, blackouts: 0, byteErrors: 0, receiverErrors: 0, unverified: 0 };
}

export function checkAccents(
  probes: Probe[], totals: ReturnType<typeof accentTotals>, tick: number,
  slots: Uint8Array, target: Aim | undefined, read: Aim | undefined,
  powered: boolean, blackout: boolean, previous: AccentError | undefined,
) {
  const spec = target?.strobe;
  const flashing = powered && spec && spec.mode !== 'open' && spec.rate > 0;
  let first = previous;
  let skipReadback = false;
  for (const { role, channel, address, open, fallback } of probes) {
    const encoded = slots[address - 1];
    let expected: number | null = 0, value: number | undefined, received: number | undefined;
    let issue = '';
    if (role === 'strobe') {
      // On a lit fixture an absent Open can expose a local flash to the
      // renderer. Don't substitute a matching default for an absent rate.
      const effective = read?.strobe ?? (powered && !flashing ? fallback : undefined);
      received = effective && effective.mode !== 'open' && effective.rate !== 0 ? effective.rate : undefined;
      if (flashing) {
        const range = channel.range;
        if (!range) {
          issue = 'Missing frequency range';
          expected = null;
        } else {
          const [start, end, low, high] = range;
          if (spec.rate < low || spec.rate > high) issue = 'Rate limited by profile (' + spec.rate + ' Hz outside ' + low + '–' + high + ' Hz)';
          const fraction = Math.min(1, Math.max(0, (spec.rate - low) / (high - low)));
          expected = Math.round(start + fraction * (end - start));
          value = low + (expected - start) / (end - start) * (high - low);
          if (expected === (channel.value ?? 255) || open?.(expected))
            issue = 'Conflicting profile · byte ' + expected + ' also means Open';
        }
      } else if (powered) expected = channel.value ?? 255;
      else if (channel.range?.[0] === 0) issue = 'Conflicting profile · zero also selects a flash rate';
    } else if (role === 'strobeDuration') {
      received = read?.strobe?.duty;
      if (flashing) {
        expected = Math.round(255 * (spec.duty ?? .28));
        value = Math.max(.04, Math.min(.95, expected / 255));
      }
    } else if (role === 'beamDimmer') {
      received = read?.strobeTube;
      if (powered) {
        expected = Math.round(255 * (target?.strobeTube ?? spec?.tube ?? 0));
        if (expected) value = expected / 255;
      }
    } else {
      received = read?.[role];
      const speed = powered ? target?.[role] ?? 0 : 0;
      if (Math.abs(speed) >= .005) {
        const base = speed > 0 ? 128 : 194;
        expected = Math.round(base + 61 * Math.min(1, Math.abs(speed)));
        if (expected !== base) value = Math.sign(speed) * (expected - base) / 61;
      }
    }
    if (blackout) totals.blackouts++;
    else {
      totals.samples++;
      if (value !== undefined) totals.active++;
    }
    const wrongByte = expected !== null && encoded !== expected;
    // An unknown shutter can stop decoding this fixture. Keep checking every
    // raw slot, but don't blame the receiver for missing dependent values.
    if (role === 'strobe' && (issue || wrongByte)) skipReadback = true;
    const wrongReceiver = !skipReadback && !wrongByte && (value === undefined || received === undefined
      ? value !== received : !Number.isFinite(received) || Math.abs(value - received) > 1e-9);
    if (role === 'strobe' && wrongReceiver) skipReadback = true;
    if (wrongByte) totals.byteErrors++;
    if (wrongReceiver) totals.receiverErrors++;
    if (issue) totals.unverified++;
    if (!first && (wrongByte || wrongReceiver || issue)) {
      first = {
        tick, role, address, blackout, expected, encoded,
        expectedValue:value ?? null, received:received ?? null,
        reason: issue || (wrongByte ? 'Encoding' : 'Receiver'),
      };
    }
  }
  return first;
}
