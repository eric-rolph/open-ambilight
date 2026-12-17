import { type Show, validateShow } from './model';
import {
  type ShowFileStore,
  type NativeShowFile,
  type RecoveryRow,
  inspectFile,
  openStudioFile,
  showFilename,
  writeStudioFile,
} from './showFiles';
import { serializeTourShow } from './tourShow';
import { serializeAutosave } from './fixtureStorage';
import { openFrameReview } from './frameReview';
import { commonRecording } from './pairedFrames';
import type { TraceMusic } from './outputPanel';
import { clock, dialog, download, esc, icon, open, toast, type Icon } from './ui';
import './showFiles.css';

type FilePicker = {
  showOpenFilePicker?: (settings: typeof options) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (
    settings: typeof options & { suggestedName: string },
  ) => Promise<FileSystemFileHandle>;
};
const options = {
  id: 'open-ambilight-shows',
  types: [{ description: 'Open Ambilight show', accept: { 'application/json': ['.show.json'] } }],
};
const actions = { edit: 'Edit', undo: 'Undo', redo: 'Redo', checkpoint: 'Checkpoint' };
const button = (id: string, image: Icon, title: string, style = 'box') =>
  '<button type="button" class="' +
  style +
  '" data-sf="' +
  id +
  '">' +
  icon(image, 15) +
  esc(title) +
  '</button>';
const summary = (s: Show) =>
  '<strong>' +
  esc(s.name) +
  '</strong><span>' +
  s.fixtures.length.toLocaleString() +
  ' fixtures · ' +
  s.cues.length +
  ' cues · ' +
  clock(s.duration) +
  '</span>';
const date = (r: RecoveryRow) => new Date(r.created).toLocaleString();

type Copy = { show: Show; file?: NativeShowFile; row?: RecoveryRow; description: string };
const label = (copy: Copy) => copy.row ? '#' + copy.row.id + ' · ' + copy.show.name : copy.description;

export function openShowFiles(
  store: ShowFileStore, current: () => Show, replace: (show: Show) => void,
  preview: { music: TraceMusic; at: number },
) {
  const source = current(),
    baseline = serializeAutosave(source);
  const picker: FilePicker = window as unknown as FilePicker;
  const supportsSave = !!picker.showSaveFilePicker;
  open(
    'Show files & recovery',
    `
    <div id="sf-files">
      <div class="sf-current">${icon('FileText', 24)}<div>${summary(source)}<small id="sf-linked"></small></div></div>
      <div class="sf-tools">
        ${button('open', 'FolderOpen', 'Open show')}
        ${supportsSave ? button('save', 'Save', 'Save as…', 'primary') : ''}
        ${button('update', 'Save', 'Update file')}
        ${button('download', 'Download', supportsSave ? 'Download copy' : 'Download show', 'box')}
        <input type="file" id="sf-source" accept=".json" hidden>
      </div>
      <p>Studio .show.json files contain the editable design. Keep media separately.
       ${supportsSave ? 'Only Save as and Update file write to disk.' : 'Use Download to save a separate copy in this browser.'}</p>
      <div id="sf-status" role="status" aria-live="polite"></div>
      <div id="sf-reference" hidden></div>
      <div id="sf-review" hidden></div>
      <div class="sf-bar"><h3>${icon('History', 16)} Recovery copies</h3>${button('checkpoint', 'Plus', 'Checkpoint')}</div>
      <p>Saved in this browser after edits, undo and redo. Up to 16 copies per workspace share a rolling browser limit. Clearing site data removes them.</p>
      <div class="sf-bar"><label><input type="checkbox" id="sf-all"> All Studio workspaces</label>${button('refresh', 'RotateCcw', 'Refresh', '')}</div>
      <div id="sf-list">Checking recovery storage…</div>
    </div>`,
    true,
  );
  const root = dialog.querySelector<HTMLElement>('#sf-files')!;
  const get = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>('#sf-' + key)!;
  const control = (key: string) => root.querySelector<HTMLButtonElement>('[data-sf="' + key + '"]')!;
  const all = get<HTMLInputElement>('all');
  const fileInput = get<HTMLInputElement>('source');
  const review = get('review');
  const reference = get('reference');
  let busy = false, pending: Copy | undefined, pinned: Copy | undefined;
  let at = preview.at;
  let rows: RecoveryRow[] = [];
  const active = () => dialog.open && root.isConnected;
  function check() {
    if (!active() || serializeAutosave(current()) !== baseline)
      throw Error('Studio changed. Close this panel and review again.');
  }
  function linked() {
    const file = store.linked;
    get('linked').textContent = file ? 'Linked to ' + file.handle.name : 'No file linked';
    control('update').hidden = !file;
  }
  function message(info: string, bad = false) {
    get('status').classList.toggle('sf-error', bad);
    get('status').textContent = info;
  }
  function list() {
    const items = rows.filter((r) => r.project === store.project || all.checked);
    const list = get('list');
    list.innerHTML =
      items
        .map(
          (r) => `<div class="sf-copy">
      <div><strong>${esc(r.name)}</strong>
      <span>${esc(date(r))} · ${actions[r.action]} · #${r.id}</span>
      <small>${esc(r.fixtures)} fixtures · ${esc(r.cues)} cues${r.project !== store.project ? ' · Other workspace' : ''}${!r.local && r.action !== 'checkpoint' ? ' · Browser fallback' : ''}</small></div>
      ${button('review-' + r.id, 'Eye', 'Review')}
    </div>`,
        )
        .join('') || '<p>No recovery copies here yet. Choose Checkpoint to keep this version.</p>';
  }
  async function refresh() {
    try {
      rows = await store.list();
      if (active()) list();
    } catch {
      get('list').textContent = 'Recovery storage is unavailable. Save a file before closing Studio.';
    }
  }
  function discard() {
    pending = undefined;
    review.replaceChildren();
    review.hidden = true;
  }
  function pin(copy?: Copy) {
    pinned = copy;
    reference.hidden = !copy;
    reference.innerHTML = copy ? `<div><strong>A · ${esc(label(copy))}</strong>
      <small>Choose a recovery copy or file for B.</small></div>
      ${button('unpin', 'X', 'Unpin')}` : '';
    if (copy) {
      discard();
      control('unpin').focus({ preventScroll: true });
      reference.scrollIntoView({ block: 'nearest' });
    } else if (pending) inspect(pending);
  }
  function inspect(copy: Copy) {
    check();
    pending = copy;
    const { show, file, description } = copy;
    review.hidden = false;
    review.innerHTML = `<p>${pinned ? 'B · ' : ''}${esc(description)}</p>
      <div>${summary(show)}</div>
      <div class="sf-tools">
        ${button('compare', 'Columns2', pinned ? 'Compare A and B' : 'Compare with current')}
        ${button('pin', 'Pin', pinned ? 'Replace A' : 'Pin as A')}
      </div>
      <p>${serializeAutosave(show) === baseline ? 'This matches the current show.' : 'Opening this copy replaces the current show. Undo restores it.'}</p>
      <div class="sf-tools">${button('apply', 'Check', file ? 'Open & link' : 'Open copy', 'primary')}${button('export', 'Download', 'Download copy')}${button('cancel', 'X', 'Cancel', '')}</div>`;
    review.scrollIntoView({ block: 'nearest' });
    control('compare').focus({ preventScroll: true });
  }
  async function verify(copy: Copy) {
    const { file, row, show } = copy;
    try {
      if (file) {
        const now = await inspectFile(file.handle);
        if (now.text !== file.text || now.modified !== file.modified)
          throw Error('The file changed after review. Open it again.');
      }
      if (row && serializeAutosave(await store.read(row)) !== serializeAutosave(show))
        throw Error('The recovery copy changed. Refresh and review it again.');
    } catch (error) {
      if (copy === pinned) throw Error('Reference A changed or expired. Unpin it or review it again.');
      throw error;
    }
    check();
  }
  async function compare(b: Copy) {
    const a = pinned;
    await Promise.all([a && verify(a), verify(b)]);
    check();
    const left = a?.show ?? structuredClone(source), right = b.show;
    const v = left.venue, w = right.venue;
    const sizesDiffer = v.width !== w.width || v.depth !== w.depth || v.height !== w.height;
    const strip = [left, right].some(s => s.fixtures.length === 1 && s.fixtures[0].kind === 'strip');
    const end = Math.min(left.duration, right.duration);
    const nightfall = commonRecording(left, right);
    // Equal durations alone don't identify a recording from another workspace.
    const linked = !!source.beatSha256 && [left, right].every(s =>
      s.beatSha256 === source.beatSha256 && s.duration === source.duration);
    const hints = ['Preview only. Choose Back to review to keep this time for the next comparison.'];
    if (sizesDiffer) hints.push('The stage sizes differ. Fixture pixels align rows by fixture ID.');
    if (!linked && !nightfall) hints.push('No shared recording verified. Comparing by elapsed time with neutral audio.');
    if (left.duration !== right.duration) hints.push('Comparison ends at ' + clock(end, true) + '.');
    openFrameReview({
      original: left, originalLabel: a ? label(a) : 'Current show', draft: right, name: label(b),
      source: linked ? source : left, camera: sizesDiffer || strip ? 'pixels' : 'front',
      at: Math.max(0, Math.min(at, end - .001)), initialLayout: 'pair', versions: [],
      music: linked ? preview.music : async () => ({ audio: nightfall ? 'measured' : 'clock', sensitivity: 1 }),
      guidance: hints.join(' '), seekLabel: 'Back to review',
      seek(time) {
        if (active() && pending === b) at = time;
      },
    });
  }
  async function save(update: boolean) {
    const text = serializeTourShow(validateShow(source));
    let target: NativeShowFile;
    if (update) {
      if (!store.linked) throw Error('Open a Studio file or choose Save as first.');
      target = store.linked;
      if (
        !confirm(
          'Update “' + target.handle.name + '” with the current design? This replaces its contents on disk.',
        )
      )
        return;
      const handle = target.handle as FileSystemFileHandle & {
        requestPermission?: (options: { mode: 'readwrite' }) => Promise<PermissionState>;
      };
      if (handle.requestPermission && (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted')
        throw Error('Write access declined. Choose Save as or Download copy.');
    } else {
      const handle = await picker.showSaveFilePicker!({
        ...options,
        suggestedName: showFilename(source.name),
      });
      check();
      if (store.linked && (await handle.isSameEntry(store.linked.handle))) {
        throw Error('This file is already linked. Use Update file to check for outside changes.');
      }
      target = await inspectFile(handle);
      check();
      if (target.text && !confirm('Replace the existing show “' + handle.name + '” on disk?')) return;
    }
    const saved = await writeStudioFile(target, text, check);
    if (active()) {
      check();
      store.attach(saved);
      linked();
      message('Saved and verified · ' + saved.handle.name);
    }
  }
  async function action(id: string, file?: File) {
    if (busy || !active()) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    try {
      message('');
      if (id === 'cancel') return discard();
      if (id === 'unpin') return pin();
      if (id === 'refresh') return await refresh();
      check();
      if (id === 'compare' && pending) return await compare(pending);
      if (id === 'pin' && pending) {
        await verify(pending);
        return pin(pending);
      }
      if (id === 'apply' && pending) {
        if (pinned) await verify(pinned);
        await verify(pending);
        replace(pending.show);
        if (pending.file) store.attach(pending.file);
        else store.detach();
        if (active()) dialog.close();
        toast('Opened ' + pending.show.name);
      } else if (id === 'save' || id === 'update') {
        await save(id === 'update');
      } else if (id === 'download' || id === 'export') {
        const show = id === 'export' && pending ? pending.show : source;
        download(showFilename(show.name), serializeTourShow(show));
      } else if (id === 'checkpoint') {
        await store.checkpoint(source);
        message('Checkpoint saved in this browser.');
        await refresh();
      } else if (id.startsWith('review-')) {
        const row = rows.find((r) => r.id === Number(id.slice(7)));
        if (!row) throw Error('Refresh the recovery copies and try again.');
        discard();
        inspect({ show: await store.read(row), row, description: '#' + row.id + ' · ' + actions[row.action] + ' · ' + date(row) });
      } else if (id === 'open') {
        discard();
        if (file) {
          const { show } = await openStudioFile(file);
          inspect({ show, description: file.name });
        } else if (picker.showOpenFilePicker) {
          const [handle] = await picker.showOpenFilePicker(options);
          if (!handle) return;
          const data = await handle.getFile();
          const { show, text } = await openStudioFile(data);
          inspect({ show, description: data.name, file: { handle, text, modified: data.lastModified } });
        } else {
          fileInput.value = '';
          fileInput.click();
        }
      }
    } catch (error) {
      if (!active()) return;
      if ((error as Error).name === 'AbortError') message('Canceled.');
      else message(error instanceof Error ? error.message : 'File operation failed. Try again.', true);
    } finally {
      busy = false;
      root.removeAttribute('aria-busy');
    }
  }
  root.onclick = (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-sf]');
    if (btn) void action(btn.dataset.sf!);
  };
  fileInput.onchange = () => {
    if (fileInput.files?.[0]) void action('open', fileInput.files[0]);
  };
  all.onchange = list;
  linked();
  void refresh();
}
