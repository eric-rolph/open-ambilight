import { sensorMeasure } from './protocolCheck';

export const maxTrace = 512 * 1024;
const schema = 'open-ambilight/rdm-watch-1';
const integer = (n: unknown, lo: number, hi: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= lo && n <= hi;
const signed = (n: unknown) => integer(n, -32768, 32767);
const label = (n: unknown, max: number) => typeof n === 'string' && n.length <= max && !/[\0-\x1f]/.test(n);
const uid = (n: unknown) => typeof n === 'string' && /^[a-fA-F0-9]{4}:[a-fA-F0-9]{8}$/.test(n);
const ipv4 = (n: unknown) =>
  typeof n === 'string' &&
  n.split('.').length === 4 &&
  n.split('.').every((k) => String(+k) === k && integer(+k, 0, 255));

export type Point = { at: number; value?: number; error?: string; outside?: boolean; recovered?: boolean };
type Sensor = {
  number: number;
  description: string;
  unit: number;
  prefix: number;
  normalMin: number | null;
  normalMax: number | null;
};

export function readWatch(raw: string, following = false) {
  if (raw.length > maxTrace) throw Error('Choose a trace up to 512 KiB.');
  // During a flush, only a newline commits a complete record.
  const full = following ? raw.slice(0, raw.lastIndexOf('\n') + 1) : raw;
  const lines = full.trimEnd().split(/\r?\n/);
  if (!full || lines.length > 362 || lines.some((x) => x.length > 8192))
    throw Error('Invalid sensor trace size.');
  const [header, ...rows] = lines.map((line) => {
    let item;
    try {
      item = JSON.parse(line);
    } catch {
      throw Error('Invalid JSON line in sensor trace.');
    }
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('Invalid sensor record.');
    return item;
  });
  const { target: t, start, interval, samples, simulated } = header;
  if (
    header.schema !== schema ||
    typeof simulated !== 'boolean' ||
    !label(header.run, 32) ||
    !/^[0-9a-f]{32}$/.test(header.run) ||
    !integer(samples, 1, 360) ||
    !integer(start, 0, 4102444800000) ||
    !integer(interval, t?.transport === 'rpt' ? 15 : 5, 300) ||
    !uid(t?.uid) ||
    !integer(t.sensor, 0, 254) ||
    !ipv4(t.node)
  )
    throw Error('Choose an RDM sensor watch JSONL file.');
  const art = t.transport === 'artnet';
  if (
    art
      ? !integer(t.universe, 0, 32767)
      : t.transport !== 'rpt' ||
        !uid(t.deviceUid) ||
        !integer(t.port, 1, 65535) ||
        !label(t.scope, 62) ||
        !t.scope ||
        !integer(t.endpoint, 0, 63999) ||
        (t.endpoint === 0) !== (t.deviceUid === t.uid)
  )
    throw Error('Invalid sensor route.');
  const route = art
    ? 'ArtRdm · ' + t.node + ' / ' + t.universe
    : 'RDMnet · ' +
      t.node +
      ':' +
      t.port +
      ' · ' +
      t.scope +
      ' · ' +
      t.deviceUid +
      ' · Endpoint ' +
      t.endpoint;
  let finished: string | undefined;
  if (rows.at(-1)?.finished !== undefined) {
    const end = rows.pop();
    if (Object.keys(end).length !== 1 || !['complete', 'stopped', 'target changed'].includes(end.finished))
      throw Error('Invalid trace footer.');
    finished = end.finished;
  }
  if (rows.length > samples || (finished === 'complete' && rows.length !== samples))
    throw Error('Sensor trace count mismatch.');
  const points: Point[] = [];
  let sensor: Sensor | undefined,
    last = start;
  for (const row of rows) {
    const { at, value, error, definition: d } = row;
    if (!integer(at, last, start + 864000000) || row.finished !== undefined)
      throw Error('Invalid sensor time or record order.');
    last = at;
    if (error !== undefined) {
      if (value !== undefined || d !== undefined || !label(error, 300) || !error)
        throw Error('Invalid missing sensor reading.');
      points.push({ at, error });
      continue;
    }
    if (d !== undefined) {
      if (
        sensor ||
        d?.number !== t.sensor ||
        !label(d.description, 64) ||
        !integer(d.unit, 0, 255) ||
        !integer(d.prefix, 0, 255) ||
        (d.normalMin !== null && !signed(d.normalMin)) ||
        (d.normalMax !== null && !signed(d.normalMax)) ||
        (d.normalMin !== null && d.normalMax !== null && d.normalMax < d.normalMin)
      )
        throw Error('Invalid or changed sensor definition.');
      sensor = d;
    }
    if (!sensor || !signed(value)) throw Error('Missing sensor definition or invalid reading.');
    const outside =
      (sensor.normalMin !== null && value < sensor.normalMin) ||
      (sensor.normalMax !== null && value > sensor.normalMax);
    points.push({ at, value, outside, recovered: !!points.at(-1)?.error });
  }
  const measure = sensor ? sensorMeasure(sensor.unit, sensor.prefix) : () => '—';
  const limit = (n: number | null | undefined) => (n == null ? 'unknown' : measure(n));
  const limits = sensor
    ? 'Normal min ' + limit(sensor.normalMin) + ' · max ' + limit(sensor.normalMax)
    : 'Waiting for a sensor definition';
  return {
    target: t.uid + ' · Sensor ' + t.sensor,
    route,
    sensor,
    simulated: !!simulated,
    points,
    start: +start,
    interval: +interval,
    samples: +samples,
    finished,
    last,
    measure,
    limits,
    full,
  };
}
export type Trace = ReturnType<typeof readWatch>;
export function watchStatus(trace: Trace, following: boolean, now = Date.now()) {
  const tail = trace.points.at(-1);
  const stale = now - trace.last > (trace.interval + 10) * 1000;
  if (trace.simulated) return 'Simulation';
  if (trace.finished) return 'Saved · ' + trace.finished;
  if (!following) return 'Saved · incomplete';
  if (trace.last > now + 2000) return 'Check clock · timestamp in the future';
  if (stale) return 'Stale · no update';
  if (!tail) return 'Waiting for first reading';
  return tail.error ? 'Missing reading' : 'Following file';
}

export function exampleTrace() {
  const values = [505, 554, 593, 676, 717, 740, null, null, 665, 583, 532, 523];
  const start = Date.now() - 55000;
  return (
    [
      {
        schema,
        start,
        run: '1'.repeat(32),
        simulated: true,
        samples: values.length,
        interval: 5,
        target: { transport: 'artnet', node: '192.0.2.20', universe: 0, uid: '7FF0:00000001', sensor: 0 },
      },
      ...values.map((v, i) => ({
        at: start + i * 5000,
        ...(i
          ? {}
          : {
              definition: {
                number: 0,
                description: 'LED engine',
                unit: 1,
                prefix: 1,
                normalMin: 0,
                normalMax: 700,
              },
            }),
        ...(v === null ? { error: 'No matching ArtRdm response.' } : { value: v }),
      })),
      { finished: 'complete' },
    ]
      .map((x) => JSON.stringify(x))
      .join('\n') + '\n'
  );
}
