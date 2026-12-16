import { it, expect } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { checkClocks, cueMidi, timePackets, inspectInventory, mvrAddresses } from '../protocolCheck';
import { productionNightfall } from '../nightfallRig';
import { rates, framesPerDay } from '../timecode';
import { encodeMSC, readMSCCommand, parseMSC } from '../msc';

const show = productionNightfall();
it('validates IDN-Hello services and the entire relay path before inventory review',()=>{
  const service = {id:7,relay:2,name:'Side',type:1,default:true};
  const read = (services:unknown[]) => inspectInventory(show, JSON.stringify({
    schema:'open-ambilight/idn-hello-1', simulation:true, version:'0.1', unitId:'01-123456789ABC',
    flags:{malfunction:false,offline:false,excluded:false,occupied:false,realtime:true},peer:'127.0.0.1',
    serviceMap:{relays:[{relay:2,name:'Remote'}],services}
  }));
  expect(read([service]).lines.at(-1)?.detail).toContain('Relay 2 · Remote');
  expect(()=>read([service,service])).toThrow();
  expect(()=>read([service,{...service,id:8}])).toThrow();
  expect(()=>read([{...service,relay:3}])).toThrow();
  expect(()=>read([{...service,name:'é'.repeat(11)}])).toThrow();
});
const ip = '192.0.2.20';
const plan = { version: 1, routes: [{ protocol: 'artnet', ip, first: 1, last: 101, start: 0 }] } as const;
const head = {
  ip,
  universe: 0,
  uid: '7FF0:00000001',
  manufacturer: 'Ayrton',
  model: 'Rivale Profile',
  startAddress: 1,
  footprint: 65,
};
const report = (...fixtures: unknown[]) =>
  JSON.stringify({
    schema: 'open-ambilight/discovery-1',
    simulated: true,
    nodes: [],
    fixtures,
    brokers: [],
    warnings: [],
  });

it('shows reported service counters without treating unadvertised PIDs as measured zeroes', () => {
  const fixture = {...head, supportedParameters: [0x400,0x405,0x8080], deviceHours: 65536, powerCycles: 0};
  const details = inspectInventory(show, report(fixture)).lines[0].detail;
  expect(details).toContain('0x0400 0x0405 0x8080');
  expect(details).toContain('Device hours 65536');
  expect(details).toContain('Power cycles 0');
  expect(details).not.toContain('Lamp hours');
  for (const extra of [{lampHours: 0}, {deviceHours: -1}, {supportedParameters:[0x400,0x400]}]) {
    expect(()=>inspectInventory(show, report({...fixture,...extra}))).toThrow();
  }
});

it('emits individual MSC addresses and only accepts directed STOP/RESUME for the selected list', () => {
  for (const n of [1, 2, 3] as const) {
    const bytes = encodeMSC(11, 78, '3.2', n);
    expect([...bytes]).toEqual([240, 127, 78, 2, 1, n, 49, 50, 0, 51, 46, 50, 247]);
    expect(readMSCCommand(bytes, 78, 32, '3.2')).toMatchObject({
      cue: 11,
      command: ['go', 'stop', 'resume'][n - 1],
    });
    expect(readMSCCommand(bytes, 78, 32, '3')).toBeUndefined();
    if (n !== 1) expect(parseMSC(bytes, 78, 32, '3.2')).toBeUndefined();
    bytes[2] = 127;
    expect(readMSCCommand(bytes, 78, 32, '3.2')).toBeUndefined();
  }
  expect(() => cueMidi(show, 112, '')).toThrow();
  expect(() => cueMidi(show, 0, '1.')).toThrow();
});
it.each([false,true])('exports a full MIDI track with markers and GO messages, decimal labels %s', (decimal) => {
  const score = structuredClone(show);
  if (decimal) {
    score.cues[1].callNumber = 1.5;
    score.cues[2].callNumber = 2;
    score.cues[3].callNumber = 54321.012;
  }
  const file = cueMidi(score, 7, '2');
  expect([...file.slice(0, 18)]).toEqual([
    77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 3, 232, 77, 84, 114, 107,
  ]);
  expect(new DataView(file.buffer).getUint32(18)).toBe(file.length - 22);
  let pos = 22,
    at = 0;
  function vlq() {
    let n = 0;
    do {
      n = n * 128 + (file[pos] & 127);
    } while (file[pos++] & 128);
    return n;
  }
  function take(n: number) {
    const part = file.slice(pos, pos + n);
    pos += n;
    return [...part];
  }
  expect(take(7)).toEqual([0, 255, 81, 3, 15, 66, 64]);
  score.cues.forEach((q, i) => {
    const label = q.callNumber ?? i + 1;
    at += vlq();
    expect(at).toBe(Math.round(q.time * 1000));
    expect(take(2)).toEqual([255, 6]);
    expect(new TextDecoder().decode(Uint8Array.from(take(vlq())))).toBe(label + ' ' + q.name);
    expect(take(2)).toEqual([0, 240]);
    expect(take(vlq())).toEqual([127, 7, 2, 1, 1, ...strToU8(String(label)), 0, 50, 247]);
  });
  expect(at + vlq()).toBe(182720);
  expect(take(3)).toEqual([255, 47, 0]);
  expect(pos).toBe(file.length);
});
it('encodes a drop-frame minute boundary for both clock wires', () => {
  const { art, locate, quarter } = timePackets('29.97df', 1800, 4, 5);
  expect([...art]).toEqual([65, 114, 116, 45, 78, 101, 116, 0, 0, 151, 0, 14, 0, 5, 2, 0, 1, 0, 2]);
  expect([...locate]).toEqual([240, 127, 4, 1, 1, 64, 1, 0, 2, 247]);
  expect(quarter.map((q) => q[1])).toEqual([2, 16, 32, 48, 65, 80, 96, 116]);
});
it.each([...rates])('checks LTC and only matching wire labels at %s across midnight', async (rate) => {
  const text = (
    await checkClocks({ ...show, timecode: { rate, origin: framesPerDay(rate) - 18, markers: [] } }, 5, '1')
  ).join(' ');
  expect(text).toContain('32 MSC GO');
  expect(text).toContain('consecutive LTC');
  expect(text).toContain(rate === '23.976' || rate === '29.97' ? 'skipped' : 'ArtTimeCode labels verified');
});
it('compares inventory only against reviewed routes and complete matching footprints', () => {
  const raw = report(head);
  expect(inspectInventory(show, raw).lines[0].detail).toContain('Review a route');
  const reviewed = { version: 1 as const, routes: [...plan.routes] };
  expect(inspectInventory(show, raw, reviewed).lines[0].issue).toBe(false);
  const mismatch = inspectInventory(
    show,
    report({
      ...head,
      personality: 1,
      personalityLabel: 'Standard',
      personalitySlots: 42,
      softwareLabel: '1.17',
    }),
    reviewed,
  ).lines[0];
  expect(mismatch.issue).toBe(true);
  expect(mismatch.detail).toContain('Studio mode Extended');
  expect(mismatch.detail).toContain('Personality 1 Standard');
  expect(mismatch.detail).toContain('Footprints disagree');
  const rows = inspectInventory(
    show,
    report(
      { ...head, startAddress: 65, footprint: 1 },
      head,
      { ...head, startAddress: 66, footprint: 64 },
      { ...head, universe: 101 },
    ),
    reviewed,
  ).lines;
  expect(rows.map((r) => r.issue)).toEqual([true, true, true, true]);
  expect(rows.map((r) => r.detail.includes('Address conflict'))).toEqual([true, true, false, false]);
  expect(rows[3].detail).toContain('No matching route');
  expect(() => inspectInventory(show, report({ ...head, ip: 'bad' }))).toThrow();
  expect(() => inspectInventory(show, '{"schema":"unrelated"}')).toThrow();
});
it('shows signed RDM sensor values and independently flags exceeded device limits', () => {
  const sensor = {
    number: 0,
    unit: 1,
    prefix: 1,
    description: 'LED engine',
    value: -21,
    normalMin: 0,
    normalMax: null,
    lowest: -32,
    highest: 513,
    sampledAt: '2026-12-15T09:00:00Z',
  };
  const row = { ...head, sensors: 1, readings: [sensor] };
  const read = inspectInventory(show, report(row));
  expect(read.lines[1].detail).toContain('-2.1 °C');
  expect(read.lines[1].detail).toContain('Observed -3.2 °C to 51.3 °C');
  expect(read.lines[1].issue).toBe(true);
  expect(read.lines[1].detail).not.toContain('Normal max');
  const raw = (values: unknown[]) => report({ ...row, readings: values });
  for (const invalid of [
    [sensor, sensor],
    [{ ...sensor, value: 65535 }],
    [{ ...sensor, number: 1 }],
    [{ ...sensor, normalMax: -1 }],
  ])
    expect(() => inspectInventory(show, raw(invalid))).toThrow();
  const unknown = inspectInventory(show, raw([{ ...sensor, unit: 245, prefix: 34, value: 100 }])).lines[1];
  expect(unknown.detail).toContain('100 (prefix 34) unit 245');
  expect(unknown.issue).toBe(false);
});

it('links discovery and RPT identity without treating an omitted endpoint list as empty', () => {
  const device = { role: 'device', footprint: 0, softwareLabel: '1.0.0.11', sensors: 0 };
  const broker = {
    host: 'oa-lab.local', port: 48768, cid: 'A'.repeat(32), uid: 'E574:00000001',
    clients: [device, { ...device, endpoints: [] }, { role: 'controller' }],
  };
  const read = (addresses: string[]) =>
    inspectInventory(show, JSON.stringify({ ...JSON.parse(report()), brokers: [{ ...broker, addresses }] }));
  const { lines, summary } = read([ip]);
  for (const key of [broker.host, ip, broker.uid, broker.cid]) expect(lines[0].detail).toContain(key);
  expect(summary).toContain('2 RPT devices');
  expect(lines[1].detail).toContain('Endpoint list unavailable');
  expect(lines[2].detail).toContain('Firmware 1.0.0.11');
  expect(lines[2].detail).toContain('0 endpoints');
  expect(lines[3].detail).not.toMatch(/endpoint/i);
  expect(() => read(['192.0.2.256'])).toThrow('Invalid inventory address');
});

it('keeps RPT endpoints separate from Art-Net addresses even when their numbers coincide', () => {
  const port = {
    number: 1,
    type: 'physical',
    responders: [
      {
        ...head,
        sensors: 1,
        readings: [{ number: 0, prefix: 3, unit: 2, value: 24600, normalMin: null, normalMax: 25000 }],
      },
    ],
  };
  const review = (...endpoints: unknown[]) =>
    inspectInventory(
      show,
      JSON.stringify({
        ...JSON.parse(report()),
        brokers: [{ port: 8888, host: ip, clients: [{ role: 'device', uid: '7FF0:00000010', endpoints }] }],
      }),
      { version: 1, routes: [...plan.routes] },
    );
  const data = review(port, { number: 2, type: 'virtual' });
  expect(data.summary).toContain('1 downstream');
  expect(data.lines[2].label).toBe('Endpoint 1 · physical');
  expect(data.lines[3].detail).toContain('ch 1–65');
  expect(data.lines[3].detail).not.toContain('Footprint agrees');
  expect(data.lines[4].detail).toContain('24.6 V DC');
  expect(data.lines[5].detail).toContain('Responder list unavailable');
  expect(() => review(port, port)).toThrow();
  expect(() => review({ ...port, number: 64000 })).toThrow();
});

it('reports all MVR breaks including duplicate addresses without expanding symbols or editing the patch', () => {
  const data = zipSync({
    'GeneralSceneDescription.xml': strToU8(
      '<GeneralSceneDescription verMajor="1"><Scene><Fixture name="A"><Addresses><Address>1</Address><Address break="1">2.1</Address><Address break="1">5.1</Address></Addresses></Fixture><Fixture name="B"><Addresses><Address>513</Address></Addresses></Fixture></Scene><AUXData><Fixture/></AUXData></GeneralSceneDescription>',
    ),
  });
  const result = mvrAddresses(show, data);
  expect(result.lines).toHaveLength(4);
  expect(result.lines[0].detail).toContain('U1.1 · Starts at Truss');
  expect(result.lines[1].detail).toContain('Duplicate start');
  expect(result.lines[2].detail).toContain('duplicate break');
  expect(result.lines[3].detail).toContain('U2.1');
});
