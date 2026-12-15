import { exportOtio } from './otio';
import { open, dialog, esc, download, opts, icon, field } from './ui';
import type { Show } from './model';
import {
  exportBundle,
  readBundle,
  importBundle,
  productionZip,
  effectsCsv,
  effectsVtt,
  effectsMidi,
  powerCsv,
  playbacksCsv,
  libraryCsv,
  circuitsCsv,
  bundleSummary,
  type BundleKind,
  type ProductionBundle,
} from './bundle';

const labels: Record<BundleKind, string> = {
  show: 'Whole production',
  rig: 'Rig, profiles & set',
  cues: 'Scenes & cue stack',
  library: 'Palette library',
  playbacks: 'Playbacks & take',
  effects: 'Visual effects',
  set: 'Stage geometry',
  power: 'Electrics',
};
const count = (items: unknown[] | undefined, noun: string) =>
  `${items?.length ?? 0} ${noun}${items?.length === 1 ? '' : 's'}`;
const desc = (s: Show) =>
  [
    count(s.fixtures, 'fixture'),
    count(s.cues, 'cue'),
    count(s.library, 'palette'),
    count(s.executors, 'playback'),
    count(s.take, 'recorded event'),
    (s.effects?.length ?? 0) + ' FX',
    count(s.set, 'object'),
    +s.duration.toFixed(2) + ' s',
  ].join(' · ');
export function openPackages(s: Show, selected: number, apply: (draft: Show, whole: boolean) => void) {
  const numeric = (id: string, n: number, max: number) =>
    `<input id="pkg-${id}" type="number" min="1" max="${max}" step="1" value="${n}">`;
  const btn = (id: string, title: string) =>
    `<button id="pkg-${id}" class="box" type="button">${icon('Download', 15)}${title}</button>`;
  open(
    'Production exchange',
    `<div class="pkg">
 <strong>${esc(s.name)}</strong><p>${desc(s)}</p>
 <div class="pkg-row">${btn('archive', 'Production ZIP')}<button type="button" class="box" data-act="exchange">${icon('FolderOpen',15)} File exchange</button><button class="box" type="button" id="pkg-open">${icon('Upload', 15)} Import package</button><input id="pkg-file" type="file" hidden accept=".json,.zip,.otio"></div>
 <p>The ZIP includes Studio JSON, reusable modules and crew paperwork. Media and device connections stay local. Check sharing rights for scenery, profiles and show content before distributing files.</p>
 <div id="pkg-review" hidden></div>
 <h3>Export a module</h3>
 <div class="pkg-row"><select id="pkg-kind" aria-label="Module type">${opts(labels, 'rig')}</select>${btn('save', 'Save JSON')}</div>
 <div id="pkg-range" hidden><div class="pkg-row">${field('First cue', numeric('first', selected + 1, s.cues.length))}${field('Last cue', numeric('last', selected + 1, s.cues.length))}</div><p>Use the same number twice to export a single scene.</p></div>
 <div id="pkg-take-row" hidden><label><input id="pkg-include-take" type="checkbox" checked> Include recorded take (${s.take?.length ?? 0} events)</label></div>
 <h3>Playbacks &amp; palettes</h3><div class="pkg-row">${btn('playback-csv', 'Playback CSV')}${btn('library-csv', 'Palette CSV')}</div>
 <p>Cues and playbacks carry their linked palettes. Choose Palette library above to export every entry.</p>
 <p>Print slots, steps and fixture targets for the crew. To copy the bank, export Playbacks &amp; take above. Recordings stay idle until you enable replay in Preview.</p>
 <h3>Special effects</h3><p>Visual references and timeline markers only. No device commands or MIDI notes.</p>
 <div class="pkg-row">${btn('csv', 'FX CSV')}${btn('vtt', 'WebVTT')}${btn('midi', 'MIDI markers')}${btn('otio', 'OpenTimelineIO')}</div><p>Use Import package to bring a Studio .otio edit back into the timeline. Preserve Studio clip metadata.</p>
 <h3>Electrics</h3><div class="pkg-row">${btn('load', 'Fixture loads')}${btn('power', 'Circuits CSV')}</div>
 <p>Estimates use the planned watts and cable lengths entered for each fixture.</p>
 <p role="alert" class="warn" id="pkg-error" hidden></p></div>`,
  );
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#pkg-' + id)!;
  const input = (id: string) => $<HTMLInputElement>(id);
  const alert = $('error'),
    file = input('file'),
    review = $('review');
  function fail(e?: unknown) {
    alert.hidden = !e;
    alert.textContent = e instanceof Error ? e.message : e ? String(e) : '';
    if (e) alert.scrollIntoView({ block: 'nearest' });
  }
  function handle(id: string, f: () => void) {
    $(id).onclick = () => {
      try {
        fail();
        f();
      } catch (e) {
        fail(e);
      }
    };
  }
  handle('archive', () => download(s.name + '.production.zip', productionZip(s), 'application/zip'));
  handle('csv', () => download(s.name + '.fx.csv', effectsCsv(s), 'text/csv'));
  handle('playback-csv', () => download(s.name + '.playbacks.csv', playbacksCsv(s), 'text/csv'));
  handle('library-csv', () => download(s.name + '.library.csv', libraryCsv(s), 'text/csv'));
  handle('otio', () => download(s.name + '.otio', exportOtio(s), 'application/json'));
  handle('midi', () => download(s.name + '.fx.mid', effectsMidi(s), 'audio/midi'));
  handle('vtt', () => download(s.name + '.fx.vtt', effectsVtt(s), 'text/vtt'));
  handle('load', () => download(s.name + '.loads.csv', powerCsv(s), 'text/csv'));
  handle('power', () => download(s.name + '.circuits.csv', circuitsCsv(s), 'text/csv'));
  handle('open', () => file.click());
  const kind = () => input('kind').value as BundleKind;
  $('kind').onchange = () => {
    $('range').hidden = kind() !== 'cues';
    $('take-row').hidden = kind() !== 'playbacks' || !s.take?.length;
  };
  handle('save', () =>
    download(
      s.name + '.' + kind() + '.json',
      exportBundle(
        kind() === 'playbacks' && !input('include-take').checked ? { ...s, take: undefined } : s,
        kind(),
        kind() === 'cues' ? { first: +input('first').value, last: +input('last').value } : undefined,
      ),
    ),
  );
  function showImport(b: ProductionBundle) {
    const k = b.kind,
      timed = k === 'cues' || k === 'effects';
    const mode =
      k === 'power'
        ? { replace: 'Update matches', append: 'Fill blank circuits' }
        : k === 'library'
          ? { append: 'Append independent copies', replace: 'Update matching IDs' }
          : { replace: 'Replace ' + labels[k].toLowerCase(), append: 'Append' };
    review.hidden = false;
    review.innerHTML = `<h3>Review · ${labels[k]}</h3><strong>${esc(b.name)}</strong><p>${esc(bundleSummary(b))}</p>
  ${k === 'show' ? '<p>This will replace the entire project and clear local media routing.</p>' : `<div class="pkg-row"><select aria-label="Import mode" id="pkg-mode">${opts(mode, k === 'library' ? 'append' : 'replace')}</select>${timed ? `<label id="pkg-at-row" hidden>Start · s <input type="number" step=".001" id="pkg-at" min="0" max="86400" value="${s.duration}"></label>` : ''}</div>`}
  ${k === 'library' ? '<p>Append leaves existing links unchanged. Update changes linked cues and playback steps wherever the palette ID and type match. Both modes keep unrelated entries.</p>' : ''}
  ${k === 'playbacks' ? '<p>Replace clears the current bank and recording. Append keeps existing playbacks and places conflicts in free slots. Recorded times stay in seconds from zero.</p>' : ''}
  ${b.kind === 'playbacks' && b.take?.length ? '<label><input type="checkbox" id="pkg-with-take" checked> Import recorded take</label>' : ''}
  ${['rig', 'power', 'set', 'cues', 'playbacks', 'library'].includes(k) ? '<label><input type="checkbox" id="pkg-omit"> Skip unresolved fixture references</label>' : ''}
  ${['show', 'rig'].includes(k) ? '<label><input type="checkbox" id="pkg-patch"> Repatch imported fixtures</label>' : ''}
  <p id="pkg-result" role="status"></p>
  <button type="button" class="primary" id="pkg-apply">${icon('Check')} Apply import</button>`;
    const ok = $<HTMLButtonElement>('apply');
    function preview() {
      const append = input('mode')?.value === 'append',
        warnings: string[] = [];
      if (timed) $('at-row').hidden = !append;
      try {
        const source =
          b.kind === 'playbacks' && b.take?.length && !input('with-take').checked
            ? { ...b, take: undefined }
            : b;
        const next = importBundle(s, source, {
          mode: append ? 'append' : 'replace',
          at: append && timed ? input('at').valueAsNumber : undefined,
          reconcile: input('omit')?.checked ? 'omit' : 'strict',
          repatch: input('patch')?.checked,
          warnings,
        });
        $('result').textContent = ['After import · ' + desc(next), ...warnings].join('\n');
        ok.disabled = false;
        handle('apply', () => {
          apply(next, k === 'show');
          dialog.close();
        });
      } catch (e) {
        ok.disabled = true;
        $('result').textContent = (e as Error).message;
      }
    }
    review.oninput = (e) => {
      if (e.target === input('mode') && k === 'rig')
        input('patch').checked = input('mode').value === 'append';
      preview();
    };
    preview();
    ok.scrollIntoView({ block: 'nearest' });
  }
  file.onchange = async () => {
    const value = file.files?.[0];
    file.value = '';
    if (!value) return;
    review.hidden = true;
    fail();
    try {
      const b = await readBundle(value);
      if (file.isConnected && dialog.open) showImport(b);
    } catch (e) {
      if (file.isConnected) fail(e);
    }
  };
}
