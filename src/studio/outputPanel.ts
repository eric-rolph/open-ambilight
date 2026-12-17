import { rehearsalSignal } from './replayMusic';
import { cueAt, groups, roles, type Fixture, type Show } from './model';
import { addressOf, attributeLabels, layerCoverage, outside, signalLabels, slotAddress, slotLabel, traceCsv, type Attribute } from './outputReview';
import type { TraceMusicData, TracePeak, TraceReport, TraceRequest, TraceRow, TraceScope, TraceUpdate } from './outputTrace';
import type { ShowPlan } from './showPlan';
import { download, esc, icon, opts } from './ui';
import './outputPanel.css';

export type TraceMusic = {
  (signal: AbortSignal, progress: (n: number) => void): Promise<Pick<TraceRequest,'audio'|'bins'|'sensitivity'>>;
  // Only the local reviewer can request a monitor. No buffer enters workers or exports.
  monitor?(): AudioBuffer | undefined;
};
type Host = {
  show: Show; panel: HTMLElement; control: HTMLButtonElement; music: TraceMusic;
  plan(): ShowPlan | undefined; now(): number; seek(at: number): void;
  inspect(peak: TracePeak, start: number, music: TraceMusicData): void;
  omit(index: number): void; undo(): void;
};
const n = (x: number) => x.toLocaleString();
const time = (seconds: number) => {
  const ms = Math.round(seconds*1000);
  return Math.floor(ms/60000) + ':' + String(Math.floor(ms/1000)%60).padStart(2,'0') +
    '.' + String(ms%1000).padStart(3,'0');
};
const qty = (count: number, word: string) => n(count) + ' ' + word + (count === 1 ? '' : 's');
const scopes = {frame:'At cursor',cue:'This cue',show:'Whole show'};
const patchNames = {added:'Added', removed:'Removed', repatched:'Repatched', mode:'Mode changed', '':''};
const size = 10;
const caption = (s: Show,i: number) => i < 0 ? 'After end' : (i+1) + ' · ' + s.cues[i].name;

function card(r: TraceRow, index: number, a: Show, b: Show, expected: string, attribute?: Attribute) {
  const x = a.fixtures[r.before], y = b.fixtures[r.after];
  const f = y ?? x, peak = attribute ? r.attributes[attribute] : r.peak;
  const address = r.patch ? addressOf(x) + ' → ' + addressOf(y) : addressOf(f);
  const flagged = outside(r,a,b,expected);
  const label = slotLabel(a,b,r,peak);
  const mark = [groups[f.group],patchNames[r.patch],flagged ? 'Outside' : ''].filter(Boolean).join(' · ');
  return `<div class="ot-row${flagged ? ' ot-out' : ''}">
    <div class="ot-line"><strong>${esc(f.name)}</strong><small>${address}</small></div>
    <div class="ot-line"><small>${esc(mark)}</small><small>${qty(r.slots,'slot')} · ${qty(r.frames,'frame')}</small></div>
    ${peak ? `<div class="ot-example"><button class="ot-peak" type="button" data-peak="${index}" title="Go to ${time(peak.at)} · ${esc(label)}">
      <span>${icon('Play',11)} ${time(peak.at)}</span>
      <span>${slotAddress(peak.universe,peak.channel)} · ${esc(label)}</span>
      <b>${peak.from} → ${peak.to}</b></button>
      <button type="button" data-why="${index}" aria-label="Explain ${esc(label)} at ${time(peak.at)}">Explain</button></div>` : ''}
    </div>`;
}

function summary(r: TraceReport,b: Show) {
  const scope = r.scope === 'cue' ? 'Cue ' + caption(b,r.cues[0].cue) : scopes[r.scope];
  const peak = Math.max(1,...r.bins.map(bin => bin.delta));
  const affected = r.cues.filter(c => c.changed);
  const patchCount = r.rows.filter(t => t.patch).length;
  const attrs = (Object.keys(attributeLabels) as Attribute[]).map(k => {
    const count = r.rows.filter(t => t.attributes[k]).length;
    return count ? `<button type="button" data-attribute="${k}" aria-pressed="false"
      title="Inspect ${attributeLabels[k]} changes on ${qty(count,'fixture')}">${attributeLabels[k]} <b>${n(count)}</b></button>` : '';
  }).join('');
  return `<div class="ot-line ot-meta"><b>${esc(scope)}</b><span>${qty(r.frames,'frame')}</span></div>
    <div class="ot-summary" aria-label="Changed output">
      <div><b>${n(r.changed)}</b>Fixtures</div>
      <div><b>${n(r.slots)}</b>DMX slots</div>
      <div><b>${n(r.universes.length)}</b>Universes</div>
    </div>
    ${attrs ? `<div class="ot-attributes" role="group" aria-label="Filter by changed control">
      <span>Fixtures by control</span>${attrs}</div>` : ''}
    ${r.rows.some(t => t.attributes.shutter || t.attributes.control)
      ? '<p class="ot-warning">Review changed shutter or fixed channels against the fixture mode before playback.</p>' : ''}
    ${r.bins.length > 1 ? `<div class="ot-graph" aria-label="Peak sum of absolute DMX changes per interval">
      ${r.bins.map((bin,i) => `<button type="button" data-bin="${i}" title="${time(bin.at)} · ${qty(bin.count,'fixture')}" aria-label="Inspect ${time(bin.at)}, ${qty(bin.count,'fixture')} changed"><i style="height:${Math.max(4,Math.round(bin.delta/peak*100))}%" class="${bin.count ? 'lit' : ''}"></i></button>`).join('')}
      <i id="ot-now" hidden></i>
    </div>
    <div class="ot-line ot-axis"><span>${time(r.start)}</span><span>DMX change</span><span>${time(r.end)}</span></div>` :
      `<div class="ot-line ot-axis"><span>${time(r.start)}</span><span>One seek sample</span></div>`}
    ${r.scope === 'show' && affected.length ?
      `<select id="ot-jump" aria-label="Jump to a changed cue"><option value="">${affected.length} of ${r.cues.length} cue windows changed</option>${affected.map(c =>
        `<option value="${c.at}">${esc(caption(b,c.cue))} · ${n(c.count)} peak</option>`).join('')}</select>` : ''}
    ${patchCount ? `<p class="ot-warning">${qty(patchCount,'fixture')} with patch changes · ${n(r.assigned)} new slots · ${n(r.released)} released · ${n(r.reassigned)} reassigned. Only shared addresses have two values to compare. Check released addresses at the venue.</p>` : ''}
    ${!r.changed ? `<p class="ot-warning">${r.compared ? 'No DMX value changed on the shared addresses.' : 'No shared DMX addresses.'} ${r.scope === 'frame' ? 'Check the whole cue for movement or short accents.' : r.scope === 'cue' ? 'Check the song for changes elsewhere.' : 'Check the patch, masks, layers and playback selection.'}</p>` : ''}
    <div class="ot-line ot-signal">${icon('AudioLines',14)} <span>${signalLabels[r.audio]} · ${n(r.compared)} shared slots</span>
    <button type="button" id="ot-csv" title="Export all results" aria-label="Export output comparison CSV">${icon('Download',14)} CSV</button></div>`;
}

export function outputPanel(host: Host) {
  const {show:original,panel,control} = host;
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => panel.querySelector<T>('#ot-'+id)!;
  const button = (id: string) => $<HTMLButtonElement>(id);
  const desk = panel.parentElement!;
  const editor = desk.querySelector<HTMLElement>('.sa-scroll')!;
  let task: AbortController | undefined;
  let expected = '', query = '', onlyOutside = false;
  let solo: ReadonlySet<string> | undefined;
  let last: ShowPlan | undefined;
  let cached: TraceReport | undefined, sampled: TraceMusicData | undefined;
  let selected: TraceScope = 'cue';
  let tutorial = false;
  let trial: {report:TraceReport; plan: ShowPlan; step:number} | undefined;
  const badge = desk.parentElement!.querySelector<HTMLElement>('#sa-isolated')!;
  function setSolo(ids?: ReadonlySet<string>) {
    solo = ids;
    badge.hidden = !ids;
    badge.textContent = ids ? n(ids.size)+' isolated' : '';
  }

  function hide(invalidate = false) {
    task?.abort();
    task = undefined;
    setSolo();
    panel.hidden = true;
    editor.hidden = false;
    desk.classList.remove('ot-open');
    control.setAttribute('aria-expanded','false');
    if (invalidate) { sampled = last = cached = trial = undefined; control.hidden = true; }
  }

  function showReport(report: TraceReport, plan: ShowPlan) {
    if (plan !== host.plan()) return;
    cached = report;
    last = plan;
    const a = original, b = plan.show;
    const info = report.scope === 'show' ? '' : layerCoverage(b,plan.steps,cueAt(b.cues,report.start));
    const scope = report.scope === 'show' ? 'Both timelines run from zero.' :
      'A seek starts the motors at the selected time. Run the whole show to include earlier movement.';
    const active = roles.filter(k => a.fixtures.some(f => f.group === k) || b.fixtures.some(f => f.group === k));
    if (!active.some(k => k === expected)) { expected = ''; onlyOutside = false; }
    const available = Object.fromEntries(active.map(k => [k,groups[k]]));
    $('result').innerHTML = summary(report,b) +
      (tutorial && !trial ? '<p class="ot-hint">The brief is a warmer backline. Check the fixtures outside Backline, then try without step 2.</p>' : '') +
      (info ? `<p class="ot-hint">${esc(info)}</p>` : '') +
      `<details id="ot-method"><summary>What this checks</summary>
        <p>${scope} The player compares encoded DMX values at ${report.rate} Hz, including recorded playback actions. Each bar marks the largest sum of absolute channel differences in that interval. A fixture’s peak shows its largest channel change. These values include motion and color.</p>
        <p>${report.audio === 'clock' ? 'No matching recording. Only the beat clock drives audio cues. ' : ''}Live inputs, manual GO, unrecorded playbacks, media and simulated effects are outside this check. Stage views are illustrative. No output leaves the browser.</p>
      </details>
      <div id="ot-trial"></div>
      ${plan.steps.length > 1 ? `<details id="ot-steps"><summary>Try without a step · ${plan.steps.length}</summary>
        <p>Choose one step to remove from this draft, then check the remaining commands together. Later steps can depend on earlier ones.</p>
        ${plan.steps.map((s,i) => `<button type="button" data-omit="${i}" title="Try without step ${i+1}"><span>${i+1}</span>${esc(s.line)}${icon('X',13)}</button>`).join('')}
      </details>` : ''}
      ${report.rows.length ? `<div class="ot-filter">
        <div class="ot-line"><label for="ot-group">Intended group</label>
          <select id="ot-group">${opts({'':'Any group',...available},expected)}</select></div>
        <button type="button" id="ot-outside" hidden></button>
        <div class="ot-line"><input id="ot-find" type="search" aria-label="Find a fixture or start address" placeholder="Find fixture or address">
        <button type="button" id="ot-solo" aria-pressed="false" title="Show only the filtered fixtures on stage">${icon('Eye',14)} Isolate</button></div>
        </div>
        <div class="ot-line ot-meta"><b id="ot-matches"></b><small>Choose a peak to inspect</small></div>
        <div id="ot-list"></div>
        <div id="ot-pages" class="ot-line">
          <button id="ot-prev" type="button">Previous</button><small id="ot-page"></small>
          <button id="ot-next" type="button">Next</button>
        </div>` : ''}`;
    button('csv').onclick = () => download('Output-check.csv',traceCsv(a,b,report,expected),'text/csv;charset=utf-8');
    panel.querySelectorAll<HTMLButtonElement>('[data-omit]').forEach(el => el.onclick = () => {
      const step = Number(el.dataset.omit);
      try {
        host.omit(step);
        if (host.plan() && host.plan() !== plan) {
          trial = {report,plan,step};
          host.seek(report.start);
          open();
        }
      } catch (e) {
        $('trial').textContent = e instanceof Error ? e.message : 'Cannot remove this step.';
        $('trial').scrollIntoView({block:'nearest'});
      }
    });
    const showTrial = () => {
      if (!trial) return;
      const prev = trial;
      const comparable = prev.report.start === report.start && prev.report.end === report.end && prev.report.scope === report.scope;
      const changes = (r: TraceReport,s: Show) => r.rows.filter(row => outside(row,a,s,expected)).length;
      const comparison = !comparable ? '' : `<small>Fixtures ${n(prev.report.changed)} → ${n(report.changed)}${expected ?
        ' · Outside group '+changes(prev.report,prev.plan.show)+' → '+changes(report,b) : ''}</small>`;
      $('trial').innerHTML = `<div><b>Omitted step ${prev.step+1}</b>${comparison}</div><button type="button" id="ot-undo">Undo</button>`;
      button('undo').onclick = () => {
        host.undo();
        if (host.plan() && host.plan() !== plan) {
          host.seek(prev.report.start);
          selected = prev.report.scope;
          open();
        }
      };
    };
    showTrial();
    panel.querySelectorAll<HTMLButtonElement>('[data-bin]').forEach(el => el.onclick = () => {
      host.seek(report.bins[Number(el.dataset.bin)].at);
    });
    const jump = $<HTMLSelectElement>('jump');
    if (jump) jump.onchange = () => { if (jump.value) host.seek(+jump.value); };
    if (!report.rows.length) { $<HTMLDetailsElement>('method').open = true; return; }
    const watch = $<HTMLSelectElement>('group'), find = $<HTMLInputElement>('find');
    const controls = panel.querySelectorAll<HTMLButtonElement>('[data-attribute]');
    let attribute: Attribute | undefined;
    let page = 0;
    find.value = query;
    const index = (f?: Fixture) => f ? [f.name,groups[f.group],addressOf(f)].join(' ').toLowerCase() : '';
    const names = report.rows.map(r => index(a.fixtures[r.before])+' '+index(b.fixtures[r.after]));
    function filter() {
      const unexpected = report.rows.filter(r => outside(r,a,b,expected));
      const toggle = button('outside');
      toggle.hidden = !expected;
      if (!unexpected.length || !expected) onlyOutside = false;
      toggle.disabled = !unexpected.length;
      toggle.classList.toggle('flag',!!unexpected.length);
      toggle.setAttribute('aria-pressed',String(onlyOutside));
      toggle.textContent = unexpected.length ? qty(unexpected.length,'fixture')+' outside '+groups[expected as Fixture['group']]+
        (onlyOutside ? ' · Show all' : ' · Inspect') : 'All changes within this group';
      const text = query.trim().toLowerCase();
      controls.forEach(el => el.setAttribute('aria-pressed',String(el.dataset.attribute === attribute)));
      const rows = report.rows.filter((r,i) => (!onlyOutside || outside(r,a,b,expected)) &&
        (!attribute || r.attributes[attribute]) && names[i].includes(text));
      const pages = Math.ceil(rows.length/size);
      page = Math.max(0,Math.min(page,pages-1));
      if (!rows.length) setSolo();
      if (solo) setSolo(new Set(rows.map(r => r.id)));
      button('solo').disabled = !rows.length;
      button('solo').setAttribute('aria-pressed',String(!!solo));
      button('solo').innerHTML = icon(solo ? 'EyeOff' : 'Eye',14)+(solo ? ' End solo' : ' Isolate');
      $('matches').textContent = qty(rows.length,'fixture') + (attribute ? ' · '+attributeLabels[attribute] : '');
      $('pages').hidden = pages < 2;
      $('page').textContent = (page+1)+' / '+pages;
      button('prev').disabled = !page;
      button('next').disabled = page+1 >= pages;
      const list = $('list');
      const visible = rows.slice(page*size,page*size+size);
      list.innerHTML = visible.map((row,i) => card(row,i,a,b,expected,attribute)).join('') ||
        '<p>No matching fixtures. Clear the filters to see all changes.</p>';
      list.querySelectorAll<HTMLButtonElement>('[data-why]').forEach(el => el.onclick = () => {
        const row = visible[Number(el.dataset.why)];
        if (sampled) host.inspect((attribute ? row.attributes[attribute] : row.peak)!,report.start,sampled);
      });
      list.querySelectorAll<HTMLButtonElement>('[data-peak]').forEach(el => el.onclick = () => {
        const row = visible[Number(el.dataset.peak)];
        host.seek((attribute ? row.attributes[attribute] : row.peak)!.at);
        list.querySelectorAll('[data-peak]').forEach(item => item.classList.toggle('chosen',item === el));
      });
    }
    const refresh = () => { page = 0; filter(); };
    controls.forEach(el => el.onclick = () => {
      const key = el.dataset.attribute as Attribute;
      attribute = attribute === key ? undefined : key;
      refresh();
    });
    watch.onchange = () => { expected = watch.value; onlyOutside = false; showTrial(); refresh(); };
    find.oninput = () => { query = find.value; refresh(); };
    button('outside').onclick = () => { onlyOutside = !onlyOutside; refresh(); };
    button('solo').onclick = () => { setSolo(solo ? undefined : new Set()); filter(); };
    const move = (delta: number) => { page+=delta; filter(); $('matches').scrollIntoView({block:'start'}); };
    button('prev').onclick = () => move(-1);
    button('next').onclick = () => move(1);
    filter();
  }

  async function run(scope: TraceScope) {
    const plan = host.plan();
    if (!plan) return;
    task?.abort();
    const check = task = new AbortController();
    const at = Math.min(host.now(),plan.show.duration-.00001);
    host.seek(at);
    setSolo();
    query = '';
    selected = scope;
    cached = undefined;
    $('result').replaceChildren();
    $('busy').hidden = false;
    panel.scrollTop = 0;
    panel.querySelectorAll('[data-scope]').forEach(el =>
      el.setAttribute('aria-pressed',String(el.getAttribute('data-scope') === scope)));
    const progress = (label: string, ratio: number) => {
      $('status').textContent = label;
      $<HTMLProgressElement>('bar').value = ratio;
    };
    const fail = (message: string) => {
      if (task !== check) return;
      check.abort();
      task = undefined;
      $('busy').hidden = true;
      $('result').innerHTML = `<p role="status" class="ot-warning">${esc(message)}</p>`;
    };
    button('stop').onclick = () => fail('Check cancelled. Select a scope to run it again.');
    progress('Preparing both patches…',0);
    try {
      const input = await host.music(check.signal,p => progress('Analyzing the recording…',p));
      const music = rehearsalSignal(original,original,plan.show,input);
      if (task !== check) return;
      const worker = new Worker(new URL('./outputTrace.worker.ts',import.meta.url), { type:'module' });
      check.signal.addEventListener('abort',() => worker.terminate(),{once:true});
      worker.onerror = worker.onmessageerror = () => fail('Could not load the output check. Reopen Studio and retry.');
      worker.onmessage = ({data}: MessageEvent<{progress?:TraceUpdate;report?:TraceReport;error?:string}>) => {
        if (task !== check) return;
        if (data.progress) {
          const {done,total} = data.progress;
          progress('Comparing '+n(done)+' / '+n(total)+' frames',done/total);
        } else if (data.report) {
          check.abort();
          task = undefined;
          $('busy').hidden = true;
          sampled = music;
          showReport(data.report,plan);
        } else fail(data.error ?? 'Check failed. Review both patches.');
      };
      worker.postMessage({before:original,after:plan.show,scope,at,...music} satisfies TraceRequest);
    } catch (e) { fail(e instanceof Error ? e.message : 'Check failed. Review both patches.'); }
  }

  function open() {
    if (host.plan() === undefined) return;
    if (!panel.hidden) { hide(); return; }
    editor.hidden = true;
    panel.hidden = false;
    desk.classList.add('ot-open');
    control.setAttribute('aria-expanded','true');
    panel.innerHTML = `<div class="ot-line ot-title"><h3>Output check</h3><small>Original → Proposed</small></div>
      <div class="ot-scope">${Object.entries(scopes).map(([k,v]) =>
        `<button type="button" data-scope="${k}" aria-pressed="${k === selected}">${v}</button>`).join('')}</div>
      <div id="ot-busy" hidden>
        <div class="ot-line"><span id="ot-status" role="status"></span><button id="ot-stop" type="button">Stop</button></div>
        <progress id="ot-bar" max="1"></progress>
      </div>
      <div id="ot-result"></div>`;
    panel.querySelectorAll<HTMLButtonElement>('[data-scope]').forEach(el =>
      el.onclick = () => void run(el.dataset.scope as TraceScope));
    panel.scrollTop = 0;
    const at = host.now();
    if (cached && last && last === host.plan() && (cached.scope === 'show' ||
      (cached.scope === 'frame' ? at === cached.start : at >= cached.start && at < cached.end)))
      showReport(cached,last);
    else void run(selected);
  }
  control.onclick = open;
  return {
    guide() {
      tutorial = true;
      expected = 'rim';
      open();
    },
    clear: () => { tutorial = false; hide(true); },
    cancel(e: Event) {
      if (!panel.hidden) { e.preventDefault(); hide(); control.focus(); }
    },
    cursor(at: number) {
      if (!cached || panel.hidden) return;
      const needle = $('now');
      if (!needle) return;
      needle.hidden = at < cached.start || at >= cached.end;
      if (!needle.hidden) needle.style.left = 100*(at-cached.start)/(cached.end-cached.start)+'%';
    },
    close: () => hide(),
    show: () => { control.hidden = false; },
    isolation: () => solo,
  };
}
