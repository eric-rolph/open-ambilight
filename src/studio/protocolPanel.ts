import { sequenceReview, consoleSnapshot } from './consoleReview';
import { reviewSession, sessionFormat } from './consoleSession';
import { sessionTools, wireSession } from './consoleSessionPanel';
import { qualificationSheet, reviewQualification } from './qualification';
import { type Show } from './model';
import { type RoutePlan } from './dmxRoutes';
import { atCode, getClock, rateName } from './syncClock';
import { download, esc, icon, btn } from './ui';
import { checkClocks, cueMidi, inspectInventory, mvrAddresses } from './protocolCheck';
import { isLauncher } from './audio';
import { mountRdmDraft } from './rdmDraftPanel';
import { sensorTools, wireSensor } from './rdmWatchPanel';
import practiceInventory from './practiceInventory.json';

const docs = 'https://github.com/eric-rolph/open-ambilight/blob/main/docs/';
const action = (id: string, label: string) =>
  `<button type="button" class="box" id="cv-${id}">${label}</button>`;
export function protocolTools(show: Show, plan?: RoutePlan) {
  const clock = getClock(show);
  return `<div class="cv-work">
  <div class="cv-heading"><h3>${icon('Activity', 16)} Protocol checks</h3><span>Offline · ${show.fixtures.length} fixtures</span></div>
  <div class="cv-launch">
    <button type="button" id="cv-practice">${icon('Radio',16)}<strong>RDM practice</strong><small>Try a simulated patch</small></button>
    <button type="button" data-act="sync">${icon('Activity')}<strong>Timecode Studio</strong><small>LTC · MTC · ArtTimeCode</small></button>
    <button type="button" data-act="profiles">${icon('Settings2')}<strong>Fixture profiles</strong><small>GDTF · OFL</small></button>
    <button type="button" data-act="projection">${icon('Scan')}<strong>Laser artwork</strong><small>Review ILDA frames</small></button>
  </div>
  <div class="cv-actions">
    ${btn('routes', 'Cable', 'Universe routing', 'Universe routing', 'box')}
    ${action('inventory', 'Inspect inventory')}
    <button type="button" class="box" id="cv-watch" aria-controls="rdm-scope" aria-expanded="false">Sensor watch</button>
    ${action('qualification', 'Equipment check · CSV')}
    ${action('evidence', 'Review completed CSV')}
    ${action('rehearse', 'Test clocks &amp; cues')}
    ${isLauncher() ? '' : '<a download href="./Open-Ambilight-Operator.zip">Operator kit · ZIP</a>'}
  </div>
  <small>${plan ? plan.routes.length + ' reviewed routes · Compare reported addresses and footprints' : 'No reviewed routes · Choose a plan to match Art-Net addresses'} · <a href="${docs}rig-discovery.md" target="_blank" rel="noopener">Get device reports ↗</a></small>
  <small>Compare documented observations with the current patch and routes. No equipment approval or output changes. <a href="${docs}equipment-qualification.md" target="_blank" rel="noopener">Recording guide ↗</a></small>
  <input type="file" hidden id="cv-infile" accept=".json,.mvr">
  ${sensorTools(docs)}
  <details><summary>Show control · ${show.cues.length} cues · ${atCode(clock, 0)} · ${rateName(clock.rate)} fps</summary>
    <div class="cv-actions">
      <label>MSC device <input type="number" id="cv-device" min="0" max="111" value="0"></label>
      <label>List <input id="cv-list" type="text" maxlength="24" placeholder="No list"></label>
      ${action('mid', 'Export MSC · MIDI file')}
    </div>
    <small>Directed GO messages at cue times. Review the file offline before loading it into a sequencer. It can trigger equipment.</small>
    <div class="cv-actions">${isLauncher() ? action('monitor', 'Read monitor') + '<a href="http://127.0.0.1:5199/" target="_blank" rel="noopener">Open OSC &amp; PSN ↗</a>' : '<a href="' + docs + 'show-control.md" target="_blank" rel="noopener">Local OSC &amp; PSN setup ↗</a>'}
    </div>
    <div class="cv-actions">
      ${action('sequence', 'Compare sequence · Lua')}
      ${action('feedback', 'Read OSC snapshot')}
      <a href="${docs}show-control.md#sequence-comparison" target="_blank" rel="noopener">Console review guide ↗</a>
    </div>
    <small>Download a read-only label check for the selected grandMA3 sequence. Read saved OSC snapshots from Show monitor or Console feedback. No native session connection.</small>
    <small>Inspect an ArtPoll, RDM, RDMnet or IDN-Hello report, or an MVR scene to check all DMX breaks. No patch changes.</small>
  </details>
  <div id="cv-results" aria-live="polite" hidden></div>
  </div>${sessionTools(isLauncher(), docs)}`;
}

export function wireTools(area: HTMLElement, show: Show, plan?: RoutePlan) {
  wireSession(area, show);
  wireSensor(area);
  const el = (key: string) => area.querySelector<HTMLInputElement>('#cv-' + key)!;
  const output = el('results');
  let generation = 0;
  const showMessage = (message: string) => {
    output.hidden = false;
    output.textContent = message;
  };
  const fail = (e: unknown) => showMessage(e instanceof Error ? e.message : String(e));
  const device = () => el('device').valueAsNumber;
  const list = () => el('list').value.trim();
  el('mid').onclick = () => {
    try {
      download('Lighting cues.mid', cueMidi(show, device(), list()), 'audio/midi');
    } catch (e) {
      fail(e);
    }
  };
  el('rehearse').onclick = async () => {
    const current = ++generation;
    showMessage('Decoding a two-second clock sample…');
    try {
      const rows = await checkClocks(show, device(), list());
      if (current !== generation) return;
      showMessage('Software loopback · No device connection\n' + rows.join('\n'));
    } catch (e) {
      if (current === generation) fail(e);
    }
  };
  el('qualification').onclick = () => {
    try {
      download('Equipment check.csv', qualificationSheet(show, plan), 'text/csv;charset=utf-8');
    } catch (e) {
      fail(e);
    }
  };
  el('sequence').onclick = () => {
    try {
      download('Compare sequence.lua', sequenceReview(show), 'text/plain;charset=utf-8');
    } catch (e) {
      fail(e);
    }
  };
  let feedback = false, worksheet = false;
  el('evidence').onclick = () => {
    worksheet = true;
    feedback = false;
    el('infile').accept = '.csv';
    el('infile').click();
  };
  el('inventory').onclick = () => {
    worksheet = false;
    el('infile').accept = '.json,.mvr';
    feedback = false;
    el('infile').click();
  };
  el('feedback').onclick = () => {
    worksheet = false;
    el('infile').accept = '.json,.mvr';
    feedback = true;
    el('infile').click();
  };
  el('infile').onchange = () => {
    const file=el('infile').files?.[0];
    el('infile').value='';
    if(file) void inspect(file,feedback,worksheet);
  };
  el('practice').onclick=()=>{
    void inspect(new File([JSON.stringify(practiceInventory)],'practice.json'),false,false,true);
  };
  async function inspect(file:File,desk:boolean,sheet:boolean,practice=false,discovery?: File) {
    const current = ++generation;
    try {
      const mvr = !sheet && !desk && /\.mvr$/i.test(file.name);
      if (sheet && file.size > 32 * 1024 * 1024) throw Error('Equipment records are limited to 32 MiB.');
      if (!sheet && file.size > (mvr ? 128 : 8) * 1024 * 1024)
        throw Error('Maximum file size is 128 MiB for MVR or 8 MiB for JSON.');
      const inventory = !sheet && !desk && !mvr ? await file.text() : undefined;
      const data = desk ? JSON.parse(await file.text()) : undefined;
      const saved = data?.schema === sessionFormat ? reviewSession(show, data) : undefined;
      if(discovery && discovery.size>8*1024*1024) throw Error('Choose a discovery report up to 8 MiB.');
      const report = sheet ? reviewQualification(show,await file.text(),plan,await discovery?.text()) : desk
        ? saved
          ? { ...saved, summary: 'Saved snapshot · ' + saved.summary }
          : consoleSnapshot(show, data?.osc?.desks)
        : mvr
          ? mvrAddresses(show, new Uint8Array(await file.arrayBuffer()))
          : inspectInventory(show, inventory!, plan);
      if (current !== generation) return;
      const { lines } = report;
      const warning = lines.filter((r) => r.issue).length;
      output.hidden = false;
      output.innerHTML = `<strong>${report.simulated ? 'Simulation · ' : ''}${esc(report.summary)}</strong>
    <div class="cv-actions"><input type="search" id="cv-filter" placeholder="Filter inventory" aria-label="Filter inventory">${action('dump', 'Save review')}</div><small></small><div class="cv-discovered"></div>`;
      el('dump').onclick = () =>
        download(sheet ? 'Equipment record review.json' : desk ? 'Console review.json' : 'Inventory review.json', JSON.stringify(report, null, 2));
      const filter = el('filter');
      function render() {
        const q = filter.value.trim().toLowerCase();
        const result = q ? lines.filter((r) => (r.label + ' ' + r.detail).toLowerCase().includes(q)) : lines;
        output.querySelector('small')!.textContent =
          warning +
          ' flagged overall · ' +
          result.length +
          ' matches' +
          (result.length > 60 ? ' · First 60 shown' : '');
        output.querySelector('.cv-discovered')!.innerHTML = result
          .slice(0, 60)
          .map(
            (r) =>
              `<div><b>${r.issue ? 'Review · ' : ''}${esc(r.label)}</b><small>${esc(r.detail)}</small></div>`,
          )
          .join('');
      }
      filter.oninput = render;
      render();
      if (sheet) {
        const actions = output.querySelector('.cv-actions')!;
        actions.insertAdjacentHTML('beforeend',action('match','Compare RDM inventory') +
          '<input id="cv-match-file" type="file" hidden accept=".json">');
        const selection=el('match-file');
        el('match').onclick=()=>selection.click();
        selection.onchange=()=>{
          const report = selection.files?.[0];
          selection.value='';
          if(report) void inspect(file,false,true,false,report);
        };
      }
      if (inventory) mountRdmDraft(output, JSON.parse(inventory), docs);
      if(practice) {
        const draft=output.querySelector<HTMLDetailsElement>('.rdm-draft');
        if(draft) draft.open=true;
        output.scrollIntoView({block:'nearest'});
        output.querySelector<HTMLSelectElement>('#rdm-target')?.focus({preventScroll:true});
      }
    } catch (e) {
      if (current === generation) fail(e);
    }
  };
  if (isLauncher())
    el('monitor').onclick = async () => {
      const current = ++generation;
      try {
        const res = await fetch('http://127.0.0.1:5199/api/status', {
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.timeout(2200),
        });
        if (!res.ok) throw Error();
        const { osc, psn } = await res.json();
        const lines = [
          ['OSC', osc],
          ['PosiStageNet', psn],
        ].map(
          ([label, x]) =>
            label +
            ' · ' +
            (x.listening ? 'Port ' + x.port : 'Stopped') +
            ' · ' +
            x.received +
            ' received · ' +
            x.rejected +
            ' rejected',
        );
        if (osc.desks)
          for (const r of consoleSnapshot(show, osc.desks).lines.slice(0, 12))
            lines.push(r.label + ' · ' + r.detail);
        for (const t of psn.trackers.slice(0, 8))
          lines.push(
            'Tracker ' +
              t.id +
              ' · ' +
              (t.position?.join(', ') ?? 'No position') +
              (t.stale ? ' · Stale' : ''),
          );
        if (current === generation) showMessage('Monitor snapshot · Preview only\n' + lines.join('\n'));
      } catch {
        if (current === generation)
          showMessage('Start python scripts/show_control.py on the Studio PC, then read the monitor again.');
      }
    };
}
