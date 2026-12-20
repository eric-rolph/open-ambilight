import { cadChannel } from './cadChannels';
import { channelLink } from './cadChannelLink';
import {
  channelAddress,
  channelCsv,
  channelExportLimit,
  channelFilters,
  channelMatches,
  channelStatus,
  channelWord,
  modeLabel,
  type ChannelFilter,
  type ChannelRow,
  type ReviewFrame,
} from './cadChannelReview';
import { cadChannelSource } from './cadChannelSource';
import { channelName } from './outputReview';
import { download, esc, opts } from './ui';
import './cadChannel.css';

export type ChannelOwners = {
  before?: string;
  after?: string;
  channel?: { address: string; before?: number; after?: number };
};
const size = 12;

export function channelPanel(
  host: HTMLDetailsElement,
  open: () => void,
  highlight: (owners?: ChannelOwners) => void,
  scope: 'mi' | 'fc' = 'mi',
) {
  const prefix = scope + '-channel-';
  host.innerHTML = `
    <summary>Inspect DMX channels <span>Open to pause and trace a fixture</span></summary>
    <p id="${prefix}status" role="status"></p>
    <div id="${prefix}tools" hidden>
      <div class="mi-channel-bar">
        <select id="${prefix}filter" aria-label="Channels to compare">${opts(channelFilters, 'differences')}</select>
        <input type="search" id="${prefix}search" maxlength="120" placeholder="U1.035, U1, #12, pan or fixture" aria-label="Find channel by address, universe, fixture number, function, name or ID">
        <button type="button" class="box" id="${prefix}export">Export CSV</button>
      </div>
      <div class="mi-channel-bar">
        <span id="${prefix}count" role="status"></span>
        <button type="button" class="box" id="${prefix}prev">Previous</button>
        <button type="button" class="box" id="${prefix}next">Next</button>
      </div>
      <p id="${prefix}limit" hidden>Choose a universe or filter to export up to 100,000 channels.</p>
      <div id="${prefix}detail" hidden></div>
      <div id="${prefix}list" role="group" aria-label="Channel comparison"></div>
      <button type="button" class="box" id="${prefix}all" hidden>Search all patched channels</button>
    </div>`;
  const get = <T extends HTMLElement = HTMLElement>(id: string) =>
    host.querySelector<T>('#' + prefix + id)!;
  const button = (id: string) => get<HTMLButtonElement>(id);
  const tools = get('tools'),
    list = get('list'),
    detail = get('detail');
  const filter = get<HTMLSelectElement>('filter'),
    search = get<HTMLInputElement>('search');
  const save = button('export'),
    prev = button('prev'),
    next = button('next'),
    all = button('all');
  let frame: ReviewFrame | undefined,
    indices: Uint32Array = new Uint32Array(0);
  let delay = 0;
  let page = 0,
    selection: string | undefined,
    pinned: string | undefined;
  function clearSelection() {
    pinned = undefined;
    if (selection) highlight();
    selection = undefined;
    detail.replaceChildren();
    detail.hidden = true;
    list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
  }
  function clear(status = 'Loading channels…') {
    clearTimeout(delay);
    const previous = pinned;
    frame = undefined;
    indices = new Uint32Array(0);
    clearSelection();
    pinned = previous;
    tools.hidden = save.disabled = true;
    list.replaceChildren();
    get('status').textContent = status;
  }
  function select(r: ChannelRow, target: HTMLButtonElement, reveal = true) {
    const snapshot = frame;
    if (!snapshot) return;
    const address = channelAddress(r);
    const toggle = selection === address;
    clearSelection();
    if (toggle) return;
    const { before, after, row } = snapshot;
    const side = (left: boolean, owner: number, slot: number, byte: number) => {
      const title = esc(left ? snapshot.sides?.before ?? 'Studio' : snapshot.sides?.after ?? 'Proposed');
      const show = left ? before : after;
      const f = show.fixtures[owner];
      if (!f) return '<div><b>' + title + '</b><p>Unassigned</p></div>';
      const cue = left && snapshot.beforeIndex !== undefined
        ? { ...row, index: snapshot.beforeIndex } : row;
      const source = cadChannelSource(show, cue, owner, slot);
      const word = channelWord(snapshot, r, left);
      const link = channelLink(snapshot, r, left);
      const destination = left ? snapshot.sides?.after ?? 'Proposed' : snapshot.sides?.before ?? 'Studio';
      return `<div><b>${title} · ${byte}</b>
        <div>#${owner + 1} ${esc(f.name)} · ${esc(channelName(f, slot))}</div>
        <p>${esc(modeLabel(f))} · Slot ${slot + 1}</p>
        ${link ? `<button type="button" class="box mi-channel-follow" data-follow="${left ? 'after' : 'before'}"
          data-address="${link.address}" title="Follow this control to its other DMX address">Follow ${esc(destination)} · ${link.address} · Byte ${link.byte}${link.muted ? ' · Muted' : ''}</button>` : ''}
        ${word ? `<p>16-bit value ${word.value} · Coarse #${word.coarse} = ${word.high} · Fine #${word.fine} = ${word.low}</p>` : ''}
        ${source.map((input) => '<strong>' + esc(input.label) + '</strong>' + input.lines.map((line) => '<p>' + esc(line) + '</p>').join('')).join('')}</div>`;
    };
    detail.innerHTML = `<div class="mi-channel-bar"><b>${address} · ${channelStatus(snapshot, r)}</b>
      <button type="button" class="box">Close detail</button></div>
      <div class="mi-channel-sides"${scope === 'fc' ? ' tabindex="0" role="region" aria-label="Programmed sources"' : ''}>${snapshot.sides?.single ? '' : side(true, r.beforeOwner, r.beforeSlot, r.from)}
        ${side(false, r.afterOwner, r.afterSlot, r.to)}</div>
      <small>Stored inputs explain the programming. Fades, movement and other playbacks can affect the sampled bytes.</small>`;
    detail.querySelector('button')!.onclick = () => {
      clearSelection();
      target.focus();
    };
    for (const jump of detail.querySelectorAll<HTMLButtonElement>('button[data-follow]')) {
      jump.onclick = () => {
        if (frame !== snapshot || !detail.contains(jump)) return;
        filter.value = 'all';
        pinned = search.value = jump.dataset.address!;
        refresh(true);
        detail.querySelector('button')?.focus({ preventScroll: true });
        detail.scrollIntoView({ block: 'nearest' });
      };
    }
    selection = pinned = address;
    target.setAttribute('aria-pressed', 'true');
    detail.hidden = false;
    highlight({
      before: before.fixtures[r.beforeOwner]?.id, after: after.fixtures[r.afterOwner]?.id,
      channel: { address, before: r.from < 0 ? undefined : r.from, after: r.to < 0 ? undefined : r.to },
    });
    if (reveal) {
      detail.querySelector('button')!.focus({ preventScroll: true });
      detail.scrollIntoView({ block: 'nearest' });
    }
  }
  function render(restore?: string) {
    const snapshot = frame;
    if (!snapshot) return;
    clearSelection();
    const count = indices.length;
    page = Math.max(0, Math.min(page, Math.ceil(count / size) - 1));
    const start = page * size,
      end = Math.min(start + size, count);
    prev.disabled = !start;
    next.disabled = end === count;
    get('limit').hidden = count <= channelExportLimit;
    save.disabled = count === 0 || count > channelExportLimit;
    save.title = 'Export all ' + count.toLocaleString() + ' matching channels';
    get('count').textContent = count
      ? start + 1 + '–' + end + ' of ' + count.toLocaleString() + ' · Select to trace inputs'
      : search.value
        ? 'No matching addresses'
        : 'No channels in this filter';
    all.hidden = !!count || filter.value === 'all';
    list.hidden = !count;
    const left = snapshot.sides?.before ?? 'Studio', right = snapshot.sides?.after ?? 'Proposed';
    list.innerHTML =
      `<div class="mi-channel-head"><span>Address</span><span>${esc(left)}</span><span>${esc(right)}</span><span>Difference</span></div>`;
    const side = (show: ReviewFrame['before'], owner: number, slot: number, byte: number) => {
      const f = show.fixtures[owner];
      if (!f) return '<span>Unassigned</span>';
      const label =
        '#' + (owner + 1) + ' ' + f.name + ' · ' + channelName(f, slot) + (f.enabled ? '' : ' · Muted');
      return '<span title="' + esc(label) + '"><b>' + byte + '</b><span>' + esc(label) + '</span></span>';
    };
    for (const index of indices.subarray(start, end)) {
      const r = cadChannel(snapshot.packet, index);
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'mi-channel-row';
      el.setAttribute('aria-pressed', 'false');
      el.setAttribute('aria-controls', detail.id);
      const change = r.changed ? (r.from < r.to ? '+' : '') + (r.to - r.from) : '';
      const status = channelStatus(snapshot, r).replace('Changed', change);
      el.innerHTML =
        '<span>' +
        channelAddress(r) +
        '</span>' +
        side(snapshot.before, r.beforeOwner, r.beforeSlot, r.from) +
        side(snapshot.after, r.afterOwner, r.afterSlot, r.to) +
        '<span>' +
        status +
        '</span>';
      el.children[1].setAttribute('data-side', left);
      el.children[2].setAttribute('data-side', right);
      el.onclick = () => select(r, el);
      list.append(el);
      if (restore === channelAddress(r)) select(r, el, false);
    }
    list.scrollTop = 0;
  }
  function refresh(restore = false) {
    clearTimeout(delay);
    if (!frame) return;
    indices = channelMatches(frame, filter.value as ChannelFilter, search.value);
    const address = restore && pinned;
    let match = -1;
    if (address) {
      const index = channelMatches(frame, 'all', address)[0];
      if (index !== undefined) match = indices.indexOf(index);
    }
    if (match >= 0) page = Math.floor(match / size);
    else if (!restore) page = 0;
    render(match >= 0 ? pinned : undefined);
  }
  function moveToRow(event: KeyboardEvent) {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey)
      return;
    const rows = Array.from(list.querySelectorAll<HTMLButtonElement>('button'));
    if (!rows.length) return;
    const current = rows.indexOf(event.target as HTMLButtonElement);
    if (current === -1 && step < 0) return;
    event.preventDefault();
    if (current === 0 && step < 0) search.focus();
    else rows[current + step]?.focus();
  }
  list.onkeydown = search.onkeydown = moveToRow;
  filter.onchange = () => refresh();
  search.oninput = () => {
    if (!frame || frame.packet.count < 100000) return refresh();
    clearTimeout(delay);
    clearSelection();
    list.replaceChildren();
    all.hidden = list.hidden = save.disabled = next.disabled = prev.disabled = true;
    get('count').textContent = 'Searching…';
    delay = window.setTimeout(refresh, 140);
  };
  all.onclick = () => {
    filter.value = 'all';
    refresh();
    search.focus();
  };
  prev.onclick = () => {
    page--;
    render();
  };
  next.onclick = () => {
    page++;
    render();
  };
  save.onclick = () => {
    if (!host.open || !frame || save.disabled) return;
    const name = frame.row.slot === undefined ? 'cue-' : 'playback-' + frame.row.slot + '-step-';
    download(
      'comparison-' + name + (frame.row.index + 1) + '-' + Math.round(frame.age * 1000) + 'ms.csv',
      channelCsv(frame, indices),
      'text/csv;charset=utf-8',
    );
  };
  host.ontoggle = () => {
    clear();
    pinned = undefined;
    if (host.open) open();
    else page = 0;
  };
  return {
    clear,
    reset() {
      pinned = undefined;
      page = 0;
    },
    inspectFixture(number: number) {
      filter.value = 'all';
      search.value = '#' + number;
      pinned = undefined;
      page = 0;
      if (!host.open) host.open = true;
      else refresh();
    },
    get open() {
      return host.open;
    },
    show(snapshot: ReviewFrame) {
      if (!host.open) return;
      const single = !!snapshot.sides?.single;
      if (single !== filter.hidden) {
        filter.hidden = single;
        filter.value = single ? 'all' : search.value ? 'all' : 'differences';
        host.classList.toggle('mi-single', single);
      }
      frame = snapshot;
      get('status').textContent =
        snapshot.row.name +
        ' · +' +
        snapshot.age.toFixed(3) +
        ' s · ' +
        snapshot.proposal +
        ' · ' +
        snapshot.packet.count.toLocaleString() +
        ' patched addresses';
      tools.hidden = false;
      refresh(true);
    },
  };
}
