import { describe, expect, it } from 'vitest';
import { compareMeter, exampleMeter } from '../labMeter';
import { productionNightfall } from '../nightfallRig';
import { fixture, createShow } from '../presets';
import { autoPatch } from '../patch';
import { photometryMode, referencePhotometry } from '../photometry';

const header = exampleMeter.split('\r\n')[0];
const row = '1,20,10,100,0,0,1000,5';
const sheet = (...rows: string[]) => [header, ...rows].join('\n');

function pair() {
  const show = createShow('blank');
  show.fixtures = autoPatch([fixture('spot', 'wings'), fixture('moving_head', 'truss')]);
  show.fixtures.forEach((f, i) => {
    const lux = i ? 500 : 1000;
    f.photometry = {
      mode: photometryMode(f),
      distance: 10,
      source: 'Bench A, white',
      samples: [
        { zoom: 20, field: 30, lux, half: 0.4 * lux },
        { zoom: 30, field: 40, lux: 0.5 * lux },
      ],
    };
  });
  return show;
}

describe('Touring lab meter import', () => {
  it('requires opt-in on the 400-unit touring rig, reports a traceable example and preserves the patch', () => {
    const s = productionNightfall(false, 'redrocks');
    expect(s.fixtures).toHaveLength(400);
    expect(() => compareMeter(s, exampleMeter)).toThrow(/row 2.*active Photometry/);
    const f = s.fixtures[0];
    f.photometry = referencePhotometry(f);
    const before = JSON.stringify(s);
    const report = compareMeter(s, exampleMeter);
    expect(JSON.stringify(s)).toBe(before);
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
    expect(report).toMatchObject({
      review: false,
      failed: 0,
      fixtures: 1,
      matchedById: false,
      samples: [
        {
          row: 2,
          fixture: 1,
          id: f.id,
          manufacturerReference: true,
          source: f.photometry!.source,
          expected: 963,
          measured: 958,
          deltaLux: -5,
          pass: true,
        },
      ],
    });
    expect(report.samples[0].percentError).toBeCloseTo(500 / 963, 10);
    f.photometry!.samples[1].lux += 10;
    expect(() => compareMeter(s, exampleMeter)).toThrow(/manufacturer reference/);
    f.photometry!.source = 'Custom reading, rig test';
    expect(compareMeter(s, exampleMeter).samples[0].manufacturerReference).toBe(false);
  });
  it('checks each reading separately, including repeats, both signs and tolerance boundaries', () => {
    const s = pair();
    const report = compareMeter(
      s,
      sheet(
        '1,20,10,100,0,0,1050,5',
        '1,20,10,100,0,0,950,5',
        '2,20,10,100,0,0,474.9,5',
        '2,20,10,100,0,0,0,99',
      ),
    );
    expect(report).toMatchObject({ review: true, fixtures: 2, failed: 2, worstPercentError: 100 });
    expect(report.samples.map((x) => x.pass)).toEqual([true, true, false, false]);
    expect(report.samples[2].percentError).toBeCloseTo(5.02, 10);
    expect(report.samples[3].channel).toBe(4);
  });
  it('resolves lamp, beam, incidence, throw, dimmer, closer targets and interpolation per row', () => {
    const report = compareMeter(
      pair(),
      sheet('1,20,20,50,10,60,25,0', '2,20,5,50,0,0,800,0', '2,25,10,100,0,0,375,0'),
    );
    expect(report).toMatchObject({ review: false, closerThanReference: 1, failed: 0 });
    expect(report.samples[0].expected).toBeCloseTo(25, 10);
    expect(report.samples[2].interpolated).toBe(true);
  });
  it('supports a quoted spreadsheet, exact ID matching and stale patch detection', () => {
    const s = pair();
    const csv =
      '\uFEFF' +
      header.replaceAll(',', ';') +
      ';fixtureId\r\n"1";20;10;100;0;0;1e3;0;"' +
      s.fixtures[0].id +
      '"\r\n';
    expect(compareMeter(s, csv).matchedById).toBe(true);
    s.fixtures.reverse();
    expect(() => compareMeter(s, csv)).toThrow(/row 2.*ID mismatch/);
  });
  it('rejects invalid patches, unsupported fits and modified optical stacks', () => {
    const show = pair(),
      f = show.fixtures[0];
    f.enabled = false;
    expect(() => compareMeter(show, exampleMeter)).toThrow(/disabled/);
    f.enabled = true;
    f.accessory = { name: 'Filter', transmission: 0.7 };
    expect(() => compareMeter(show, exampleMeter)).toThrow(/accessory/);
    delete f.accessory;
    f.photometry!.source = 'Synthetic example · no measurement';
    expect(() => compareMeter(show, exampleMeter)).toThrow(/synthetic/);
    f.photometry!.mode = 'another';
    expect(() => compareMeter(show, exampleMeter)).toThrow(/active Photometry/);
    f.dmxChannel = 5;
    expect(() => compareMeter(show, exampleMeter)).toThrow(/patch/);
  });
  it.each([
    '',
    header,
    header.replace('fixture', 'id') + '\n' + row,
    sheet('"'),
    'x'.repeat(2097153),
    sheet(...Array(8193).fill(row)),
  ])('refuses incomplete or oversized sheets %#', (csv) => {
    expect(() => compareMeter(pair(), csv)).toThrow(/meter/i);
  });
  it.each([
    '0',
    '3',
    '1.5',
    '0x1',
    '1,20,10,100,0,0,1e999,5',
    '1,20,10,100,0,0,=1+1,5',
    '1,20,10,100,0,0,,5',
    '1,20,10,100,0,0,50,100',
    '1,20,10,100,0,0,50,-1',
    '1,19,10,100,0,0,50,5',
    '1,20,10,100,16,0,50,5',
    '1,20,10,100,0,90,50,5',
    '1,20,10,0,0,0,0,5',
    '1,20,0,100,0,0,0,5',
    row + ',1',
    '1,20,10,100,0,0,50',
  ])('reports a bad second sample without returning a partial result (%s)', (bad) => {
    const csv = sheet(row, bad.includes(',') ? bad : bad + row.slice(1));
    expect(() => compareMeter(pair(), csv)).toThrow(/row 3/);
  });
});
