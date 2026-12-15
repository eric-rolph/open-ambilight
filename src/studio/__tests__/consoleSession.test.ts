import { it, expect } from 'vitest';
import { createShow } from '../presets';
import { reviewSession, sampleSession } from '../consoleSession';

it('checks Eos labels against the open show without changing playback', () => {
  const show = createShow('strip120');
  show.cues[0].name = 'Lake';
  const original = structuredClone(show);
  const snapshot = sampleSession(show, 'eos');
  const report = reviewSession(show, snapshot);
  expect(report.summary).toContain('Ping reply · 6 ms');
  expect(report.lines[0].detail).toContain('Studio label #1');
  expect(show).toEqual(original);
  const long = { ...snapshot.rows[0], value: 'fire · ' + '🌙'.repeat(128) };
  expect(reviewSession(show, { ...snapshot, rows: [long] }).lines[0].issue).toBe(true);
  show.cues[1].name = 'Lake';
  expect(reviewSession(show, snapshot).lines[0].detail).toContain('Ambiguous label');
  expect(
    reviewSession(show, { ...snapshot, status: 'stale', ageMs: 3600, rttMs: null }).lines.every(
      (r) => r.issue,
    ),
  ).toBe(true);
});

it('requires consistent transport status and prevents stale snapshots claiming fresh replies', () => {
  const show = createShow('strip120');
  const data = sampleSession(show, 'ma3');
  const report = reviewSession(show, data);
  expect(report.summary).toContain('Passive');
  expect(report.lines[0].detail).toContain('128/255');
  expect(reviewSession(show, { ...data, ageMs: 10000, status: 'silent', rows: [] }).summary).toContain(
    'No recent feedback',
  );
  for (const patch of [
    { rows: Array(65).fill(data.rows[0]) },
    { rows: [{ ...data.rows[0], value: 42 }] },
    { status: 'responding' },
    { mode: 'query' },
    { rttMs: 1 },
    { ageMs: 3300 },
    { ageMs: 10001, status: 'silent' },
    { source: 'localhost' },
  ])
    expect(() => reviewSession(show, { ...data, ...patch })).toThrow();
});
