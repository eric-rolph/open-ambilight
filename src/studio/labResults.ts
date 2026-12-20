import { clock, esc } from './ui';
import type { Show } from './model';
import type { LabReport } from './rigLab';
import { faultLabels } from './labFaults';
import { accentProblem, accentSummary } from './rigAccents';

export const num = (v: number) => v.toLocaleString('en-US');
export const pct = (n: number) => (n * 100).toFixed(1) + '%';
const ms = (t: number | null) => (t === null ? '—' : clock(t / 1000, true));
const signed = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1);
const cell = (value: unknown) => `<td>${esc(value)}</td>`;
export function table(headers: string[], rows: unknown[][], focus = -1) {
  return `<div class="rl-scroll"><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr ${focus >= 0 ? 'data-cue="' + i + '" tabindex="0" aria-selected="' + (focus === i) + '"' : ''}>${r.map(cell).join('')}</tr>`).join('')}</tbody></table></div>`;
}
export function modeTable(banks: LabReport['banks']) {
  return (
    table(
      ['Mode', 'Units', 'Mapped', 'Held', 'Fixed', 'Off', 'Lux fits'],
      banks.map((b) => [
        b.label,
        b.units,
        num(b.mapped),
        num(b.held * b.units),
        num(b.fixed * b.units),
        num(b.unmapped * b.units),
        b.calibrated,
      ]),
    ) +
    banks
      .filter((b) => b.unmapped)
      .map(
        (b) =>
          `<details><summary>${esc(b.label)} · ${b.unmapped} held off per fixture</summary>${esc(b.examples.join(' · '))}${b.unmapped > b.examples.length ? ' …' : ''}</details>`,
      )
      .join('')
  );
}
export function cueBand(
  show: Pick<Show, 'duration'> & { cues: { time: number; name: string; callNumber?: number; layers?: { colors: string[] }[] }[] },
  focus: number,
  report?: LabReport,
) {
  return `<div class="rl-band">${show.cues
    .map((q, i) => {
      const call = report?.cues[i].call ?? q.callNumber ?? i + 1;
      const c =
        report?.cues[i].swatch ??
        q.layers
          ?.flatMap((l) => l.colors)
          .find((v) => /^#[0-9a-f]{6}$/i.test(v) && parseInt(v.slice(1), 16) > 0x00001f) ??
        '';
      const color = /^#[0-9a-f]{6}$/i.test(c) ? c : '#67728a';
      const w = (100 * ((show.cues[i + 1]?.time ?? show.duration) - q.time)) / show.duration;
      return `<button class="rl-cut" style="width:${w}%;--cut:${color}" aria-pressed="${focus === i}" data-cue="${i}" title="${esc(clock(q.time, true) + ' · ' + q.name)}" aria-label="${esc('Cue ' + call + ' ' + q.name)}"><span>${esc(call)}</span></button>`;
    })
    .join('')}</div>`;
}
function graph(r: LabReport, focus: number) {
  const x = (v: number) => Number(((v * 1000) / r.result.duration).toFixed(2));
  const start = x(r.cues[focus].time),
    width = x(r.cues[focus + 1]?.time ?? r.result.duration) - start;
  const cpuMax = Math.max(35, Math.min(100, r.worst));
  const bands = [
    ['Music', '#bcabff', 'audio', 1],
    ['Light', '#50ebc9', 'level', 1],
    ['Cycle', '#8dbaff', 'cpu', cpuMax],
  ] as const;
  const stroke = bands
    .map(([, color, k, cap], j) => {
      const y = 42 + j * 51,
        dx = 1000 / r.trace.length;
      const pts = r.trace
        .map((t, i) => [(i * dx).toFixed(1), (y - Math.min(1, t[k] / cap) * 37).toFixed(1)].join(','))
        .join(' ');
      return `<path d="M0 ${y} H1000" stroke="#313443"/><polygon points="0,${y} ${pts} 1000,${y}" fill="${color}" fill-opacity=".12"/><polyline points="${pts}" stroke="${color}" fill="none" stroke-width="1.35" vector-effect="non-scaling-stroke"/>`;
    })
    .join('');
  const y = 144 - (25 / cpuMax) * 37;
  const fault = r.trace
    .map((t, i) =>
      t.disturbance
        ? `<rect x="${(1000 * i) / r.trace.length}" y="153" width="${Math.max(3, 1000 / r.trace.length)}" height="13" fill="#ffae65"/>`
        : '',
    )
    .join('');
  return `<div class="rl-plot"><div class="rl-axis">${bands.map(([title, c]) => `<span style="color:${c}">${title}</span>`).join('')}<span>Faults</span></div>
 <div>${cueBand({ duration: r.result.duration, cues: r.cues }, focus, r)}<svg id="rl-svg" viewBox="0 0 1000 171" preserveAspectRatio="none" role="img" aria-label="Peak signal, mean fixture level, cycle time and receiver errors. Dashed line at 25 milliseconds.">
 <rect x="${start}" width="${width}" height="171" fill="#d3c7ff" opacity=".09"/>
 ${r.cues.map((c) => `<path d="M${x(c.time)} 0v171" stroke="#ffffff13"/>`).join('')}
 ${stroke}<path d="M0 ${y} H1000" stroke="#ef9d67" stroke-dasharray="6 5"/>${fault}
 </svg><div class="rl-scale">${[0, 0.25, 0.5, 0.75, 1].map((f) => `<span>${clock(f * r.result.duration)}</span>`).join('')}</div></div></div>`;
}

export const tabs = {
  cues: 'Cue trace',
  timing: 'Timing',
  music: 'Music',
  faults: 'Faults',
  gear: 'Equipment',
  bench: 'Evidence',
};
export type LabTab = keyof typeof tabs;
export function inspect(r: LabReport, tab: LabTab, index: number) {
  const c = r.cues[index];
  const result = r.result;
  if (tab === 'cues')
    return (
      graph(r, index) +
      `<div class="rl-line"><strong>${c.call} · ${esc(c.name)}</strong><span>${clock(c.time, true)}</span><span>First 100 ms · ${pct(c.first100)}</span><span>Peak · ${ms(c.peakMs < 0 ? null : c.peakMs)}</span><button id="rl-inspect" class="rl-link" ${c.frames ? '' : 'disabled'}>${c.exceeded} over 25 ms · Inspect timing</button></div>` +
      table(
        ['Cue', 'First frame', 'Drift', 'Mean', 'Peak', 'Lit', 'Slowest cycle'],
        r.cues.map((q) => [
          q.call + ' · ' + q.name,
          q.frames ? ms(q.firstMs) : 'Missing',
          q.frames ? q.lateMs + ' ms' : '—',
          pct(q.mean),
          pct(q.peak),
          q.lit,
          q.maxMs.toFixed(2) + ' ms',
        ]),
        index,
      ) +
      `<small>Peaks per bin · Dashed 25 ms budget · Orange marks show decoded differences. Select a cue to inspect it. Timing includes rendering, encoding, decoding and verification.</small>`
    );
  if (tab === 'music')
    return (
      `<h3>Musical transitions</h3>` +
      (r.music.length
        ? `<p>${r.markerSource} markers · Mean fixture output 175 ms before and 200 ms after each event. Intensity is only one aspect of a musical choice.</p>` +
          table(
            ['At', 'Event', 'Cue', 'Slip', 'Before', 'After', 'Change', 'Review'],
            r.music.map((m) => [
              clock(m.time, true),
              m.scene,
              r.cues[m.cue - 1].call,
              m.slipMs + ' ms',
              pct(m.prior),
              pct(m.following),
              signed(m.difference * 100) + ' pp',
              m.issue || '—',
            ]),
          ) +
          r.music
            .map(
              (m) =>
                `<p><button class="rl-link" data-cue="${m.cue - 1}">Cue ${r.cues[m.cue - 1].call}</button> ${esc(m.reason)}</p>`,
            )
            .join('')
        : '<p>No independent recording markers for this show. The table compares the playback signal with each cue. A clock alone cannot measure musical impact.</p>' +
          table(
            ['Cue', 'Mean audio', 'Kick peak', 'First 100 ms', 'Mean light'],
            r.cues.map((q, i) => [q.name, pct(q.music), pct(q.attack), pct(q.first100), pct(q.mean)]),
            index,
          ))
    );
  if (tab === 'faults')
    return (
      `<h3>Independent receivers</h3><p>Each fault runs in isolation. Rejoin checks the first healthy frame after the interruption. Times are show positions.</p>` +
      (r.failures.length
        ? r.failures
            .map(
              (
                f,
              ) => `<details open><summary>${faultLabels[f.fault.kind]} · ${esc(f.target)} · ${!f.triggered ? 'No motion' : !f.affected ? 'No observed change' : f.affected + ' of ' + f.exposed + ' affected'}</summary>${f.triggered ? `<p>Injected at ${ms(f.fault.start * 25)} for ${f.fault.duration * 25} ms · ${f.failureFrames} changed frames · Rejoin ${ms(f.rejoinedMs)} · RGB level difference up to ${pct(f.worstLevel)}</p>` : ''}
 ${f.accents.length ? '<p>Changed control samples · ' + f.accents.map(a => esc(a.control) + ' × ' + num(a.samples)).join(' · ') + '</p>' : ''}
 ${
   f.impacts.length
     ? table(
         ['Event', 'Cue', 'Frames hit', 'Clean lift', 'With fault'],
         f.impacts.map((m) => [
           m.scene,
           r.cues[m.cue - 1].call,
           m.frames,
           signed(100 * m.healthy) + ' pp',
           signed(100 * m.received) + ' pp',
         ]),
       )
     : ''
 }${
   f.examples.length
     ? table(
         ['Fixture', 'First difference', 'RGB error', 'Aim error', ...(f.accents.length ? ['Controls'] : [])],
         f.examples.map((e) => [e.fixture, ms(e.firstMs), e.peakColorError, e.aimError.toFixed(2) + '°',
           ...(f.accents.length ? [e.accents.join(', ') || '—'] : [])]),
       )
     : ''
 }</details>`,
            )
            .join('')
        : '<p>Clean run. Select a fault to test a receiver.</p>') +
      `<p>Separate 75 ms hold at cue changes · ${num(result.staleSlotSamples)} stale slot samples.</p>`
    );
  if (tab === 'gear') {
    const issues = result.mismatches.flatMap(m => m.accent
      ? ['<li><strong>' + esc(m.name) + '</strong> · ' + esc(accentProblem(m.universe, m.accent)) + '</li>']
      : []);
    return (
      (issues.length
        ? '<section class="rl-warn rl-issues"><h3>Check shutter, tube and spin</h3><ul>' + issues.join('') + '</ul></section>'
        : '') +
      `<h3>Patch coverage</h3>${r.unused ? `<p>${num(r.unused)} slots stay off in these profiles. Expand a mode below to see which functions are unavailable. Held slots keep their preset. Fixed slots include shutter gates.</p>` : ''}${modeTable(r.banks)}
 <p>Blackouts under light · ${result.blackoutsUnderLight} of ${r.cues.length} cues. ${result.darkErrors} residual light readings, ${result.positionErrors} position errors, ${result.opticalByteErrors + result.opticalLevelErrors} optical errors.</p>` +
      (result.accents.samples ? '<p>' + esc(accentSummary(result.accents)) + '</p>' : '') +
      (result.mismatches.length
        ? table(
            ['Fixture', 'First mismatch', 'RGB error', 'Aim error'],
            result.mismatches.map((m) => [
              m.name,
              clock(m.firstMismatch, true),
              m.maxColorError,
              m.maxAngleError,
            ]),
          )
        : '') +
      `<details><summary>Fixture response · ${r.units.length} patched</summary>${table(
        ['Fixture', 'Address', 'First light', 'Peak', 'Max axis step'],
        r.units.map((u) => [
          u.number + ' · ' + u.name,
          'U' + u.spans[0]?.u + '.' + u.spans[0]?.start,
          u.enabled ? (u.first >= 0 ? ms(u.first) : 'Dark') : 'Disabled',
          pct(u.peak),
          u.maxStep.toFixed(2) + '°',
        ]),
      )}</details>
 <details><summary>Independent factory tests · ${num(r.vectorTests.reduce((s, t) => s + t.checks, 0))} slot comparisons</summary>${table(
   ['Mode', 'Checks', 'Differences'],
   r.vectorTests.map((t) => [t.label, t.checks, t.mismatches.length]),
 )}</details>
 <details><summary>Universe activity</summary>${table(
   ['Universe', 'Changing slots'],
   r.changes.map((t) => [t.universe, t.changing]),
 )}</details>` +
      (r.lux.length
        ? '<h3>Rivale S Stage reference · 20 m on axis</h3>' +
          table(
            ['Zoom', 'Reference model', 'Calculated'],
            r.lux.map((l) => [l.zoom + '°', l.expected + ' lx', l.result?.toFixed(2) + ' lx']),
          ) +
          '<p>Model regression only. The published reference is opt-in for each fixture.</p>'
        : '')
    );
  }
  const e = r.evidence,
    m = r.meter;
  return (
    '<h3>Recorded packets</h3>' +
    (e
      ? `<p>${esc(e.protocol)} · ${num(e.compared)} bytes compared · ${num(e.mismatched)} differences · ${e.missing} missing frames · ${e.gaps} sequence gaps · ${e.unresolved} unresolved · ${e.outside} outside show · ${e.invalid} invalid</p>` +
        (e.samples.length
          ? table(
              ['Time', 'Fixture', 'Address', 'Expected', 'Received'],
              e.samples.map((s) => [
                ms(25 * s.tick),
                s.fixture,
                'U' + s.universe + '.' + s.channel,
                s.expected,
                s.observed,
              ]),
            )
          : '') +
        table(
          ['U', 'Frames', 'Missing', 'Short', 'Duplicate', 'Ambiguous', 'Skew'],
          e.ports.map((p) => [
            p.universe,
            p.seen,
            p.missing,
            p.short,
            p.duplicates,
            p.ambiguous,
            p.maxSkewMs.toFixed(2) + ' ms',
          ]),
        ) +
        `<p>${esc(e.scope)}</p>`
      : '<p>Attach a capture before running to compare incoming DMX samples. No packet evidence loaded.</p>') +
    '<h3>Meter readings</h3>' +
    (m
      ? table(
          ['Fixture', 'Zoom', 'Throw', 'Model', 'Observed', 'Error', 'Result'],
          m.samples.map((s) => [
            s.name,
            s.zoomDeg + '°',
            s.throwM + ' m',
            s.expected.toFixed(1) + ' lx',
            s.measured + ' lx',
            s.percentError.toFixed(2) + '%',
            s.pass ? 'Within tolerance' : 'Review',
          ]),
        ) + `<p>${esc(m.scope)}</p>`
      : '<p>Attach readings for a fixture with an active photometric fit. No measured readings loaded.</p>')
  );
}
