import type { Fixture } from './model';
import { validMotorRange } from './gdtfTravel';
import { touringChart } from './touring';

/** A generic display angle is not evidence of the motor's angular travel.
 * Keep both orientations of explicit custom zoom ranges. */
export function zoomTravel(f: Fixture): readonly [number, number] | undefined {
  if (f.kind !== 'moving_head' && f.kind !== 'spot' && f.optic !== 'batten') return;
  const mode = f.personality;
  const channel = mode?.channels.find((c) => c.role === 'zoom');
  if (!mode || !channel) return;
  if (mode.catalog) return touringChart(mode)?.beam;
  if (channel.range && validMotorRange(channel, 0, mode.channels.some(c => c.role === 'zoomFine')))
    return [channel.range[2], channel.range[3]];
}

export const canLimitZoom = (f: Fixture) => !!zoomTravel(f);

/** Convert a full sweep duration to an average rate, or the reverse. */
export function fullSweep(travel: readonly [number, number], value: number) {
  if (!Number.isFinite(value) || value <= 0) throw Error('Enter a positive zoom speed or sweep time.');
  return Math.abs(travel[1] - travel[0]) / value;
}

/** Axes that can receive the physical path sampled by Studio. */
export function rateAxes(f: Fixture) {
  const motor = f.kind === 'moving_head' || f.kind === 'spot' || f.optic === 'batten' ||
    (f.optic === 'hybrid' && !!f.personality);
  const controls = (role: 'pan' | 'tilt') =>
    motor && (f.personality ? f.personality.channels.some((ch) => ch.role === role) : f.profile === 'head');
  return { pan: controls('pan'), tilt: controls('tilt') };
}
export const hasMotor = (f: Fixture) => {
  const axes = rateAxes(f);
  return axes.pan || axes.tilt;
};
export const rateKeys = ['panRate', 'tiltRate', 'settleSeconds', 'zoomRate'] as const;
export type MotorRates = Pick<Fixture, (typeof rateKeys)[number]>;
export const hasRates = (f: MotorRates) => rateKeys.some((key) => f[key] !== undefined);

export function validateRates(f: MotorRates, name: string) {
  for (const key of rateKeys) {
    const n = f[key];
    if (n === undefined) continue;
    if (key === 'settleSeconds') {
      if (!Number.isFinite(n) || n < 0 || n > 60)
        throw Error(name + ' · Enter a settle time from 0 to 60 seconds.');
    } else if (!Number.isFinite(n) || n < 0.01 || n > 3600) {
      throw Error(
        name + ' · Enter a ' + key.slice(0, -4) + ' rate from 0.01 to 3,600°/s.',
      );
    }
  }
}

// Static wheel choices can differ between instruments of the same mode.
// Match the channel layout and motor ranges rather than object identity.
export function sameMotorMode(a: Fixture, b: Fixture) {
  if (a.kind !== b.kind || a.profile !== b.profile || a.optic !== b.optic || a.ledCount !== b.ledCount)
    return false;
  const p = a.personality,
    q = b.personality;
  if (!p || !q) return p === q;
  return (
    p.catalog === q.catalog &&
    p.manufacturer === q.manufacturer &&
    p.name === q.name &&
    p.mode === q.mode &&
    p.cells === q.cells &&
    p.panRange === q.panRange &&
    p.tiltRange === q.tiltRange &&
    p.channels.length === q.channels.length &&
    p.channels.every(
      (c, i) =>
        c.role === q.channels[i].role && c.cell === q.channels[i].cell && c.name === q.channels[i].name &&
        JSON.stringify(c.range) === JSON.stringify(q.channels[i].range),
    )
  );
}

export function checkMeasuredMode(before: Fixture, after: Fixture) {
  if (hasRates(before) && !sameMotorMode(before, after))
    throw Error(
      before.name + ' · Open Motor timing and clear timing before replacing this fixture mode.',
    );
}

export function motorTargets(fixtures: Fixture[], selected: Fixture, scope: string) {
  if (scope === 'one') return [selected];
  if (scope !== 'group' && scope !== 'rig') throw Error('Choose a motor timing scope.');
  return fixtures.filter(
    (f) => (scope === 'rig' || f.group === selected.group) && sameMotorMode(selected, f),
  );
}

/** Missing fields preserve existing values. Only an explicit reset clears them. */
export function setMotorRates(targets: Fixture[], values: MotorRates | null) {
  if (!targets.length) throw Error('Select a fixture in the patch.');
  if (values) {
    if (!hasRates(values)) throw Error('Enter a speed or settle time, or choose Clear all timing.');
    validateRates(values, targets[0].name);
    if (values.zoomRate !== undefined && targets.some((f) => !canLimitZoom(f)))
      throw Error('Use a mapped zoom channel with known angular endpoints.');
  }
  for (const f of targets) {
    for (const key of rateKeys) {
      if (values === null) delete f[key];
      else if (values[key] !== undefined) f[key] = values[key];
    }
  }
}
