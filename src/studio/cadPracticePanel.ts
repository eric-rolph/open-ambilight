import { productionNightfall } from './nightfallRig';
import { readMvrFile } from './mvrReader';
import { applyCadRevision, defaultCad } from './mvrCad';
import { practiceArchive, practiceDrawings } from './cadPractice';
import { cadAudition } from './cadAudition';
import { auditionControls } from './cadAuditionControls';
import { drawMvr } from './mvrDrawing';
import { dialog, download, esc, icon, open } from './ui';
import './mvrImport.css';

// Standalone sample with no project, persistence, media or output callbacks.
export async function openCadPractice() {
  open('Compare stages · Nightfall', '<div id="mi-body"><p role="status">Preparing two practice drawings and checking 400 fixture profiles…</p></div>');
  dialog.classList.add('mi-panel');
  const host = dialog.querySelector<HTMLElement>('#mi-body')!;
  const get = <T extends HTMLElement = HTMLElement>(key: string) => host.querySelector<T>('#mi-' + key)!;
  const control = new AbortController();
  const { signal } = control;
  dialog.addEventListener('close', () => {
    control.abort();
    host.replaceChildren();
  }, { once: true });
  try {
    // Let the dialog paint before building the two local archives.
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    if (signal.aborted || !host.isConnected) return;
    const show = productionNightfall(false, 'redrocks');
    const files = practiceDrawings(show);
    const read = (name: string, data: Uint8Array<ArrayBuffer>) =>
      readMvrFile(new File([data], name), show.venue, signal, show.fixtures);
    const [base, returned] = await Promise.all([read('Original.mvr', files.original), read('Lower heads.mvr', files.returned)]);
    if (signal.aborted || !host.isConnected) return;
    const revision = applyCadRevision(show, returned, { ...defaultCad, base });
    if (revision.changed !== 24 || revision.unresolved || revision.matched !== 400)
      throw Error('The practice drawings no longer match the sample rig.');
    const rows = revision.impact.rows.filter(r => r.slot === undefined);
    if (!rows.some(row => row.index === 6)) throw Error('Cue 7 is missing from the revised example.');
    const moved = new Set(revision.differences.filter(d => d.selected).map(d => show.fixtures[d.row].id));
    host.innerHTML = `<div id="mi-exercise">
      <div><strong>What changes if one row moves?</strong>
      <p>24 lights move down 3 m. The truss stays put. Try Split view, then open Inspect mounts below the stage.</p></div>
      <label><input type="checkbox" id="mi-lower" checked> Lower 24 lights</label>
    </div>
    ${auditionControls('', true)}
    <footer><span>Practice only · Your show stays open</span>
      <button type="button" class="box" id="mi-kit" title="Download a ZIP with the sample show and both MVR files">${icon('Download', 14)} Practice files</button>
      <button type="button" class="primary" data-act="close">Done</button>
    </footer>`;
    const details = get<HTMLDetailsElement>('audition');
    const lower = get<HTMLInputElement>('lower'), cue = get<HTMLSelectElement>('cue');
    cue.replaceChildren(...rows.map(r => new Option('Cue ' + (r.index + 1) + ' · ' + r.name, String(r.index))));
    cue.value = '6';
    get<HTMLInputElement>('wall').checked = true;
    const preview = cadAudition(host, show, async () => ({ audio: 'measured', sensitivity: 1 }), signal);
    const display = () => {
      if (signal.aborted || !host.isConnected) return;
      if (!details.open) return preview.close();
      const after = lower.checked ? revision.show : show;
      const changed = lower.checked ? moved : new Set<string>();
      get('impact').textContent = '400 fixture matches · ' + (lower.checked ? '24 moved' : 'Original positions on both sides');
      get('proposed-label').textContent = lower.checked ? 'Lowered row' : 'Restored';
      preview.show({
        after, row: rows[cue.selectedIndex],
        draw(a, b, owners) {
          const marks = (id?: string) => owners ? new Set(id ? [id] : []) : changed;
          drawMvr(get('before'), show.venue, [], show.fixtures, 'front', undefined, a, marks(owners?.before));
          drawMvr(get('after'), after.venue, [], after.fixtures, 'front', undefined, b, marks(owners?.after));
        },
      });
    };
    const resize = new ResizeObserver(() => {
      if (get('view-plot').getAttribute('aria-pressed') === 'true') display();
    });
    resize.observe(get('before'));
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    details.ontoggle = cue.onchange = lower.onchange = display;
    get('kit').onclick = () => download('Nightfall CAD practice.zip', practiceArchive(show, files), 'application/zip');
    get('view-stage').click();
    display();
    lower.focus({ preventScroll: true });
  } catch (err) {
    if (signal.aborted || !host.isConnected) return;
    control.abort();
    host.innerHTML = `<p role="alert">Practice unavailable. ${esc(err instanceof Error ? err.message : String(err))}</p>`;
  }
}
