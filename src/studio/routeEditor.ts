import { type DmxRoute, type RoutePlan, parseRoutePlan, routeCoverage, syncBroadcast, validateRoutePlan } from './dmxRoutes';
import { distributeRoutes, patchPorts, portParameters, routeLabels, routeWorksheet, targetsFor } from './routePatch';
import { consoleMergePlan, mergePolicies, recallConsoleMerge, type MergePolicy } from './dmxParameters';
import type { Patch } from './patch';
import { dialog, download, esc, icon, open, opts, type Icon } from './ui';
import practicePlan from './festival.routes.json?raw';
import './routeEditor.css';

function button(action: string, glyph: Icon, title: string, label = title, cls = '') {
  return `<button type="button" data-router="${action}" title="${title}" aria-label="${title}" class="${cls}">${icon(glyph)}${label}</button>`;
}
function number(label: string, value: number, min = 1, max = 32768) {
  return `<input type="number" min="${min}" max="${max}" step="1" aria-label="${label}" value="${Number.isFinite(value) ? value : ''}">`;
}
function address(label: string, ip: string) {
  return `<input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" maxlength="15" placeholder="192.0.2.11" aria-label="${label}" value="${esc(ip)}">`;
}
function protocol(label: string, v: DmxRoute['protocol']) {
  return `<select aria-label="${label}">${opts(routeLabels, v)}</select>`;
}
const print = (err: unknown) => (err instanceof Error ? err.message : String(err));
const EMPTY = '—';
export function editRoutes(
  patch: Patch,
  previous: RoutePlan | undefined,
  practice: boolean,
  submit: (plan: RoutePlan | undefined) => void,
) {
  const ports = patchPorts(patch);
  const counts = portParameters(patch);
  const parameterTotal = [...counts.values()].reduce((sum, n) => sum + n, 0);
  let modes = new Map<number, MergePolicy>();
  let loadMerge = false;
  const universes = patch.universes;
  const total = ports.length;
  const first = universes[0] ?? 1;
  const last = universes.at(-1) ?? 1;
  const fallback: DmxRoute = {
    protocol: 'artnet',
    ip: '',
    first,
    last: Math.min(first + 4095, last),
    start: 0,
  };
  let draft = previous
    ? structuredClone(previous.routes)
    : practice
      ? parseRoutePlan(practicePlan).routes
      : [fallback];
  let inspected = first;
  let page = 0;
  let changed = practice;
  const pageSize = window.innerWidth <= 760 ? 12 : 48;
  let matches = ports;
  let plan: RoutePlan | undefined;
  let coverage: ReturnType<typeof routeCoverage> | undefined;
  let ready = false;
  let revision = 0;
  open(
    'Universe routing',
    `<div class="ur-root">
  <div class="ur-tools">
    <span>${icon('Cable', 17)} <strong>${patch.rows.length.toLocaleString()} ${patch.rows.length === 1 ? 'fixture' : 'fixtures'}</strong> · ${total} ${total === 1 ? 'universe' : 'universes'}</span>
    ${button('rehearse', 'Activity', 'Network rehearsal', 'Network rehearsal', 'box')}
    ${button('load', 'Upload', 'Import JSON')}
    <input type="file" accept=".json,application/json" hidden>
    ${button('sheet', 'Table2', 'Port list CSV')}
    ${button('save', 'Download', 'Save JSON', 'Save JSON', 'box')}
  </div>
  <div class="ur-head">
   <div><h3>Controller routes <small class="ur-count"></small></h3><p>${practice ? 'Practice addresses · Trace U1 to two nodes, then compare U17.' : 'Map a Studio range to consecutive outputs on one node.'}</p></div>
   ${button('auto', 'Rows3', 'Auto-split', 'Auto-split', 'box')}
   ${button('add', 'Plus', 'Add route', 'Add route', 'box')}
  </div>
  <div class="ur-auto" hidden>
    <label>Protocol${protocol('Split protocol', 'artnet')}</label>
    <label>First node IPv4${address('First node IPv4', previous?.routes[0]?.ip ?? '')}</label>
    <label>Universes per node${number('Universes per node', 8, 1, 4096)}</label>
    <label>Start on each node${number('Start on each node', 0, 0, 63999)}</label>
    ${button('split', 'Check', 'Replace draft', 'Replace draft', 'box')}
    <p>Pack occupied universes in order. Each new node increments the last IPv4 number by one.</p>
  </div>
  <details class="ur-sync">
    <summary>Synchronization &amp; multicast <strong></strong></summary>
    <label><input type="checkbox" id="ur-enabled"> Bind to a network interface and use advanced settings</label>
    <fieldset>
      <label>Interface IPv4${address('Interface IPv4','')}</label>
      <label>ArtSync prefix · 0 off${number('ArtSync prefix',0,0,30)}</label>
      <label>sACN priority${number('sACN priority',100,0,200)}</label>
      <label>Sync universe · 0 off${number('Sync universe',0,0,63999)}</label>
      <p>ArtSync broadcasts on the selected subnet. A nonzero sACN sync universe must be separate from the data. Multicast also advertises active universes on 239.255.250.214.</p>
    </fieldset>
  </details>
  <p class="ur-error" role="alert" hidden></p>
  <div class="ur-table">
    <div class="ur-labels"><span>#</span><span>First U</span><span>Last U</span><span></span><span>Protocol</span><span>Node IPv4</span><span>Start</span><span>End</span><span>In use</span><span></span></div>
    <div class="ur-rows"></div>
  </div>
  <div class="ur-status" role="status"></div>
  <div class="ur-head ur-sub"><h3>Patch trace</h3>
    ${patch.valid ? `<small title="Coarse and fine count together. Fixed and unused slots excluded.">${parameterTotal.toLocaleString()} parameters · ${patch.channels.toLocaleString()} DMX slots</small>` : ''}
    <div class="ur-key"><span>Routed</span><span>Mirrored</span><span>Missing</span></div>
    <input type="search" class="ur-filter" aria-label="Find universe or fixture" placeholder="Find U# or fixture" maxlength="100">
    <div class="ur-nav">${button('prev', 'ArrowLeft', 'Previous universes', '')}<small></small>${button('next', 'ChevronRight', 'Next universes', '')}</div>
  </div>
  <div class="ur-ports"></div>
  <div class="ur-trace"></div>
  <details class="ur-merge"${patch.valid && total <= 4096 ? '' : ' hidden'}>
    <summary>Console input merge <strong></strong></summary>
    <div>
      <label><span></span><select aria-label="Merge mode for traced universe">${opts(mergePolicies, 'mixed')}</select></label>
      ${button('merge-all', 'Rows3', 'Apply traced mode to all occupied universes', 'Apply to all', 'box')}
      ${button('merge-load', 'Upload', 'Import console merge JSON', 'Load merge')}
      ${button('merge-save', 'Download', 'Export console merge JSON', 'Save merge', 'box')}
    </div>
    <p>Choose a universe above. At equal priority, HTP keeps the highest value and LTP follows the last change. Coarse and fine move together.</p>
    <p>For read-only preview, save this file and start <code>console_input.py</code> with <code>--merge --merge-plan console-merge.json</code>. Output routes are separate.</p>
  </details>
  <div class="ur-footer">
    <p>${previous ? 'Edits replace the selected plan when you apply.' : 'Applies to this tab only. Save JSON for the local bridge.'} <a target="_blank" rel="noopener" href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/show-network.md">Setup guide ↗</a></p>
    ${previous ? button('clear', 'X', 'Clear selection') : ''}
    ${button('use', 'Check', 'Use plan', 'Use plan', 'primary')}
  </div>
 </div>`,
  );
  dialog.classList.add('ur-dialog');
  const root = dialog.querySelector<HTMLElement>('.ur-root')!;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const action = (key: string) => find<HTMLButtonElement>(`[data-router="${key}"]`);
  const rows = find('.ur-rows');
  const sync = find<HTMLDetailsElement>('.ur-sync');
  const enabled = find<HTMLInputElement>('#ur-enabled');
  const fields = find<HTMLFieldSetElement>('.ur-sync fieldset');
  const [source, prefix, priority, syncU] = fields.querySelectorAll('input');
  function showTransport(p?: RoutePlan) {
    const t = p?.transport;
    sync.open = enabled.checked = !!t;
    fields.disabled = !t;
    source.value = t?.sourceIp ?? '';
    prefix.valueAsNumber = t?.artSyncPrefix ?? 0;
    priority.valueAsNumber = t?.sacnPriority ?? 100;
    syncU.valueAsNumber = t?.sacnSync ?? 0;
  }
  showTransport(previous);
  sync.oninput = () => {
    fields.disabled = !enabled.checked;
    touch();
    if(enabled.checked || !draft.some(r=>r.ip==='multicast')) drawRows();
    else check();
  };
  const auto = find('.ur-auto');
  const autoInputs = auto.querySelectorAll('input');
  const autoProtocol = find<HTMLSelectElement>('.ur-auto select');
  const file = find<HTMLInputElement>('input[type=file]');
  const merge = find<HTMLSelectElement>('.ur-merge select');
  function drawMerge() {
    const totals = { mixed: 0, htp: 0, ltp: 0 };
    for (const u of universes) totals[modes.get(u) ?? 'mixed']++;
    find('.ur-merge strong').textContent = `${totals.mixed} mixed · ${totals.htp} HTP · ${totals.ltp} LTP`;
    find('.ur-merge label span').textContent = inspected > 0 ? 'U' + inspected : 'No match';
    merge.value = modes.get(inspected) ?? 'mixed';
    action('merge-all').disabled = merge.disabled = inspected < 1;
  }
  merge.onchange = () => {
    if (inspected < 1) return;
    modes.set(inspected, merge.value as MergePolicy);
    revision++;
    flag();
    drawMerge();
  };
  const msg = find('.ur-error');
  function flag(text = '') {
    msg.hidden = !text;
    msg.textContent = text;
  }
  function drawRows() {
    rows.innerHTML = draft
      .map((r, i) => {
        const n = i + 1;
        return `<div class="ur-row" data-idx="${i}">
      <strong>${n}</strong>
      <label data-label="First U">${number('First Studio universe ' + n, r.first)}</label>
      <label data-label="Last U">${number('Last Studio universe ' + n, r.last)}</label>
      ${icon('ArrowRight', 15)}
      <label data-label="Protocol">${protocol('Protocol ' + n, r.protocol)}</label>
      <label data-label="Node IPv4">${address('Node IPv4 ' + n, r.ip)}
        ${r.protocol === 'sacn' ? `<button type="button" class="ur-multi" data-router="multi" aria-pressed="${r.ip==='multicast'}">${r.ip==='multicast'?'Use unicast':'Use multicast'}</button>` : ''}</label>
      <label data-label="Start">${number('First output ' + n, r.start, r.protocol === 'artnet' ? 0 : 1, r.protocol === 'artnet' ? 32767 : 63999)}</label>
      <span class="ur-stop"></span><span class="ur-usage"></span>
      <div>${button('copy', 'Copy', 'Mirror route ' + n, '')}${button('remove', 'Trash2', 'Remove route ' + n, '')}</div>
    </div>`;
      })
      .join('');
    find('.ur-count').textContent = String(draft.length);
    action('add').disabled = draft.length >= 128;
    rows
      .querySelectorAll<HTMLButtonElement>('[data-router=copy]')
      .forEach((b) => (b.disabled = draft.length >= 128));
    rows
      .querySelectorAll<HTMLButtonElement>('[data-router=remove]')
      .forEach((b) => (b.disabled = draft.length === 1));
    check();
  }
  const filter = find<HTMLInputElement>('.ur-filter');
  filter.oninput = () => {
    const query = filter.value.trim().toLowerCase();
    matches = !query
      ? ports
      : ports.filter((p) =>
          /^u?\d+$/.test(query)
            ? p.universe === Number(query.replace(/^u/, ''))
            : p.pieces.some((piece) => piece.name.toLowerCase().includes(query)),
        );
    page = 0;
    inspected = matches[0]?.universe ?? -1;
    drawPorts();
  };
  function drawPorts() {
    drawMerge();
    const total = matches.length;
    const nav = find('.ur-nav');
    nav.hidden = total <= pageSize;
    action('prev').disabled = !page;
    action('next').disabled = (page + 1) * pageSize >= total;
    const offset = page * pageSize;
    const visible = matches.slice(offset, offset + pageSize);
    nav.querySelector('small')!.textContent = `${offset + 1}–${offset + visible.length} / ${total}`;
    find('.ur-ports').innerHTML = visible
      .map(({ universe: u, slots, pieces }) => {
        const copies = plan ? targetsFor(plan, u).length : 0;
        const kind = !plan ? 'idle' : copies === 0 ? 'gap' : copies > 1 ? 'copy' : 'ok';
        const desc = !plan ? 'Pending' : copies ? copies + (copies > 1 ? ' routes' : ' route') : 'No route';
        return `<button type="button" data-port="${u}" class="ur-${kind}" aria-label="U${u} · ${desc}" aria-pressed="${u === inspected}" title="${pieces.length} fixtures · ${slots} channels · ${desc}">U${u}<i style="width:${Math.min(100, (slots * 100) / 512)}%"></i></button>`;
      })
      .join('');
    if (!total && ports.length) find('.ur-ports').textContent = 'No matching universes or fixtures.';
    const port = matches.find((p) => p.universe === inspected);
    const trace = find('.ur-trace');
    if (!port) {
      trace.hidden = true;
      return;
    }
    trace.hidden = false;
    const targets = plan ? targetsFor(plan, port.universe) : [];
    trace.innerHTML = `<div class="ur-source"><b>U${port.universe}</b><span>${port.slots} / 512 ch</span>${patch.valid ? `<span>${counts.get(port.universe)} parameters</span>` : ''}</div>
    <div class="ur-pieces">${port.pieces.map((p) => `<span title="${esc(p.name)}"><b>${p.first}${p.first === p.last ? '' : '–' + p.last}</b>${esc(p.name)}</span>`).join('')}</div>
    ${icon('ArrowRight', 16)}
    <div class="ur-targets">${targets.map((t) => `<span>${esc(t.protocol)} · ${esc(t.ip)} <b>U${t.output}</b></span>`).join('') || (plan ? 'No destination' : 'Awaiting a valid route')}</div>`;
  }
  function check() {
    plan = undefined;
    coverage = undefined;
    let issue = '';
    const summary = find('.ur-sync strong');
    summary.textContent = enabled.checked ? 'Review settings' : 'Default';
    try {
      if (!enabled.checked && draft.some(r=>r.ip==='multicast')) throw Error('Enable advanced settings to choose a multicast interface.');
      plan = validateRoutePlan(enabled.checked ? {version:2, routes:draft, transport:{
        sourceIp:source.value.trim(), artSyncPrefix:prefix.valueAsNumber,
        sacnPriority:priority.valueAsNumber, sacnSync:syncU.valueAsNumber
      }} : { version: 1, routes: draft });
      if (plan.transport) {
        const t = plan.transport;
        summary.textContent = [t.sourceIp, t.artSyncPrefix ? 'ArtSync → '+syncBroadcast(t) : '',
          draft.some(r=>r.protocol==='sacn') ? 'Priority '+t.sacnPriority : '',
          t.sacnSync ? 'Sync U'+t.sacnSync : ''].filter(Boolean).join(' · ');
      }
      coverage = routeCoverage(plan, universes);
      if (coverage.missing.length)
        issue =
          'No route for ' +
          coverage.missing
            .slice(0, 5)
            .map((u) => 'U' + u)
            .join(', ') +
          (coverage.missing.length > 5 ? ' and ' + (coverage.missing.length - 5) + ' more' : '') +
          '.';
    } catch (e) {
      issue = print(e);
    }
    if (!patch.valid || !total) issue = patch.errors[0] || 'Add fixtures to the patch first.';
    rows.querySelectorAll<HTMLElement>('.ur-row').forEach((el, i) => {
      const r = draft[i],
        end = r.start + r.last - r.first;
      el.querySelector('.ur-stop')!.textContent =
        Number.isInteger(end) && r.last >= r.first ? String(end) : EMPTY;
      el.querySelector('.ur-usage')!.textContent = coverage ? String(coverage.used[i]) : EMPTY;
      el.classList.toggle('ur-invalid', changed && issue.startsWith('Route ' + (i + 1) + ' '));
    });
    ready = !issue;
    const hint = !previous && !changed && patch.valid && total;
    const status = find('.ur-status');
    status.dataset.state = ready ? 'ok' : hint ? 'idle' : 'gap';
    status.innerHTML = hint
      ? icon('PencilRuler') + 'Enter your controller address, import a route file or choose Auto-split.'
      : ready && coverage
        ? `${icon('Check')}<b>${total === 1 ? '1 universe mapped' : 'All ' + total + ' mapped'}</b><span>${coverage.mirrored.length} mirrored</span><span>${coverage.packets} ${plan?.transport ? 'data ' : ''}${coverage.packets === 1 ? 'packet' : 'packets'} per frame</span>${coverage.used.includes(0) ? '<span>Unused routes · ' + coverage.used.filter((n) => !n).length + '</span>' : ''}`
        : icon('CircleOff') + '<b>' + esc(issue) + '</b>';
    action('save').disabled = action('use').disabled = action('sheet').disabled = !ready;
    drawPorts();
  }
  function touch() {
    changed = true;
    revision++;
    flag();
  }
  function replace(next: DmxRoute[]) {
    touch();
    draft = next;
    auto.hidden = true;
    action('auto').setAttribute('aria-expanded', 'false');
    drawRows();
  }
  function focusAddress(index: number) {
    rows.querySelector<HTMLInputElement>(`[data-idx="${index}"] input[type=text]`)?.focus();
  }
  rows.oninput = (e) => {
    const target = e.target as HTMLInputElement;
    const row = target.closest<HTMLElement>('.ur-row')!;
    const index = Number(row.dataset.idx);
    const [from, to, ip, start] = row.querySelectorAll('input');
    const protocol = row.querySelector('select')!.value as DmxRoute['protocol'];
    if (target.tagName === 'SELECT') {
      const sacn = protocol === 'sacn';
      if (!sacn && ip.value==='multicast') ip.value='';
      if (start.value === (sacn ? '0' : '1')) start.value = sacn ? '1' : '0';
      start.min = sacn ? '1' : '0';
      start.max = sacn ? '63999' : '32767';
    }
    draft[index] = {
      first: from.valueAsNumber,
      last: to.valueAsNumber,
      ip: ip.value.trim(),
      protocol,
      start: start.valueAsNumber,
    };
    touch();
    if (target.tagName === 'SELECT') drawRows();
    else {
      const multi = row.querySelector<HTMLButtonElement>('.ur-multi');
      if (multi) {
        const on = draft[index].ip === 'multicast';
        multi.setAttribute('aria-pressed', String(on));
        multi.textContent = on ? 'Use unicast' : 'Use multicast';
      }
      check();
    }
  };
  autoProtocol.onchange = () => (autoInputs[2].value = autoProtocol.value === 'sacn' ? '1' : '0');
  file.onchange = async () => {
    const data = file.files?.[0];
    if (!data) return;
    file.value = '';
    const request = ++revision;
    const merging = loadMerge;
    loadMerge = false;
    try {
      if (merging && data.size > 16 * 1024 * 1024) throw Error('Choose a merge plan of 16 MiB or less.');
      if (!merging && data.size > 65536) throw Error('Choose a route plan of 64 KiB or less.');
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await data.arrayBuffer(),
      );
      if (!root.isConnected || request !== revision) return;
      if (merging) {
        modes = recallConsoleMerge(patch, text);
        flag();
        drawMerge();
        return;
      }
      const incoming = parseRoutePlan(text);
      showTransport(incoming);
      replace(incoming.routes);
    } catch (e) {
      if (request === revision) flag(print(e));
    }
  };
  root.onclick = (e) => {
    const target = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!target || target.disabled) return;
    const index = Number(target.closest<HTMLElement>('[data-idx]')?.dataset.idx);
    if (target.dataset.port) {
      inspected = Number(target.dataset.port);
      drawPorts();
      find(`[data-port="${inspected}"]`).focus({ preventScroll: true });
      return;
    }
    try {
      switch (target.dataset.router) {
        case 'multi': {
          const multicast = draft[index].ip !== 'multicast';
          if (multicast) {
            enabled.checked = sync.open = true;
            fields.disabled = false;
          }
          draft[index].ip = multicast ? 'multicast' : '';
          touch();
          drawRows();
          if (multicast && !source.value) source.focus();
          if (!multicast) focusAddress(index);
          break;
        }
        case 'rehearse': {
          const task = ++revision;
          void import('./networkPanel').then(({ networkPanel }) => {
            if (root.isConnected && dialog.open && task === revision) networkPanel(root, ports, plan);
          }).catch((err) => flag(print(err)));
          break;
        }
        case 'prev':
        case 'next':
          page += target.dataset.router === 'prev' ? -1 : 1;
          inspected = matches[page * pageSize].universe;
          drawPorts();
          break;
        case 'auto':
          auto.hidden = !auto.hidden;
          action('auto').setAttribute('aria-expanded', String(!auto.hidden));
          flag();
          if (!auto.hidden) {
            autoInputs[0].value = draft[0].ip;
            autoInputs[0].focus();
          }
          break;
        case 'split':
          replace(
            distributeRoutes(
              universes,
              autoProtocol.value as DmxRoute['protocol'],
              autoInputs[0].value.trim(),
              autoInputs[1].valueAsNumber,
              autoInputs[2].valueAsNumber,
            ).routes,
          );
          break;
        case 'merge-all':
          for (const u of universes) modes.set(u, merge.value as MergePolicy);
          revision++;
          flag();
          drawMerge();
          break;
        case 'merge-save':
          download('console-merge.json', JSON.stringify(consoleMergePlan(patch, modes)) + '\n');
          break;
        case 'merge-load':
        case 'load':
          loadMerge = target.dataset.router === 'merge-load';
          file.click();
          break;
        case 'add': {
          const start = universes.find((u) => draft.every((r) => u < r.first || u > r.last)) ?? first;
          const stop = universes.find((u) => u > start && draft.some((r) => u >= r.first && u <= r.last));
          replace([
            ...draft,
            { ...fallback, first: start, last: Math.min(stop ? stop - 1 : last, start + 4095) },
          ]);
          focusAddress(draft.length - 1);
          break;
        }
        case 'copy': {
          const r = draft[index];
          replace([...draft.slice(0, index + 1), { ...r, ip: '' }, ...draft.slice(index + 1)]);
          focusAddress(index + 1);
          break;
        }
        case 'remove':
          replace(draft.filter((_, i) => i !== index));
          break;
        case 'clear':
          submit(undefined);
          break;
        case 'save':
          if (ready && plan) download('routes.json', JSON.stringify(plan, null, 2) + '\n');
          break;
        case 'sheet':
          if (ready && plan) download('controller-ports.csv', routeWorksheet(plan, ports), 'text/csv');
          break;
        case 'use':
          if (ready && plan) submit(plan);
          break;
      }
    } catch (err) {
      flag(print(err));
    }
  };
  drawRows();
}
