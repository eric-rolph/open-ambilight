import { swatches } from './arcGraph';
import {
  readRehearsal, readVersions, rehearsalBase, removeVersion, saveVersion, writeRehearsal,
  type Rehearsal, type SessionDraft, type Version,
} from './assistantVersions';
import type { Show } from './model';
import type { SongMap } from './songScan';
import { clock, dialog, download, esc, icon } from './ui';

type Config = {
  show: Show;
  map?: SongMap;
  projectKey: string;
  factory: boolean;
  restore: (draft: Rehearsal, history?: SessionDraft, compare?: boolean) => void;
};

export function rehearsalShelf({ show, projectKey, map, factory, restore }: Config) {
  const find = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#sa-' + id)!;
  const shelf = find('shelf'), saved = find('saved'), storage = find('storage');
  const recovery = find('recovery'), toggle = find('versions');
  const state = find('saved-state'), lines = find<HTMLTextAreaElement>('lines');
  const name = find<HTMLInputElement>('name'), keep = find<HTMLButtonElement>('keep');
  const compare = find<HTMLSelectElement>('compare');
  let base: string | undefined, versions: Version[] = [];
  let current: Pick<Version, 'draft' | 'cue' | 'time' | 'colors'> | undefined;
  let working: SessionDraft | undefined, discarded = false, saving = false;
  let unavailable = '', sessionError = '';
  const fallback = 'Use Save to download steps.';
  function status(message = '', failed = false) {
    storage.classList.toggle('sa-failed', failed || !!sessionError || !!unavailable);
    storage.textContent = [message, sessionError, unavailable].filter(Boolean).join(' ') ||
      (current ? 'Save this preview to compare it with another version.' : 'Preview your steps to save a version.');
    keep.disabled = !base || !current || !!unavailable || saving;
    toggle.title = storage.textContent;
    const pending = !current && !!lines.value.trim();
    state.classList.toggle('sa-failed', pending || !!sessionError);
    state.textContent = pending ? 'Unpreviewed edits' : current ?
      (sessionError || !base ? 'Save steps to keep' : 'Draft in this tab') : '';
    state.title = pending ? 'Preview your steps or download them before closing.' :
      'Esc keeps the last preview. Cancel discards this draft.';
  }

  function open(on: boolean) {
    shelf.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
    if (on) {
      shelf.scrollIntoView({ block: 'start' });
      if (current) name.focus({ preventScroll: true });
    }
  }
  toggle.onclick = () => open(!!shelf.hidden);
  find('hide-shelf').onclick = () => { open(false); toggle.focus(); };

  function render() {
    const matching = versions.filter(v => v.base === base);
    const active = current && matching.find(v => v.draft.text === current!.draft.text &&
      JSON.stringify(v.draft.pos) === JSON.stringify(current!.draft.pos) &&
      JSON.stringify(v.draft.focus) === JSON.stringify(current!.draft.focus));
    compare.hidden = !matching.length;
    compare.replaceChildren(new Option(current ? 'Working draft' : 'Load version', ''),
      ...matching.map(v => new Option(v.name, v.name)));
    compare.options[0].disabled = true;
    compare.value = active?.name ?? '';
    compare.title = active?.name ?? 'Switch saved versions at the current time';
    toggle.innerHTML = icon('History') + 'Versions' + (versions.length ? ` <b>${versions.length}</b>` : '');
    saved.innerHTML = versions.map((v, i) => {
      const same = v.base === base;
      const label = same ? 'Cue ' + (v.cue + 1) + ' · ' + clock(v.time, true) : 'Show changed · export only';
      return `<div class="sa-version">
        <button type="button" data-load="${i}" aria-pressed="${v === active}" ${same ? '' : 'disabled'}>
          <i style="background:linear-gradient(110deg,${v.colors.join(',')})"></i>
          <span>${esc(v.name)}<small>${label}</small></span>
        </button>
        <button type="button" data-export="${i}" title="Download steps" aria-label="Download ${esc(v.name)} steps">${icon('Download')}</button>
        <button type="button" data-remove="${i}" title="Remove version" aria-label="Remove ${esc(v.name)}">${icon('Trash2')}</button>
      </div>`;
    }).join('');
    status();
  }

  function load(version: Version, atPosition = false) {
    if (version.base !== base) return;
    try {
      restore(version.draft, undefined, atPosition);
      open(false);
    } catch (e) {
      render();
      open(true);
      status(e instanceof Error ? e.message : 'Could not preview this version.', true);
    }
  }
  compare.onchange = () => {
    const selected = versions.find(v => v.base === base && v.name === compare.value);
    if (selected) load(selected, true);
  };
  async function refresh() {
    versions = await readVersions(projectKey);
    if (shelf.isConnected) render();
  }
  saved.onclick = async e => {
    const button = (e.target as Element).closest('button');
    if (!button || button.disabled) return;
    const { load: index, export: file, remove, confirm } = button.dataset;
    if (index !== undefined) return load(versions[+index]);
    if (file !== undefined) {
      const v = versions[+file];
      download(v.name + '.steps.txt', v.draft.text, 'text/plain;charset=utf-8');
    } else if (remove !== undefined) {
      const row = button.parentElement!;
      row.innerHTML = `<span>Remove “${esc(versions[+remove].name)}”?</span><button type="button">Keep</button>
        <button type="button" data-confirm="${remove}">Remove</button>`;
      row.querySelector('button')!.focus();
    } else if (confirm !== undefined) {
      button.disabled = true;
      try {
        await removeVersion(versions[+confirm]);
        await refresh();
      } catch {
        render();
        status('Could not remove this version. Try again.', true);
      }
    } else render();
  };
  keep.onclick = async () => {
    if (!base || !current || saving) return;
    const title = name.value.trim();
    if (!title) {
      name.focus();
      return status('Give this version a name.', true);
    }
    const snapshot = current;
    const version = { ...snapshot, project: projectKey, base, name: title, created: Date.now() };
    saving = true;
    status('Saving…');
    try {
      await saveVersion(version);
      if (name.value.trim() === title) name.value = '';
      await refresh();
      status('Saved “' + title + '” in this browser.');
      if (!shelf.hidden && current === snapshot) shelf.scrollIntoView({ block: 'start' });
    } catch (e) {
      status(e instanceof DOMException && e.name === 'ConstraintError'
        ? 'This name is already in use. Choose another name.'
        : 'Could not save the version. ' + fallback, true);
    } finally {
      saving = false;
      keep.disabled = !current || !!unavailable;
    }
  };
  name.onkeydown = e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    keep.click();
  };

  function persist() {
    recovery.hidden = true;
    if (!base) return;
    try {
      writeRehearsal(base, working);
      sessionError = '';
    } catch {
      sessionError = 'Tab recovery is unavailable. ' + fallback;
    }
  }
  function discard() {
    discarded = true;
    working = undefined;
    persist();
  }
  find('discard').onclick = discard;
  async function init() {
    try {
      base = await rehearsalBase(projectKey, show, map, factory);
    } catch {
      unavailable = 'Version matching is unavailable. ' + fallback;
      status();
      return;
    }
    if (working || discarded) persist();
    else if (shelf.isConnected) {
      try {
        const draft = readRehearsal(base);
        if (draft) {
          const focus = draft.current.focus?.first ?? draft.current.pos.cue;
          recovery.querySelector('small')!.textContent = 'Cue ' + (focus + 1) + ' · This tab';
          recovery.hidden = false;
          find('resume').onclick = () => {
            try { restore(draft.current, draft); }
            catch (e) {
              open(true);
              status(e instanceof Error ? e.message : 'Check the original selection.', true);
            }
          };
        }
      } catch {
        sessionError = 'Could not recover this tab’s draft.';
      }
    }
    try { await refresh(); }
    catch {
      unavailable = 'Local versions are unavailable. ' + fallback;
      status();
    }
  }
  void init();
  return {
    discard,
    pending() {
      if (!current) return status();
      current = undefined;
      render();
    },
    preview(value: SessionDraft, proposed?: Show, index?: number) {
      if (!shelf.hidden) open(false);
      working = value;
      current = undefined;
      if (proposed && index !== undefined) {
        const cue = proposed.cues[index];
        current = { draft: value.current, colors: swatches(cue), cue: index, time: cue.time };
      }
      persist();
      render();
    },
  };
}
