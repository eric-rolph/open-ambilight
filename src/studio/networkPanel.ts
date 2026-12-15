import { dialog, download, esc, icon } from './ui';
import { routeLabels, type PatchedPort } from './routePatch';
import type { RoutePlan } from './dmxRoutes';
import { CAPTURE_BYTES, readLightingCapture, type LightingCapture } from './lightingCapture';
import {
  compareDestinations,
  drillAt,
  drillPhases,
  phaseNames,
  phaseTimes,
  type Drill,
} from './networkRehearsal';
import './networkPanel.css';

function table(label: string, headings: string[], rows: (number | string)[][]) {
  return `<div class="nr-table" tabindex="0" role="region" aria-label="${esc(label)}"><table>
    <thead><tr>${headings.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
    ${rows
      .slice(0, 150)
      .map((row) => `<tr>${row.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`)
      .join('')}
    </tbody></table></div>${rows.length > 150 ? `<p>Showing 150 of ${rows.length}. Download the full report for every row.</p>` : ''}`;
}
const fixed = (ms: number) => (ms / 1000).toFixed(2) + ' s';
const elapsed = (ms: number) => (ms < 1000 ? ms.toFixed(1) + ' ms' : fixed(ms));
const count = (n: number, label: string) => n.toLocaleString() + ' ' + label + (n === 1 ? '' : 's');
function observations(c: LightingCapture) {
  const sync = c.streams.reduce((n, s) => n + s.unresolved, 0);
  const discontinuities = c.streams.reduce((n, s) => n + s.discontinuities, 0);
  return `<p>${elapsed(c.duration)} · ${count(c.packets, 'packet')} · ${c.artSync} ArtSync · ${c.sacnSync} sACN sync · ${c.preview} preview · ${c.ignored} unrelated or skipped</p>
    ${c.invalid || c.unsupported || c.outOfOrder ? `<p class="nr-alert">${c.invalid} malformed · ${c.unsupported} unsupported · ${c.outOfOrder} out of timestamp order. Check the capture filter and timing.</p>` : ''}
    ${sync || discontinuities ? `<p class="nr-alert">${sync} sync requests without a matching pulse before the next frame or file end · ${discontinuities} sequence discontinuities. Check the capture boundaries and packet order.</p>` : ''}
    ${
      c.nodes.length
        ? `<h4>ArtPollReply · ${count(c.nodes.length, 'response')} by node and bind index</h4>${table(
            'Node feedback',
            ['Node', 'IPv4 / bind', 'Port status', 'Last report', 'At'],
            c.nodes.map((node) => [
              node.name,
              node.ip + ' / ' + node.bind,
              node.ports
                .map(
                  (p) =>
                    (p.sacn ? 'sACN port ' : 'Art-Net ') +
                    p.address +
                    (p.transmitting ? ' active' : ' idle') +
                    (p.merging ? ' · merge' : '') +
                    (p.short ? ' · short reported' : ''),
                )
                .join(', ') || 'No outputs listed',
              node.report || '—',
              elapsed(node.at),
            ]),
          )}`
        : ''
    }
    ${
      c.discovery.length
        ? `<h4>sACN discovery · ${count(c.discovery.length, 'page')}</h4>${table(
            'Discovered universes',
            ['Source', 'From', 'Page', 'Universes advertised'],
            c.discovery.map((p) => [
              p.name,
              p.from,
              p.page + 1 + ' / ' + (p.lastPage + 1),
              p.universes.slice(0, 16).join(', ') + (p.universes.length > 16 ? ' …' : ''),
            ]),
          )}`
        : ''
    }
    ${
      c.streams.length
        ? `<h4>Captured data · ${count(c.streams.length, 'stream')}</h4>${table(
            'Recorded streams',
            ['Source', 'Destination', 'Output', 'Priority', 'Frames', 'Max gap', 'Sync', 'End state'],
            c.streams.map((s) => [
              s.name === s.from ? s.from : s.name + ' · ' + s.from,
              s.to,
              routeLabels[s.protocol] + ' ' + s.universe,
              s.priority ?? '—',
              s.packets,
              s.packets > 1 ? elapsed(s.maxGap) : '—',
              s.protocol === 'sacn'
                ? s.sync
                  ? 'U' +
                    s.sync +
                    (s.forced ? ' forced' : '') +
                    ' · ' +
                    s.unresolved +
                    ' unpaired' +
                    (s.syncLast === undefined ? '' : ' · max wait ' + elapsed(s.syncMaxDelay))
                  : 'Free'
                : s.syncLast === undefined
                  ? '—'
                  : 'Pulse seen',
              s.terminated ? 'Terminated' : s.stale ? 'Timed out' : 'Last ' + elapsed(s.last),
            ]),
          )}`
        : ''
    }
    ${!c.nodes.length && !c.streams.length && !c.discovery.length ? '<p class="nr-alert">No decoded discovery or level data. Check the capture type and UDP destination ports.</p>' : ''}`;
}

export function networkPanel(root: HTMLElement, ports: PatchedPort[], plan?: RoutePlan) {
  const host = document.createElement('div');
  host.id = 'nr';
  host.innerHTML = `<div class="nr-bar"><button id="nr-back" type="button" class="box">${icon('ArrowLeft', 14)} Routes</button>
    <h3 id="nr-title" tabindex="-1">Network rehearsal</h3><span class="nr-off">Offline</span>
    <button id="nr-report" type="button" class="box">${icon('Download', 14)} Report JSON</button></div>
    <div class="nr-card">
      <h4>sACN source loss</h4>
      <p>Two simulated senders share one universe. The fault starts at 2 s. Both senders resume at 6.5 s.</p>
      <div class="nr-fields">
      <label>Primary priority<input id="nr-priority-a" type="number" min="0" max="200" step="1" value="100"></label>
      <label>Standby priority<input id="nr-priority-b" type="number" min="0" max="200" step="1" value="90"></label>
      <label>Incident<select id="nr-incident"><option value="loss">Primary stops sending</option><option value="stop">Primary terminates stream</option><option value="both">Both sources lost</option></select></label>
      </div>
      <div id="nr-plot" aria-label="Rehearsal phases"></div>
      <input type="range" id="nr-time" min="0" max="8000" step="50" value="5000" aria-label="Rehearsal time in milliseconds">
      <div class="nr-ticks">${phaseTimes.map((t) => `<button type="button" data-nr-time="${t}" style="left:${t / 80}%">${t / 1000} s</button>`).join('')}</div>
      <div id="nr-summary" role="status"></div>
      <p>Universe priority only. An abrupt loss keeps the primary eligible for 2.5 s. Ties need receiver merge review. This drill never changes a sender, route or playback.</p>
    </div>
    <div class="nr-card">
      <div class="nr-bar"><h4>Capture review</h4>
        <button id="nr-clear" type="button" hidden>Clear</button>
        <button id="nr-load" type="button" class="primary">${icon('Upload', 14)} Open capture</button>
        <input id="nr-file" type="file" accept=".pcap,.pcapng,.cap" hidden>
      </div>
      <p>Review discovery, node reports, priority and synchronization from a local PCAP or PCAPNG file. Ethernet or raw IPv4 · 16 MiB maximum. Nothing is sent or saved automatically.</p>
      <p id="nr-error" role="alert" hidden class="nr-alert"></p>
      <div id="nr-results"></div>
    </div>
    <div class="nr-card"><h4>Patch coverage</h4><div id="nr-coverage"></div></div>`;
  const top = dialog.scrollTop;
  root.style.display = 'none';
  root.after(host);
  dialog.scrollTop = 0;
  const field = <T extends HTMLElement = HTMLElement>(key: string) => host.querySelector<T>('#nr-' + key)!;
  field('title').focus({ preventScroll: true });
  const close = () => host.remove();
  dialog.addEventListener('close', close, { once: true });
  field('back').onclick = () => {
    dialog.removeEventListener('close', close);
    close();
    root.style.display = '';
    dialog.scrollTop = top;
    root.querySelector<HTMLElement>('[data-router=rehearse]')?.focus({ preventScroll: true });
  };
  const input = (key: string) => field<HTMLInputElement>(key);
  const time = input('time'),
    report = field<HTMLButtonElement>('report'),
    plot = field('plot'),
    summary = field('summary');
  const drill = (): Drill => ({
    primary: input('priority-a').valueAsNumber,
    standby: input('priority-b').valueAsNumber,
    incident: input('incident').value as Drill['incident'],
  });
  function drawDrill() {
    const settings = drill(),
      ms = time.valueAsNumber;
    try {
      const state = drillAt(settings, ms);
      plot.innerHTML = drillPhases(settings)
        .map(
          (p) =>
            `<span data-phase="${p.state}" style="width:${(p.end - p.start) / 80}%">${esc(p.state === 'hold' ? 'Wait' : phaseNames[p.state])}</span>`,
        )
        .join('');
      summary.dataset.phase = state;
      const note =
        settings.primary === settings.standby
          ? 'Equal priorities allow more than one source.'
          : settings.primary < settings.standby
            ? 'Standby outranks primary before any loss.'
            : settings.incident === 'both'
              ? 'Both time out at 4.5 s. Check the receiver loss policy.'
              : settings.incident === 'stop'
                ? 'Explicit termination releases the primary immediately.'
                : 'Standby takes priority at 4.5 s after the source timeout.';
      summary.innerHTML = `<strong>${fixed(ms)} · ${phaseNames[state]}</strong><span>${note}</span>`;
      report.disabled = false;
    } catch (e) {
      report.disabled = true;
      plot.replaceChildren();
      summary.dataset.phase = 'none';
      summary.textContent = e instanceof Error ? e.message : 'Check priorities.';
    }
  }
  for (const id of ['priority-a', 'priority-b', 'incident', 'time']) input(id).oninput = drawDrill;
  for (const b of host.querySelectorAll<HTMLButtonElement>('[data-nr-time]'))
    b.onclick = () => {
      time.value = b.dataset.nrTime!;
      drawDrill();
    };
  drawDrill();
  let capture: LightingCapture | undefined;
  let comparison = compareDestinations(ports, plan);
  function review() {
    const { targets, missing } = (comparison = compareDestinations(ports, plan, capture));
    field('results').innerHTML = capture ? observations(capture) : '';
    field('clear').hidden = !capture;
    const matched = targets.filter((t) => !!t.streams).length;
    field('coverage').innerHTML =
      `<p>${ports.length} patched universes · ${targets.length} routes in use · ${targets.filter((t) => t.protocol === 'sacn').length} sACN destinations by universe</p>
      ${!plan ? '<p>Enter valid controller routes to compare the patch against a capture.</p>' : missing.length ? `<p class="nr-alert">${missing.length} missing routes. Start with Studio U${missing[0]}.</p>` : ''}
      ${
        capture && targets.length
          ? `<p>Direct data observed for ${matched} of ${targets.length} destinations. Each match requires the planned protocol, unicast address and output universe. Missing evidence can reflect the capture location. Delivery is unverified.</p>
      <p>Priority candidates use each sender’s last observed universe priority. Check sync, per-address priority and receiver policy separately.</p>`
          : ''
      }
      ${
        targets.length
          ? table(
              'Patch destinations',
              [
                'Studio',
                'Node',
                'Output',
                'Last slot',
                ...(capture ? ['Sources', 'Priority candidate', 'Review'] : []),
              ],
              targets.map((t) => [
                'U' + t.universe,
                t.ip,
                routeLabels[t.protocol] + ' ' + t.address,
                t.required,
                ...(capture ? [t.streams, t.candidate ?? '—', t.findings.join(' · ') || '—'] : []),
              ]),
            )
          : ''
      }`;
  }
  const file = input('file'),
    error = field('error');
  field('load').onclick = () => file.click();
  let generation = 0;
  field('clear').onclick = () => {
    generation++;
    error.hidden = true;
    capture = undefined;
    review();
  };
  file.onchange = async () => {
    const data = file.files?.[0];
    if (!data) return;
    file.value = '';
    error.hidden = true;
    const token = ++generation;
    try {
      if (data.size > CAPTURE_BYTES) throw Error('Use a capture of 16 MiB or less.');
      const contents = await data.arrayBuffer();
      if (!host.isConnected || token !== generation || !dialog.open) return;
      capture = readLightingCapture(contents);
      review();
    } catch (e) {
      if (token !== generation) return;
      capture = undefined;
      review();
      error.hidden = false;
      error.textContent = e instanceof Error ? e.message : 'Could not read this capture.';
    }
  };
  report.onclick = () =>
    download(
      'network-rehearsal.json',
      JSON.stringify(
        {
          version: 1,
          mode: 'offline',
          simulation: { ...drill(), timeMs: time.valueAsNumber, phases: drillPhases(drill()) },
          comparison,
          capture,
        },
        null,
        2,
      ) + '\n',
    );
  review();
}
