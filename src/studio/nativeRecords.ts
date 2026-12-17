import { esc } from './ui';

const pageSize = 50;
export type List = {
  label: string;
  rows: readonly string[];
  render?: (row: string, index: number) => string;
};

// Keep the original row index when filtering. Named previews belong to that
// index, not to the position of a result in the current page.
export function recordList({ label, rows, render }: List) {
  const tag = render ? 'div' : 'ul';
  const paged = rows.length > pageSize;
  const control = paged
    ? `<div class="np-pager">
    <input type="search" aria-label="Search ${esc(label)}" placeholder="Find a record…" maxlength="160" autocomplete="off">
    <span role="status">1–${pageSize} of ${rows.length}</span>
    <button class="box" type="button" disabled aria-label="Previous page of ${esc(label)}">Previous</button>
    <button class="box" type="button" aria-label="Next page of ${esc(label)}">Next</button>
    </div>`
    : '';
  return `<div class="np-records">${control}<${tag}${render ? ' class="np-issues"' : ''}>${rows
    .slice(0, pageSize)
    .map(render ?? item)
    .join('')}</${tag}></div>`;
}

const item = (row: string) => '<li>' + esc(row) + '</li>';

export function bindRecords(box: HTMLElement | null, { rows, render = item }: List) {
  if (!box || rows.length <= pageSize) return;
  const input = box.querySelector('input')!;
  const position = box.querySelector('[role=status]')!;
  const [prev, next] = box.querySelectorAll('button');
  const viewport = box.lastElementChild!;
  let start = 0;
  let hits: number[] | undefined;
  function page(offset: number) {
    start = offset;
    const count = hits?.length ?? rows.length;
    const end = Math.min(start + pageSize, count);
    let html = '';
    for (let n = start; n < end; n++) {
      const i = hits ? hits[n] : n;
      html += render(rows[i], i);
    }
    viewport.innerHTML = html;
    viewport.scrollTop = 0;
    prev.disabled = !start;
    next.disabled = end === count;
    position.textContent = count ? start + 1 + '–' + end + ' of ' + count : 'No matches';
  }
  input.oninput = () => {
    const query = input.value.trim().toLowerCase();
    hits = undefined;
    if (query) {
      hits = [];
      for (let i = 0; i < rows.length; i++) if (rows[i].toLowerCase().includes(query)) hits.push(i);
    }
    page(0);
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') e.preventDefault();
    if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      e.stopPropagation();
      input.value = '';
      hits = undefined;
      page(0);
    }
  };
  prev.onclick = () => {
    page(start - pageSize);
    if (prev.disabled) next.focus({ preventScroll: true });
  };
  next.onclick = () => {
    page(start + pageSize);
    if (next.disabled) prev.focus({ preventScroll: true });
  };
}
