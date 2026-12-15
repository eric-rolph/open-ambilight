import { type OflArchive, searchOfl } from './oflArchive';
import { validatePersonality, type Personality } from './personalities';
import { esc, field, icon } from './ui';
import './oflPicker.css';

/** The profile editor and Patch Studio can both be open underneath this picker.
 * Nothing is applied to the show here. Each selected mode becomes a local draft. */
export function chooseOflModes(archive: OflArchive): Promise<Personality[]> {
  const root = document.createElement('dialog');
  root.className = 'ofl-picker';
  root.setAttribute('aria-label', 'Open Fixture Library');
  const selected = new Map<string, Personality>();
  root.innerHTML = `<div class="bar"><h2>${icon('FolderOpen')} Open Fixture Library</h2>
    <small>${archive.manufacturers.size} manufacturers · ${archive.entries.length} fixtures</small></div>
    <section>
      <div class="ofl-filters">
        ${field('Manufacturer', '<select id="ofl-maker"><option value="">All manufacturers</option></select>')}
        ${field('Search library', '<input id="ofl-find" type="search" placeholder="Model, mode, category or brand" maxlength="128" autofocus>')}
      </div>
      <div class="ofl-columns">
        <div class="ofl-column"><h3 id="ofl-count"></h3>
          <select size="12" id="ofl-list" aria-label="Library fixtures"></select>
        </div>
        <div class="ofl-column"><h3 id="ofl-model"></h3>
          <div id="ofl-modes" role="group" aria-label="DMX modes"></div>
        </div>
      </div>
      <div id="ofl-selection" aria-live="polite"></div>
      ${
        archive.skipped.length
          ? '<details><summary>' +
            archive.skipped.length +
            ' redirects or unreadable entries skipped</summary>' +
            esc(archive.skipped.slice(0, 20).join(' · ')) +
            (archive.skipped.length > 20 ? ' …' : '') +
            '</details>'
          : ''
      }
      <p>Imports start muted. Verify each assignment against the fixture manual before enabling output. Unmapped channels send zero.</p>
      <div class="ofl-actions"><button type="button" class="box" id="ofl-clear">Clear selection</button>
        <button type="button" class="box" id="ofl-cancel">Cancel</button>
        <button type="button" class="primary" id="ofl-import">Import modes</button></div>
    </section>`;
  const select = (name: string) => root.querySelector<HTMLSelectElement>('#ofl-' + name)!;
  const button = (name: string) => root.querySelector<HTMLButtonElement>('#ofl-' + name)!;
  const maker = select('maker'),
    list = select('list'),
    search = root.querySelector<HTMLInputElement>('#ofl-find')!;
  const modes = root.querySelector<HTMLElement>('#ofl-modes')!;
  const tray = root.querySelector<HTMLElement>('#ofl-selection')!;
  for (const [key, title] of archive.manufacturers) maker.add(new Option(title, key));
  const entries = new Map(archive.entries.map((e) => [e.key, e]));
  const update = () => {
    button('import').disabled = !selected.size;
    button('import').textContent = 'Import ' + selected.size + (selected.size === 1 ? ' mode' : ' modes');
    button('clear').disabled = !selected.size;
    tray.replaceChildren();
    if (!selected.size) {
      tray.textContent = 'Select modes from one or more fixtures. Your selections stay while you search.';
    }
    for (const [id, mode] of selected) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = mode.manufacturer + ' · ' + mode.name + ' · ' + mode.mode + ' ×';
      chip.title = 'Remove ' + chip.textContent;
      chip.onclick = () => {
        selected.delete(id);
        update();
      };
      tray.append(chip);
    }
    for (const box of modes.querySelectorAll<HTMLInputElement>('input[data-ofl]')) {
      box.checked = selected.has(box.dataset.ofl!);
      box.disabled = !!box.dataset.invalid || (!box.checked && selected.size >= 256);
    }
  };
  function inspect() {
    const entry = entries.get(list.value);
    modes.replaceChildren();
    modes.scrollTop = 0;
    const heading = root.querySelector('#ofl-model')!;
    heading.textContent = entry
      ? entry.name + ' · ' + entry.modes.length + (entry.modes.length === 1 ? ' mode' : ' modes')
      : 'DMX modes';
    if (!entry) {
      modes.textContent = 'No matches. Try another manufacturer or search term.';
      return;
    }
    let drafts: Personality[] = [];
    const skipped: string[] = [];
    try {
      drafts = entry.read(skipped);
    } catch (error) {
      if (!skipped.length) {
        modes.textContent = error instanceof Error ? error.message : 'Cannot read fixture modes.';
        return;
      }
    }
    if (skipped.length) {
      const reasons = document.createElement('details');
      reasons.open = !drafts.length;
      reasons.innerHTML = '<summary>Unavailable modes · ' + skipped.length + '</summary>' +
        skipped.map(text => '<p class="ofl-issue">' + esc(text) + '</p>').join('');
      modes.append(reasons);
    }
    drafts.forEach((mode, i) => {
      const id = entry.key + ':' + i;
      const off = mode.channels.filter((c) => c.role === 'off').length;
      const row = document.createElement('label');
      let issue = '';
      try {
        validatePersonality(mode);
      } catch (e) {
        issue = e instanceof Error ? e.message : 'Mapping required.';
      }
      row.innerHTML = `<input type="checkbox"><span>${esc(mode.mode)}
        <small>${mode.channels.length} ch · ${mode.cells} ${mode.cells === 1 ? 'cell' : 'cells'}${off ? ' · ' + off + ' off' : ''}</small>
        ${issue ? '<small class="ofl-issue">' + esc(issue) + '</small>' : ''}</span>`;
      const box = row.querySelector('input')!;
      box.dataset.ofl = id;
      if (issue) box.dataset.invalid = '1';
      box.onchange = () => {
        if (box.checked) selected.set(id, mode);
        else selected.delete(id);
        update();
      };
      modes.append(row);
    });
    update();
  }
  function filter() {
    const results = searchOfl(archive, search.value, maker.value);
    const prior = list.value;
    list.replaceChildren(
      ...results.map(
        (entry) => new Option((maker.value ? '' : entry.manufacturer + ' · ') + entry.name, entry.key),
      ),
    );
    list.value = results.find((x) => x.key === prior)?.key ?? results[0]?.key ?? '';
    root.querySelector('#ofl-count')!.textContent =
      results.length + (results.length === 1 ? ' fixture' : ' fixtures');
    inspect();
  }
  list.onchange = inspect;
  maker.onchange = filter;
  search.oninput = filter;
  button('clear').onclick = () => {
    selected.clear();
    update();
  };
  button('cancel').onclick = () => root.close();
  button('import').onclick = () => root.close('accept');
  root.addEventListener('keydown', (event) => event.stopPropagation());
  update();
  filter();
  return new Promise((resolve, reject) => {
    root.addEventListener(
      'close',
      () => {
        root.remove();
        if (root.returnValue === 'accept' && selected.size) resolve([...selected.values()]);
        else reject(Error('Import cancelled. Your channel maps are unchanged.'));
      },
      { once: true },
    );
    document.body.append(root);
    root.showModal();
  });
}
