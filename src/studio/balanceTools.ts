import { type BalanceGrade, type BalanceZone, balanceZones, neutralGrade } from './balance';
import { measureLook, type BalanceMeter, type BalanceLook, type ZoneMeter } from './balanceMeter';
import { balancePlan, cueFor, applyBalanceCommand, balanceTarget } from './balancePlan';
import { hue } from './harmony';
import { localRequest } from './director';
import type { Show } from './model';
import { createShow } from './presets';
import { generatePage } from './executorDesign';
import { createStackDemo } from './stackRecipes';
import { csv, freshTransfer } from './tourData';
import { fillTour } from './tourFill';
import { applyTour } from './tourShow';
import type { Probe } from './tourAudit';

export const zoneOrder: BalanceZone[] = [
  'all',
  'heads',
  'pixels',
  'truss',
  'wings',
  'center',
  'floor',
  'rim',
  'ambient',
  'moving',
  'spots',
  'matrix',
  'strip',
  'other',
];
export function balanceReference() {
  const from = createStackDemo();
  from.executors = generatePage(from, 'festival', 1);
  return from;
}
export function balanceDemo() {
  const from = balanceReference(),
    to = createShow('amphitheatre');
  const rules = fillTour(from, to, freshTransfer(from, to).rules, 'all', 'rim');
  const { show } = applyTour(from, to, rules, 'same', 'fixtures');
  show.name = 'Nightfall · Stage balance';
  return { show, from };
}

export const units = (g: BalanceGrade) => ({
  gain: Math.round(g.gain * 100),
  hue: Math.round(g.hue),
  saturation: Math.round(g.saturation * 100),
});
export const gradeText = (g: BalanceGrade) => {
  const a = units(g);
  return `gain ${a.gain} hue ${a.hue} saturation ${a.saturation}`;
};
export const pct = (v: number) => Math.round(v * 1000) / 10 + '%';
export function measureContext(
  show: Show,
  look: BalanceLook,
  meter: BalanceMeter,
  target: string,
  zone: BalanceZone,
) {
  const balances = cueFor(show, look).balance;
  return {
    target,
    zone,
    zones: zoneOrder
      .filter((z) => meter.zones[z].count)
      .map((z) => {
        const { count, lit, level, share, clip } = meter.zones[z];
        return {
          zone: z,
          count,
          lit,
          tint: Math.round(hue(meter.zones[z].color)) % 360,
          level: Math.round(level * 100),
          share: Math.round(share * 100),
          clip: Math.round(clip * 100),
          ...units(balances?.[z] ?? neutralGrade),
        };
      }),
  };
}
// Constrain both model output and edited text to the scope shown on the desk.
export function scopedLines(value: unknown, target: string, meter: BalanceMeter) {
  if (!Array.isArray(value) || !value.length || value.length > zoneOrder.length)
    throw Error('Enter one balance command per zone.');
  const seen = new Set<string>();
  const prefix = 'balance ' + target + ' ';
  return value.map((line) => {
    if (typeof line !== 'string' || line.length > 200 || /[\x00-\x1f\u007f\u0085\u2028\u2029]/.test(line))
      throw Error('Use one short command per line.');
    const text = line.toLowerCase().trim().replace(/ +/g, ' ');
    const zone = text.slice(prefix.length).split(' ')[0] as BalanceZone;
    if (!text.startsWith(prefix) || !zoneOrder.includes(zone) || !meter.zones[zone].count)
      throw Error('Choose a zone in this rig and start with “' + prefix.trim() + '”.');
    if (seen.has(zone)) throw Error('Combine adjustments to ' + balanceZones[zone] + ' on one line.');
    seen.add(zone);
    return text;
  });
}
export async function balanceSuggestion(
  brief: string,
  show: Show,
  look: BalanceLook,
  meter: BalanceMeter,
  target: string,
  zone: BalanceZone,
  signal: AbortSignal,
) {
  const request = brief.trim();
  if (!request || request.length > 1600) throw Error('Describe a change in up to 1,600 characters.');
  const context = 'Balance v1\n' + JSON.stringify(measureContext(show, look, meter, target, zone));
  signal.throwIfAborted();
  const reply = await localRequest('direct', { task: 'plan', brief: request, context }, signal);
  signal.throwIfAborted();
  if (!reply || Object.keys(reply).length !== 1) throw Error('No balance suggestion returned.');
  const lines = scopedLines(reply.commands, target, meter);
  balancePlan(show, lines, look.cue);
  return lines.join('\n');
}

// Compute a lower gain only. The selected signal might already be clipped, so
// refine against rendered samples. Keep the nearest integer, never boost or
// introduce light into a silent zone just to match a differently sized patch.
export function trimToReference(
  show: Show,
  look: BalanceLook,
  target: string,
  zone: BalanceZone,
  meter: BalanceMeter,
  reference: number,
  music?: Probe,
) {
  const all = meter.zones.all.mean;
  const current = units(cueFor(show, look).balance?.[zone] ?? neutralGrade).gain;
  const part = meter.zones[zone].share * all;
  if (part <= 0 || all <= reference || !current) throw Error('This zone has no excess signal to trim.');
  const line = (gain: number) => `balance ${target} ${zone} gain ${gain}`;
  let lo = 0,
    hi = current - 1,
    best = current,
    delta = all - reference;
  let test = Math.min(hi, Math.max(0, Math.round(current * (1 - delta / part))));
  while (lo <= hi) {
    const edited = balancePlan(show, [line(test)], look.cue);
    const v = measureLook(edited, look, music).zones.all.mean - reference;
    if (Math.abs(v) < delta) {
      best = test;
      delta = Math.abs(v);
    }
    if (!delta) break;
    if (v < 0) lo = test + 1;
    else hi = test - 1;
    test = (lo + hi) >> 1;
  }
  if (best === current) throw Error('Already at the nearest gain. Choose a different zone.');
  return line(best);
}

export function rotateZone(
  show: Show,
  look: BalanceLook,
  zone: BalanceZone,
  first: number,
  last: number,
  amount: number,
) {
  const list = look.slot ? show.executors?.find((e) => e.slot === look.slot)?.steps : show.cues;
  if (
    !list ||
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 0 ||
    first > last ||
    last >= list.length
  )
    throw Error('Choose a valid range.');
  let next = show;
  for (let i = first; i <= last; i++) {
    const pos = look.slot ? { ...look, step: i } : { cue: i };
    const v = units(list[i].balance?.[zone] ?? neutralGrade).hue;
    const line = `balance ${balanceTarget(pos)} ${zone} hue ${((v + amount + 540) % 360) - 180}`;
    if (next === show) next = balancePlan(show, [line], look.cue);
    else applyBalanceCommand(next, line, look.cue);
  }
  return next;
}
export function meterCSV(show: Show, look: string, before: BalanceMeter, edited: BalanceMeter) {
  const headers = ['Lit', 'Fixture mean %', 'Pixel mean %', 'Peak %', 'Share %', 'At 255 %', 'Tint'];
  function values(m: ZoneMeter) {
    return [
      m.lit,
      ...[m.level, m.mean, m.peak, m.share, m.clip].map((v) => Number((v * 100).toFixed(4))),
      m.color,
    ];
  }
  return csv([
    [
      'Look',
      'Type',
      'Number',
      'Name',
      'Group',
      'Universe',
      'Channel',
      'Fixtures',
      'Pixels',
      ...headers.map((h) => 'Before ' + h),
      ...headers.map((h) => 'After ' + h),
    ],
    ...zoneOrder
      .filter((z) => before.zones[z].count > 0)
      .map((z) => [
        look,
        'Zone',
        '',
        balanceZones[z],
        z,
        '',
        '',
        before.zones[z].count,
        before.zones[z].pixels,
        ...values(before.zones[z]),
        ...values(edited.zones[z]),
      ]),
    ...show.fixtures.map((f, i) => [
      look,
      f.kind,
      i + 1,
      f.name,
      f.group,
      f.dmxUniverse,
      f.dmxChannel,
      1,
      f.ledCount,
      ...values(before.fixtures[i]),
      ...values(edited.fixtures[i]),
    ]),
  ]);
}
