import { parseRows } from './exchange';
import type { Show } from './model';
import { buildPatch } from './patch';
import { activePhotometry, photometricReading, photometryIssue, referencePhotometry } from './photometry';

const columns = [
  'fixture',
  'zoomDeg',
  'throwM',
  'dimmerPct',
  'offAxisDeg',
  'incidenceDeg',
  'measuredLux',
  'tolerancePct',
];
const header = columns.join(',');
/** Illustrative reading for the Equipment rehearsal with the first Rivale fit enabled. */
export const exampleMeter = header + '\r\n1,20,20,100,0,0,958,5\r\n';

function measurements(text: string) {
  const max = 2 * 1024 * 1024;
  if (typeof text !== 'string' || text.length > max || new TextEncoder().encode(text).length > max)
    throw Error('Use a meter CSV up to 2 MiB.');
  let result: string[][];
  try {
    result = parseRows(text.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Check meter CSV quotation marks and size. Use up to 8,192 samples.');
  }
  const [head, ...rows] = result;
  const withId = head?.length === columns.length + 1;
  const fields = withId ? [...columns, 'fixtureId'] : columns;
  if (!head || head.length !== fields.length || fields.some((k, i) => k !== head[i].trim()))
    throw Error('Use the meter CSV header ' + header + ' with optional final fixtureId.');
  if (!rows.length) throw Error('Add at least one meter reading.');
  return { rows, withId };
}

/** Compare independent open-white bench readings against the current patch.
 * The supplied meter conditions are independent of the transport and cue.
 * Never fit from observations, change the show or substitute catalog defaults. */
export function compareMeter(show: Show, csv: string) {
  const { rows, withId } = measurements(csv);
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error('Check the show patch before comparing meter readings. ' + patch.errors[0]);
  const samples = rows.map((values, i) => {
    const row = i + 2;
    const message = (why: string) => Error('Meter row ' + row + ' · ' + why);
    if (values.length !== columns.length + Number(withId)) throw message('Check the number of columns.');
    const [fixture, zoomDeg, throwM, dimmerPct, offAxisDeg, incidenceDeg, measured, tolerancePct] =
      columns.map((field, j) => {
        const str = values[j].trim();
        const value = Number(str);
        if (!/^\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(str) || !Number.isFinite(value))
          throw message('Enter a nonnegative decimal for ' + field + '.');
        return value;
      });
    if (!/^\d+$/.test(values[0].trim()) || fixture < 1 || fixture > patch.rows.length)
      throw message('Use a fixture number from 1 to ' + patch.rows.length + '.');
    const f = patch.rows[fixture - 1].fixture;
    if (withId && values[columns.length].trim() !== f.id)
      throw message('Fixture ID mismatch. Check the patch order.');
    if (!f.enabled) throw message('Fixture ' + fixture + ' is disabled.');
    const fit = activePhotometry(f);
    if (!fit) throw message('Fixture ' + fixture + ' needs active Photometry for the patched mode.');
    const issue = photometryIssue(fit);
    if (issue) throw message(issue);
    if (fit.source === 'Synthetic example · no measurement')
      throw message('Replace the synthetic example with a sourced fit.');
    const reference = referencePhotometry(f);
    const manufacturerReference = reference !== undefined && fit.source === reference.source;
    if (
      manufacturerReference &&
      (fit.distance !== reference.distance ||
        fit.samples.length !== reference.samples.length ||
        reference.samples.some(({ zoom, field, lux }, j) => {
          const r = fit.samples[j];
          return r.zoom !== zoom || r.field !== field || r.lux !== lux || r.half !== undefined;
        }))
    )
      throw message('Update the fit source. These readings differ from the manufacturer reference.');
    if (f.accessory) throw message('Compare an open-white fixture without a lens accessory.');
    if (measured > 1e12) throw message('Check measuredLux and units.');
    if (tolerancePct >= 100) throw message('Use tolerancePct from 0 to less than 100.');
    if (throwM < 0.1 || throwM > 10000) throw message('Use throwM from 0.1 to 10,000.');
    if (dimmerPct <= 0 || dimmerPct > 100) throw message('Use dimmerPct above zero and up to 100.');
    if (incidenceDeg >= 90) throw message('Use incidenceDeg below 90, measured from surface normal.');
    const prediction = photometricReading(fit, zoomDeg, throwM, dimmerPct / 100, offAxisDeg, incidenceDeg);
    if (!prediction)
      throw message('Keep zoomDeg within the fitted interval and offAxisDeg within half the field angle.');
    const expected = prediction.lux;
    const deltaLux = measured - expected;
    const percentError = (Math.abs(deltaLux) / expected) * 100;
    if (!(expected > 0) || !Number.isFinite(percentError))
      throw message('Percentage comparison requires positive predicted lux. Check the dimmer and geometry.');
    // Absorb floating-point noise at an inclusive boundary, e.g. cos(60°).
    const pass = percentError <= tolerancePct + 1e-10;
    return {
      row,
      fixture,
      id: f.id,
      name: f.name,
      universe: f.dmxUniverse,
      channel: f.dmxChannel,
      mode: fit.mode,
      source: fit.source,
      manufacturerReference,
      zoomDeg,
      throwM,
      dimmerPct,
      offAxisDeg,
      incidenceDeg,
      interpolated: prediction.interpolated,
      closerThanReference: prediction.closerThanReference,
      expected,
      measured,
      deltaLux,
      percentError,
      tolerancePct,
      pass,
    };
  });
  const failed = samples.filter((s) => !s.pass).length;
  return {
    review: failed > 0,
    failed,
    fixtures: new Set(samples.map((s) => s.id)).size,
    worstPercentError: Math.max(...samples.map((s) => s.percentError)),
    closerThanReference: samples.filter((s) => s.closerThanReference).length,
    matchedById: withId,
    samples,
    scope:
      'Open-white model comparison only. Check source, identity, geometry and meter uncertainty independently. No hardware qualification or exposure clearance.',
  };
}

export type MeterComparison = ReturnType<typeof compareMeter>;
