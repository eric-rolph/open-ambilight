import type { Show } from './model';
import { consoleSnapshot } from './consoleReview';

export const sessionFormat = 'open-ambilight/console-session-1';
type Row = { kind: string; address: string; value: string; ageMs: number };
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
};

const validCount = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const validText = (s: string) => typeof s === 'string' && s.length <= 512;
const kinds = {
  eos: ['Eos event', 'Eos pending', 'Eos active', 'Cue text', 'Session', 'Version'],
  ma3: ['Executor', 'Button', 'Object fader', 'Fader delta'],
};
const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, ' ').trim();

export function reviewSession(show: Pick<Show, 'cues'>, data: unknown) {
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
  const summary =
    (s.desk === 'eos' ? 'Eos' : 'grandMA3') +
    ' · ' +
    s.source +
    ' · ' +
    status +
    age +
    (query ? ' · ' + s.missed + ' missed · ' + s.sendErrors + ' send errors' : ' · Passive') +
    ' · ' +
    s.ignored +
    ' ignored';
  const lines = s.rows.map((r) => {
    if (r.kind.startsWith('Eos ')) {
      // The monitor bounds strings by Unicode code point. JS counts UTF-16 code units.
      const value = clean(r.value);
      const shortened = value.length > 160;
      const line = consoleSnapshot(show, [{ ...r, value: shortened ? '' : value }]).lines[0];
      if (shortened) return { ...line, detail: value + ' · Check long label manually', issue: true };
      return { ...line, issue: line.issue || expected === 'stale' };
    }
    return {
      label: r.kind + ' · ' + clean(r.address),
      detail: clean(r.value) + ' · ' + (r.ageMs / 1000).toFixed(2) + ' s old at capture',
      issue: expected === 'stale' || r.ageMs >= (r.kind === 'Version' || r.kind === 'Session' ? 10000 : 3000),
    };
  });
  return { summary, lines, simulated: false };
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
      ],
    };
  return {
    ...common,
    mode: 'passive',
    status: 'receiving',
    rttMs: null,
    rows: [
      { kind: 'Executor', address: '/gma3/Page1/Fader201', value: '128/255 · 50.2%', ageMs: 160 },
      { kind: 'Button', address: '/gma3/13.13.1.6.1 · Flash', value: 'Released', ageMs: 200 },
      { kind: 'Object fader', address: '/gma3/13.13.1.6.1 · Master', value: '72.0%', ageMs: 400 },
    ],
  };
}
