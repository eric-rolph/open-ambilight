import type { Show } from './model';
import { consoleSnapshot, deskKinds } from './consoleReview';
import { buildPatch } from './patch';

export const sessionFormat = 'open-ambilight/console-session-1';
type Row = { kind: string; address: string; value: string; ageMs: number };
type PatchTarget = { channel: number; part: number };
type PatchReading = PatchTarget & {
  ageMs: number;
  index: number;
  uid: string;
  label: string;
  manufacturer: string;
  model: string;
  start: number;
  intensity: number;
  end: number | null;
  partCount: number;
  position?: { xyz: number[]; orientation: number[]; fpe: number };
  beam?: {
    angle: number;
    color: string;
    shutters: number[];
    gobo: string;
    name: string;
    rotation: number;
    hidden: boolean;
  };
};
type Snapshot = {
  schema: string;
  desk: 'eos' | 'ma3';
  mode: 'query' | 'passive';
  status: 'waiting' | 'stale' | 'silent' | 'responding' | 'receiving';
  source: string;
  ageMs: number | null;
  rttMs: number | null;
  missed: number;
  ignored: number;
  sendErrors: number;
  rows: Row[];
  patch?: PatchReading;
  stream?: {
    framing: 'length' | 'slip';
    state: 'connecting' | 'connected' | 'retrying' | 'stopped';
    port: number;
    connection: number;
    failures: number;
    watchFocus: boolean;
    watchPatch?: PatchTarget;
  };
};

const validCount = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const validText = (s: string) => typeof s === 'string' && s.length <= 512;
const metadata = ['Session', 'Version'];
const kinds = { eos: [...deskKinds.eos, ...metadata], ma3: deskKinds.ma3 };
const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, ' ').trim();

const validTarget = (p: PatchTarget) =>
  p && validCount(p.channel) && p.channel >= 1 && p.channel <= 999999 && validCount(p.part) && p.part <= 9999;
const absolute = (n: number) => validCount(n) && n <= 16777216;
const dmx = (n: number) => (n ? 'U' + Math.ceil(n / 512) + '.' + (1 + ((n - 1) % 512)) : 'unassigned');
const vector = (a: number[], n: number) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
const rounded = (n: number) => +n.toFixed(3);

function patchDetails(s: Snapshot, fixtures: Show['fixtures'] | undefined) {
  const t = s.stream?.watchPatch;
  const p = s.patch;
  if (t !== undefined && !validTarget(t)) throw Error('Invalid Eos patch target.');
  if (p === undefined) return [];
  if (
    !p ||
    !t ||
    !['responding', 'stale'].includes(s.status) ||
    !validCount(p.ageMs) ||
    p.channel !== t.channel ||
    p.part !== t.part ||
    !Number.isSafeInteger(p.index) ||
    p.index < -1 ||
    !validText(p.uid) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(p.uid) ||
    ![p.label, p.manufacturer, p.model].every(validText) ||
    !absolute(p.start) ||
    !absolute(p.intensity) ||
    !validCount(p.partCount) ||
    p.partCount > 9999 ||
    (p.end !== null && (!absolute(p.end) || p.end < p.start || Boolean(p.end) !== Boolean(p.start)))
  )
    throw Error('Invalid Eos patch reading.');
  const age = ' · ' + (p.ageMs / 1000).toFixed(2) + ' s old at capture';
  const issue = s.status === 'stale' || p.ageMs >= 5000;
  const lines = [
    {
      label:
        'Eos patch · Channel ' + p.channel + ' part ' + p.part + ' · ' + (clean(p.label) || 'Unlabelled'),
      detail:
        [clean(p.manufacturer), clean(p.model), p.partCount + (p.partCount === 1 ? ' part' : ' parts')]
          .filter(Boolean)
          .join(' · ') + age,
      issue,
    },
  ];
  const range = dmx(p.start) + (p.end === null ? ' · End unknown' : p.end ? ' – ' + dmx(p.end) : '');
  let review = !p.start || !p.end;
  let comparison = '';
  if (fixtures && p.start) {
    // A shared address is only a candidate. Never link by label, UID or Eos channel number.
    const matches = fixtures.filter((f) => (f.dmxUniverse - 1) * 512 + f.dmxChannel === p.start);
    comparison = matches.length ? 'Ambiguous Studio start' : 'No Studio fixture at this start';
    review ||= matches.length !== 1;
    if (matches.length === 1) {
      const local = buildPatch(matches).rows[0];
      const end = (local.endUniverse - 1) * 512 + local.endChannel;
      const same = !local.errors.length && end === p.end && local.channels === end - p.start + 1;
      review ||= !same;
      comparison =
        'Studio candidate · ' +
        clean(matches[0].name) +
        (local.errors.length
          ? ' · Invalid patch'
          : same
            ? ' · Same span'
            : ' · Check span ending ' + dmx(end));
    }
  }
  lines.push({
    label: 'DMX ' + range + ' · Intensity ' + dmx(p.intensity),
    detail: comparison ? comparison + ' · Before routing only' : 'Desk addresses only',
    issue: issue || review,
  });
  const a = p.position;
  if (a !== undefined) {
    if (!a || !vector(a.xyz, 3) || !vector(a.orientation, 3) || !Number.isSafeInteger(a.fpe))
      throw Error('Invalid Augment3d position.');
    lines.push({
      label: 'Augment3d · XYZ ' + a.xyz.map(rounded).join(', '),
      detail: 'Orientation ' + a.orientation.map(rounded).join(', ') + ' · FPE ' + a.fpe + age,
      issue,
    });
  }
  const b = p.beam;
  if (b !== undefined) {
    if (
      !b ||
      ![b.angle, b.rotation].every(Number.isFinite) ||
      ![b.color, b.gobo, b.name].every(validText) ||
      typeof b.hidden !== 'boolean' ||
      !Array.isArray(b.shutters) ||
      b.shutters.length > 32 ||
      b.shutters.length % 2 ||
      !b.shutters.every(Number.isFinite)
    )
      throw Error('Invalid Augment3d beam.');
    lines.push({
      label: 'Augment3d · Beam ' + rounded(b.angle) + '°' + (b.hidden ? ' · Hidden' : ''),
      detail:
        [
          clean(b.color),
          b.shutters.length === 2 ? '1 shutter' : b.shutters.length / 2 + ' shutters',
          clean(b.gobo),
          clean(b.name),
          'Rotation ' + rounded(b.rotation) + '°',
        ]
          .filter(Boolean)
          .join(' · ') + age,
      issue,
    });
  }
  return lines;
}

export function reviewSession(show: Pick<Show, 'cues'> & Partial<Pick<Show, 'fixtures'>>, data: unknown) {
  const s = data as Snapshot;
  if (
    !s ||
    s.schema !== sessionFormat ||
    !['ma3', 'eos'].includes(s.desk) ||
    !['passive', 'query'].includes(s.mode) ||
    (s.desk === 'ma3' && s.mode === 'query') ||
    !validText(s.source) ||
    !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(s.source) ||
    s.source.split('.').some((n) => Number(n) > 255) ||
    ![s.ignored, s.missed, s.sendErrors].every(validCount) ||
    !(s.ageMs === null || validCount(s.ageMs)) ||
    !Array.isArray(s.rows) ||
    s.rows.length > 64 ||
    !s.rows.every(
      (r) =>
        r &&
        kinds[s.desk].includes(r.kind) &&
        validText(r.address) &&
        validText(r.value) &&
        validCount(r.ageMs),
    )
  )
    throw Error('Invalid console feedback snapshot.');
  const query = s.mode === 'query';
  const tcp = s.stream;
  if (
    tcp !== undefined &&
    (!tcp ||
      !query ||
      !['length', 'slip'].includes(tcp.framing) ||
      !['connecting', 'connected', 'retrying', 'stopped'].includes(tcp.state) ||
      ![tcp.port, tcp.connection, tcp.failures].every(validCount) ||
      tcp.port < 1 ||
      tcp.port > 65535 ||
      typeof tcp.watchFocus !== 'boolean' ||
      (tcp.state === 'connected' ? tcp.connection === 0 : s.status !== 'waiting'))
  )
    throw Error('Inconsistent Eos TCP session.');
  const expected =
    s.ageMs === null
      ? 'waiting'
      : s.ageMs >= 10000
        ? 'silent'
        : s.ageMs >= 3000
          ? 'stale'
          : query
            ? 'responding'
            : 'receiving';
  if (
    s.status !== expected ||
    (expected === 'responding' ? !validCount(s.rttMs) : s.rttMs !== null) ||
    ((expected === 'waiting' || expected === 'silent') && s.rows.length)
  )
    throw Error('Inconsistent console feedback status.');
  const age =
    s.ageMs === null
      ? ''
      : ' · ' + (s.ageMs / 1000).toFixed(1) + ' s since last ' + (query ? 'echo' : 'message');
  const status = {
    responding: 'Ping reply · ' + s.rttMs + ' ms round trip',
    receiving: 'Receiving OSC',
    stale: query ? 'Late ping' : 'Quiet desk',
    silent: query ? 'No recent ping reply' : 'No recent feedback',
    waiting: query ? 'Waiting for ping reply' : 'Waiting for feedback',
  }[s.status];
  const transport = tcp
    ? ' · OSC TCP ' +
      (tcp.framing === 'slip' ? '1.1 SLIP' : '1.0 length') +
      ' · Port ' +
      tcp.port +
      ' · ' +
      tcp.state +
      ' · Link #' +
      tcp.connection +
      ' · ' +
      tcp.failures +
      ' link failures' +
      (tcp.watchFocus ? ' · Pan/tilt watch enabled' : '')
    : ' · OSC UDP';
  const summary =
    (s.desk === 'eos' ? 'Eos' : 'grandMA3') +
    ' · ' +
    s.source +
    transport +
    ' · ' +
    (tcp && tcp.state !== 'connected' ? 'No link' : status) +
    age +
    (query
      ? ' · ' + s.missed + ' missed' + (tcp ? '' : ' · ' + s.sendErrors + ' send errors')
      : ' · Passive') +
    ' · ' +
    s.ignored +
    ' ignored';
  const lines = s.rows.map((r) => {
    if (!metadata.includes(r.kind)) {
      const line = consoleSnapshot(show, [r]).lines[0];
      return { ...line, issue: line.issue || expected === 'stale' };
    }
    return {
      label: r.kind + ' · ' + clean(r.address),
      detail: clean(r.value) + ' · ' + (r.ageMs / 1000).toFixed(2) + ' s old at capture',
      issue: expected === 'stale' || r.ageMs >= 10000,
    };
  });
  lines.push(...patchDetails(s, show.fixtures));
  const waiting =
    tcp?.watchPatch && !s.patch
      ? ' · Awaiting patch ' + tcp.watchPatch.channel + ' part ' + tcp.watchPatch.part
      : '';
  return { summary: summary + waiting, lines, simulated: false };
}

export function sampleSession(show: Pick<Show, 'cues'>, desk: Snapshot['desk']): Snapshot {
  const common = {
    schema: sessionFormat,
    desk,
    source: '192.0.2.8',
    ageMs: 160,
    missed: 0,
    ignored: 0,
    sendErrors: 0,
  };
  if (desk === 'eos')
    return {
      ...common,
      mode: 'query',
      stream: {
        framing: 'length',
        port: 3032,
        state: 'connected',
        connection: 1,
        failures: 0,
        watchFocus: true,
      },
      status: 'responding',
      rttMs: 6,
      rows: [
        {
          kind: 'Eos event',
          address: '1/1',
          value: 'fire · ' + (show.cues[0]?.name || 'Start').slice(0, 120),
          ageMs: 250,
        },
        { kind: 'Eos active', address: '1/1', value: '64.0%', ageMs: 240 },
        { kind: 'Eos pending', address: '1/2', value: 'Pending', ageMs: 238 },
        { kind: 'Channel', address: '17', value: '[75] Example wash', ageMs: 150 },
        { kind: 'Parameter', address: 'pan', value: '-20 · range -270 to 270', ageMs: 120 },
        { kind: 'Parameter', address: 'tilt', value: '34 · range -120 to 120', ageMs: 110 },
      ],
    };
  return {
    ...common,
    mode: 'passive',
    status: 'receiving',
    rttMs: null,
    rows: [
      { kind: 'Executor', address: '/gma3/Page1/Fader201', value: '128/255 · 50.2%', ageMs: 160 },
      {
        kind: 'Button',
        address: '/gma3/13.13.1.6.1 · Flash',
        value: 'Released · Skyline 7 Dusk',
        ageMs: 200,
      },
      { kind: 'Object fader', address: '/gma3/13.13.1.6.1 · Master', value: '72.0%', ageMs: 400 },
    ],
  };
}

type ObserverOptions = {
  transport: string;
  source: string;
  bind: string;
  port: string;
  focus: boolean;
  prefix: string;
  faderRange: string;
  patch?: { channel: string; part: string };
};

function monitorIp(text: string) {
  if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(text)) return false;
  const parts = text.split('.').map(Number);
  return parts[0] > 0 && parts[0] < 224 && parts.every((n) => n <= 255);
}

/** Local preview only. The helper accepts numeric addresses, never command fragments. */
export function observerCommand(opts: ObserverOptions) {
  const { transport, source, bind, port, focus, prefix, faderRange } = opts;
  const tcp = transport === 'length' || transport === 'slip';
  const ma = transport === 'ma3';
  if (!tcp && !ma && transport !== 'udp') throw Error('Choose a console transport.');
  if (!monitorIp(source) || !monitorIp(bind))
    throw Error('Enter a single IPv4 address for the desk and local interface.');
  if (source.startsWith('127.') !== bind.startsWith('127.'))
    throw Error('Use two loopback addresses for a local desk or two network addresses for a remote desk.');
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw Error('Choose a port from 1 through 65535.');
  if (focus && !tcp) throw Error('Pan and tilt monitoring requires Eos OSC TCP.');
  const args = [
    'python scripts/console_session.py',
    '--desk',
    ma ? 'ma3' : 'eos',
    '--source',
    source,
    '--interface',
    bind,
    tcp ? '--eos-tcp' : '--listen',
    port,
  ];
  if (tcp) args.push('--framing', transport);
  if (focus) args.push('--watch-focus');
  if (opts.patch) {
    const { channel, part } = opts.patch;
    if (!tcp || !/^[1-9]\d{0,5}$/.test(channel) || !/^(0|[1-9]\d{0,3})$/.test(part))
      throw Error('For Eos TCP choose channel 1–999999 and part 0–9999.');
    args.push('--patch', channel, part);
  }
  if (ma) {
    if (prefix && !/^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,47}$/.test(prefix))
      throw Error('Use a short prefix with letters, numbers, dots, underscores or internal hyphens.');
    if (faderRange && (!/^[1-9]\d{0,9}$/.test(faderRange) || Number(faderRange) > 2147483647))
      throw Error('Enter a positive integer fader range or leave the field empty.');
    if (prefix) args.push('--prefix', prefix);
    if (faderRange) args.push('--fader-range', faderRange);
  }
  return args.join(' ');
}
