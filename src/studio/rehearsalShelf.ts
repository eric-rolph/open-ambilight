import { swatches } from './arcGraph';
import { arcOf } from './arcPlan';
import {
  readRehearsal, readVersions, rehearsalSources, musicBinding, RehearsalMusicError, removeVersion, saveVersions, writeRehearsal,
  checkAnchor, exportVersions, importVersions, packetLimit, transferSource,
  type Rehearsal, type SessionDraft, type Version,
} from './assistantVersions';
import type { Show } from './model';
import type { SongMap } from './songScan';
import type { PlanPosition, ShowPlan } from './showPlan';
import { serializeTourShow } from './tourShow';
import { clock, dialog, download, esc, icon } from './ui';

type Config = {
  show: Show;
  map?: SongMap;
  projectKey: string;
  factory: boolean;
  planSteps: (pos: PlanPosition, text: string) => ShowPlan;
  restore: (draft: Rehearsal, history?: SessionDraft, compare?: boolean) => void;
};

function thumbnail(show: Show, cue: number) {
  const target = show.cues[cue];
  const { level, motion, width } = arcOf(target);
  return { colors: swatches(target), cue, time: target.time, look: { level, motion, width } };
}

export function rehearsalShelf({ show, projectKey, map, factory, planSteps, restore }: Config) {
  const find = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#sa-' + id)!;
  const shelf = find('shelf'), saved = find('saved'), storage = find('storage');
  const recovery = find('recovery'), toggle = find('versions');
  const state = find('saved-state'), lines = find<HTMLTextAreaElement>('lines');
  const name = find<HTMLInputElement>('name'), keep = find<HTMLButtonElement>('keep');
  const compare = find<HTMLSelectElement>('compare');
  const send = find<HTMLButtonElement>('send'), receive = find<HTMLButtonElement>('receive');
  const packet = find<HTMLInputElement>('packet'), progress = find('transfer-status');
  let transferring = false;
  let base: string | undefined, versions: Version[] = [];
  let music: Awaited<ReturnType<typeof rehearsalSources>> | undefined;
  const matches = (v: Version) => v.base === base && v.score === musicBinding([v.draft], music);
  let current: Pick<Version, 'draft' | 'cue' | 'time' | 'colors' | 'look'> | undefined;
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
    const matching = versions.filter(matches);
    send.disabled = transferring || !matching.length;
    receive.disabled = transferring || !base || !!unavailable;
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
      const same = matches(v);
      const label = same ? 'Cue ' + (v.cue + 1) + ' · ' + clock(v.time, true) :
        v.base === base ? 'Music analysis changed · export only' : 'Show changed · export only';
      const look = v.look;
      const detail = same && look && v.draft.focus ?
        `<small>Light ${look.level}% · Motion ${look.motion}% · Width ${look.width}%</small>` : '';
      return `<div class="sa-version">
        <button type="button" data-load="${i}" aria-pressed="${v === active}" ${same ? '' : 'disabled'}>
          <i style="background:linear-gradient(110deg,${v.colors.join(',')})"></i>
          <span>${esc(v.name)}<small>${label}</small>${detail}</span>
        </button>
        <button type="button" data-export="${i}" title="Download steps" aria-label="Download ${esc(v.name)} steps">${icon('Download')}</button>
        <button type="button" data-remove="${i}" title="Remove version" aria-label="Remove ${esc(v.name)}">${icon('Trash2')}</button>
      </div>`;
    }).join('');
    status();
  }

  function load(version: Version, atPosition = false) {
    if (!matches(version)) return;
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
    const selected = versions.find(v => matches(v) && v.name === compare.value);
    if (selected) load(selected, true);
  };
  async function refresh() {
    versions = await readVersions(projectKey);
    if (shelf.isConnected) render();
  }
  function report(message: string, failed = false) {
    progress.textContent = message;
    progress.classList.toggle('sa-failed', failed);
  }
  find('source').onclick = () => {
    try { download(show.name + '.show.json', serializeTourShow(show)); }
    catch (e) { report(e instanceof Error ? e.message : 'Could not export the show.', true); }
  };
  send.onclick = async () => {
    try {
      const matching = versions.filter(matches);
      const source = await transferSource(show, map);
      if (!shelf.isConnected || !dialog.open) return;
      download(show.name + '.versions.json', exportVersions(source, matching));
      report('Exported ' + matching.length + ' for this show.');
    } catch (e) { report(e instanceof Error ? e.message : 'Could not export versions.', true); }
  };
  receive.onclick = () => { packet.value = ''; packet.click(); };
  packet.onchange = () => {
    const file = packet.files?.[0];
    if (file) void receiveFile(file);
  };
  async function receiveFile(file: File) {
    await ready;
    if (!shelf.isConnected || !dialog.open || transferring) return;
    find<HTMLDetailsElement>('handoff').open = true;
    open(true);
    if (!base || unavailable) return report(unavailable || 'Version matching is unavailable.', true);
    transferring = true;
    send.disabled = receive.disabled = true;
    try {
      if (file.size > packetLimit) throw Error('Version files can be up to 2 MiB.');
      const source = await transferSource(show, map);
      const incoming = importVersions(await file.text(), source);
      const existing = await readVersions(projectKey);
      const batch: Version[] = [];
      for (const [i, entry] of incoming.entries()) {
        const prior = existing.find(v => v.base === base && v.name === entry.name);
        if (prior && matches(prior) && JSON.stringify(prior.draft) === JSON.stringify(entry.draft)) continue;
        if (prior) throw Error('“' + entry.name + '” already has different steps or analysis. No versions imported.');
        report(`Checking ${i + 1} of ${incoming.length}…`);
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (!shelf.isConnected || !dialog.open) return;
        const { pos, text, focus } = entry.draft;
        checkAnchor(show, pos);
        const result = planSteps(pos, text);
        if (focus && !focus.ids.every(index => result.show.cues[index]))
          throw Error('Missing cues in “' + entry.name + '”.');
        const cue = focus?.first ?? result.position.cue;
        batch.push({ ...entry, ...thumbnail(result.show, cue), project: projectKey, base, score: musicBinding([entry.draft], music) });
      }
      if (batch.length) await saveVersions(batch);
      await refresh();
      report(batch.length ? 'Imported ' + batch.length + '. Choose a name to preview.' :
        'All versions already match.');
    } catch (e) {
      report(e instanceof DOMException ? 'Could not store the versions. Check available space and names.' :
        e instanceof Error ? e.message : 'Choose a Studio versions file.', true);
    } finally {
      transferring = false;
      render();
    }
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
        await refresh().catch(() => render());
        status('Could not remove this version. Check for changes in another tab.', true);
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
    const version = { ...snapshot, project: projectKey, base, score: musicBinding([snapshot.draft], music), name: title, created: Date.now() };
    saving = true;
    status('Saving…');
    try {
      await saveVersions([version]);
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
      writeRehearsal(base, working, music);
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
      music = await rehearsalSources(projectKey, show, map, factory);
      base = music.base;
    } catch {
      unavailable = 'Version matching is unavailable. ' + fallback;
      status();
      return;
    }
    if (working || discarded) persist();
    else if (shelf.isConnected) {
      try {
        const draft = readRehearsal(base, music);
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
      } catch (e) {
        sessionError = e instanceof RehearsalMusicError ? e.message : 'Could not recover this tab’s draft.';
      }
    }
    try { await refresh(); }
    catch {
      unavailable = 'Local versions are unavailable. ' + fallback;
      status();
    }
  }
  const ready = init();
  return {
    ready,
    receiveFile,
    comparisons() {
      return versions.filter(matches).map(v => ({
        name: v.name,
        read: () => {
          checkAnchor(show, v.draft.pos);
          return planSteps(v.draft.pos, v.draft.text).show;
        },
      }));
    },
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
        current = { draft: value.current, ...thumbnail(proposed, index) };
      }
      persist();
      render();
    },
  };
}
