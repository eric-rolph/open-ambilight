import { type Show } from './model';
import {
  banks,
  bankFixtures,
  bankModes,
  configureNightfall,
  currentModes,
  isNightfallRig,
  modePreset,
  releaseSampleWheels,
} from './nightfallRig';
import { channelReport, controlPatch } from './controlPatch';
import { dialog, open, download, esc, opts, icon } from './ui';
import { touringChart } from './touring';
import { serializeTourShow } from './tourShow';
import './rigModesPanel.css';

const fmt = (n: number) => n.toLocaleString('en-US');
const color = ['#ae98f7', '#79adef', '#5adac6', '#ef96b4', '#f5bc6b', '#69bfcf', '#9ed48d'];

export function openRigModes(source: Show, apply: (next: Show) => void) {
  if (!isNightfallRig(source)) throw Error('Choose Audio source → Inside Nightfall → Compare fixture modes to use this patch.');
  const original = controlPatch(source),
    catalog = bankModes();
  const released = releaseSampleWheels(source);
  let choices = currentModes(source),
    draft: Show | undefined;
  open(
    'Nightfall · Touring modes',
    `
    <div class="rm-top">
      <div>Current patch <strong>${fmt(original.slots)} slots · ${original.universes} universes</strong></div>
      <div class="rm-presets" aria-label="Mode presets" role="group">
        <button id="rm-full">Extended</button><button id="rm-small">Compact</button>
      </div>
    </div>
    <div id="rm-scroll">
      <div id="rm-summary" aria-live="polite"></div>
      <div class="rm-row rm-head"><span>Bank</span><span>Mode</span><span>DMX range</span><span>Slots per unit</span></div>
      <div id="rm-rows">${banks
        .map((b, i) => {
          const p = catalog.get(b.modes[0])!;
          const url = touringChart(p)?.url ?? 'https://support.enttec.com/user-manuals/pixelator-mini';
          const list = Object.fromEntries(b.modes.map((key) => [key, catalog.get(key)!.mode]));
          return `<div class="rm-row" style="--bank:${color[i]}">
          <div class="rm-label"><strong>${b.label}</strong><small>${b.count} ${'cells' in b ? 'segments' : 'fixtures'}</small></div>
          <div class="rm-manual">
            <a target="_blank" rel="noopener noreferrer" href="${esc(url)}" title="Manufacturer reference">${esc(p.manufacturer + ' ' + p.name)} ↗</a>
            ${b.modes.length > 1 ? `<select id="rm-${b.key}" aria-label="${b.label} mode">${opts(list, choices[b.key])}</select>` : `<small>${esc(p.mode)}</small>`}
          </div>
          <div id="rm-u-${b.key}"></div><div id="rm-slots-${b.key}"></div>
        </div>`;
        })
        .join('')}</div>
      <p id="rm-error" role="alert" hidden></p>
      <label class="rm-aim"><input type="checkbox" id="rm-aim" ${source.outputAimPreview ? 'checked' : ''}>
        <span>Preview DMX aim <small>Use the output motor targets. Audience sweeps stay in the design view only.</small></span>
      </label>
      ${
        released
          ? `<label class="rm-aim"><input type="checkbox" id="rm-release">
        <span>Remove demo wheel cues <small>Free the timing for a new score. Keep the rig and all other looks.</small></span>
      </label>`
          : ''
      }
      <details><summary>What changes when I apply this patch?</summary>
        <p>Changing fixture modes repatches all seven banks from U1, replacing manual addresses. Preview and score changes alone keep your addresses. Each 128-pixel run occupies a separate universe in the touring layout. The 48 rails use 20-cell RGBW bars. Wall and apron rows represent logical port segments. Verify your decoder ports and cable order.</p>
        <p>Timeline, fixture IDs, existing mute states and seat views stay intact. Matched preview uses schematic gobo patterns. Lens focus is normalized travel. Load figures are estimates. Verify power, circuits, firmware, modes and routes separately before output.</p>
      </details>
    </div>
    <div class="rm-foot">
      <button id="rm-json" class="box">${icon('Download', 14)} Channel audit</button>
      <button id="rm-show" class="box">Save show</button>
      <span id="rm-changes" role="status"></span>
      <button data-act="close">Cancel</button><button id="rm-apply" class="primary">Apply patch</button>
    </div>`,
  );
  dialog.classList.add('rm-dialog');
  const el = (id: string) => dialog.querySelector<HTMLElement>('#rm-' + id)!;
  const buttons = ['json', 'show', 'apply'].map((id) => el(id) as HTMLButtonElement);
  const error = (e: unknown) => {
    el('error').textContent = e instanceof Error ? e.message : String(e);
    el('error').hidden = false;
    el('error').scrollIntoView({ block: 'nearest' });
  };
  const refresh = () => {
    draft = undefined;
    buttons.forEach((b) => (b.disabled = true));
    el('summary').textContent = '';
    el('changes').textContent = '';
    el('error').hidden = true;
    for (const b of banks) {
      if (b.modes.length > 1) (el(b.key) as HTMLSelectElement).value = choices[b.key];
      el('u-' + b.key).textContent = el('slots-' + b.key).textContent = '—';
    }
    for (const small of [false, true]) {
      const preset = modePreset(small);
      el(small ? 'small' : 'full').setAttribute(
        'aria-pressed',
        String(banks.every((b) => choices[b.key] === preset[b.key])),
      );
    }
    try {
      const next = configureNightfall(source, choices),
        report = controlPatch(next);
      if (released && (el('release') as HTMLInputElement).checked) next.cues = released;
      if ((el('aim') as HTMLInputElement).checked) next.outputAimPreview = true;
      else delete next.outputAimPreview;
      const count = report.universes;
      const moved = next.fixtures.filter((f, i) => {
        const old = source.fixtures[i];
        return f.dmxUniverse !== old.dmxUniverse || f.dmxChannel !== old.dmxChannel;
      }).length;
      el('changes').textContent = moved
        ? `${moved} fixture ${moved === 1 ? 'address changes' : 'addresses change'} · Repatch from U1`
        : 'Addresses unchanged · Undo available';
      el('changes').classList.toggle('rm-repatch', !!moved);
      const strip = banks
        .map((b, i) => {
          const units = bankFixtures(next, b);
          const universes = new Set(units.map((f) => f.dmxUniverse));
          const from = Math.min(...universes),
            to = Math.max(...universes);
          const range =
            universes.size === to - from + 1
              ? 'U' + from + (from === to ? '' : '–' + to)
              : universes.size + ' universes';
          const g = report.groups.find((row) => units.includes(next.fixtures[row.first - 1]))!;
          const n = g.slots / b.count,
            driven = (g.slots - g.fixed - g.off) / b.count;
          el('u-' + b.key).innerHTML = `<strong>${range}</strong><small>${fmt(g.slots)} slots</small>`;
          el('slots-' + b.key).innerHTML =
            `<strong>${driven} / ${n} mapped</strong><small>${g.fixed / b.count} fixed or held · ${g.off / b.count} off</small>`;
          return `<i title="${b.label} · ${range}" style="flex:${universes.size};background:${color[i]}"></i>`;
        })
        .join('');
      el('summary').innerHTML =
        `<div class="rm-count"><strong>${count} universes</strong> <span>${fmt(report.slots)} assigned slots · ${fmt(report.slots - report.fixed - report.off)} mapped</span></div>
        <div class="rm-strip" aria-hidden="true">${strip}</div>
        <div class="rm-count"><span>${fmt(report.held)} held · ${fmt(report.fixed - report.held)} fixed · ${fmt(report.off)} off</span><b>${report.muted} muted · ${report.generic} generic</b></div>`;
      draft = next;
      buttons.forEach((b) => (b.disabled = false));
      buttons[2].disabled = JSON.stringify(source) === JSON.stringify(next);
    } catch (e) {
      error(e);
    }
  };
  for (const b of banks)
    if (b.modes.length > 1) {
      const input = el(b.key) as HTMLSelectElement;
      input.onchange = () => {
        choices[b.key] = input.value;
        refresh();
      };
    }
  el('full').onclick = () => {
    choices = modePreset();
    refresh();
  };
  el('small').onclick = () => {
    choices = modePreset(true);
    refresh();
  };
  el('aim').onchange = refresh;
  if (released) el('release').onchange = refresh;
  el('json').onclick = () => {
    try {
      if (draft) download('Nightfall.channel-audit.json', channelReport(draft));
    } catch (e) {
      error(e);
    }
  };
  el('show').onclick = () => {
    try {
      if (draft) download('Nightfall.touring.show.json', serializeTourShow(draft));
    } catch (e) {
      error(e);
    }
  };
  el('apply').onclick = () => {
    try {
      if (draft) {
        apply(draft);
        dialog.close();
      }
    } catch (e) {
      error(e);
    }
  };
  refresh();
}
