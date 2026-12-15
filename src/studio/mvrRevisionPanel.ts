import { byId, dialog, download, esc, icon, open } from './ui';
import type { Show } from './model';
import type { MvrRevision } from './mvrRevision';
import './mvrRevision.css';

export function openMvrRevision(source: File | undefined, current: () => Show) {
  const show = current();
  const stamp = JSON.stringify([show.fixtures, show.venue]);
  open(
    'Update an MVR plot',
    `
    <div class="mr-source"><div>${icon('Box', 22)}</div><div><strong id="mr-name"></strong><small id="mr-summary"></small></div>
      <input id="mr-file" type="file" accept=".mvr" hidden><button class="box" type="button" id="mr-pick">Choose original</button>
    </div>
    <p>Review names, addresses and placement. Share the changes with someone who already has the source plot.</p>
    <p id="mr-state" role="status"></p><div id="mr-review"></div>
    <p><b>Changes only</b> includes fixture UUIDs and new values. <b>Revised MVR</b> also includes the original models, profiles and attachments. Check redistribution rights before sharing.</p>
    <footer><p>Save your Studio show separately for cues, focus, output settings and local scenery.</p>
    <button class="box" type="button" id="mr-changes" disabled>${icon('FileText')}Changes only · JSON</button>
    <button class="primary" type="button" id="mr-download" disabled>${icon('Download')}Save revised MVR</button></footer>`,
    true,
  );
  dialog.classList.add('mr-panel');
  const picker = byId<HTMLInputElement>('mr-file');
  const target = byId<HTMLButtonElement>('mr-download');
  const report = byId<HTMLButtonElement>('mr-changes');
  const state = byId('mr-state'),
    review = byId('mr-review');
  let runner: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function release() {
    clearTimeout(timer);
    runner?.terminate();
    runner = undefined;
  }
  function note(msg: string, problem = false) {
    state.classList.toggle('mr-error', problem);
    state.textContent = msg;
  }
  function display(data: MvrRevision, file: File) {
    const { changes, bytes } = data;
    byId('mr-summary').textContent =
      data.count +
      (data.count === 1 ? ' fixture · ' : ' fixtures · ') +
      (data.patchRows !== data.count ? data.patchRows + ' patch rows · ' : '') +
      data.profiles +
      ' profiles · ' +
      data.layers +
      ' layers · ' +
      data.scenery +
      ' scene objects';
    if (!bytes || !changes.length) {
      note('No changes to names, addresses or placement. Keep the original MVR.');
      return;
    }
    const count = changes.length;
    const moves = changes.filter((c) => c.position).length;
    const patch = changes.filter((c) => c.patch).length;
    const labels = changes.filter((c) => c.rename).length;
    note(
      'Verified ' +
        count +
        ' changed fixture' +
        (count === 1 ? '' : 's') +
        ' · ' +
        moves +
        ' moved or rotated · ' +
        patch +
        ' repatched · ' +
        labels +
        ' renamed',
    );
    review.innerHTML = `<div class="mr-list" tabindex="0" aria-label="Changes to the original plot"><div class="mr-head"><span>Fixture ID</span><span>Original fixture</span><span>Proposed changes</span></div>${changes
      .map(
        (c) => `<div>
      <span>${esc(c.number)}</span><b>${esc(c.name)}</b>
      <div>${[
        ['Name', c.rename],
        ['Address', c.patch],
        ['Placement', c.position],
      ]
        .filter((x) => x[1])
        .map(([k, v]) => `<p><small>${k}</small> ${esc(v!)}</p>`)
        .join('')}</div>
    </div>`,
      )
      .join('')}</div>`;
    target.disabled = report.disabled = false;
    const save = (changesOnly: boolean) => {
      try {
        const now = current();
        if (stamp !== JSON.stringify([now.fixtures, now.venue]))
          throw Error('The plot changed during review. Reopen the comparison.');
        if (changesOnly) download('plot-changes.json', JSON.stringify(data.report, null, 2));
        else download(file.name.replace(/\.mvr$/i, '') + ' · revised.mvr', bytes, 'application/zip');
      } catch (error) {
        note(error instanceof Error ? error.message : 'Unable to save this revision.', true);
        target.disabled = report.disabled = true;
      }
    };
    report.onclick = () => save(true);
    target.onclick = () => save(false);
  }
  function compare(file: File) {
    release();
    byId('mr-name').textContent = file.name;
    byId('mr-summary').textContent = 'Source MVR · ' + (file.size / 1048576).toFixed(2) + ' MiB';
    byId('mr-pick').textContent = 'Change file';
    target.disabled = report.disabled = true;
    target.onclick = report.onclick = null;
    review.replaceChildren();
    if (file.size > 128 * 1024 * 1024) return note('Choose an MVR up to 128 MiB.', true);
    note('Matching fixtures and checking the revised archive…');
    try {
      const job = (runner = new Worker(new URL('./mvrRevision.worker.ts', import.meta.url), {
        type: 'module',
      }));
      const fail = (msg: string) => {
        if (runner !== job) return;
        release();
        note(msg, true);
      };
      job.onerror = () => fail('The file check stopped. Reopen the original MVR.');
      job.onmessageerror = () => fail('Could not read the revised file.');
      job.onmessage = ({ data }) => {
        if (runner !== job) return;
        if (!data.result) return fail(data.error || 'Could not compare the MVR.');
        release();
        display(data.result, file);
      };
      timer = setTimeout(() => fail('Processing timed out. Try a smaller MVR.'), 60000);
      job.postMessage({ file, fixtures: show.fixtures, venue: show.venue });
    } catch (error) {
      release();
      note(error instanceof Error ? error.message : 'The file check could not start.', true);
    }
  }
  byId('mr-pick').onclick = () => {
    picker.value = '';
    picker.click();
  };
  picker.onchange = () => {
    const file = picker.files?.[0];
    if (file) compare(file);
  };
  dialog.addEventListener(
    'close',
    () => {
      release();
      target.onclick = report.onclick = null;
      picker.onchange = null;
    },
    { once: true },
  );
  if (source) compare(source);
  else {
    byId('mr-name').textContent = 'Select the original MVR';
    byId('mr-summary').textContent = show.fixtures.length + ' fixtures in Studio';
    note('Choose the same file you imported. The original stays untouched.');
  }
}
