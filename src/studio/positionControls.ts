import { dialog, download, esc } from './ui';
import { type Fixture, resolveMask, type Show } from './model';
import { hungOffset, hang, moveMember } from './hanging';
import { hangingPositionsCsv } from './bundle';
import { type Point3 } from './scenic';
import { applySetSteps, directSet, setFocus, suggestSet } from './setDirection';
import { isLauncher } from './audio';

export const sc = <T extends HTMLElement = HTMLInputElement>(key: string) =>
  dialog.querySelector<T>(`[data-sc="${key}"]`)!;
function fixtureNumbers(ids: string[], fixtures: Fixture[]) {
  const numbers = new Map(fixtures.map((f, i) => [f.id, i + 1]));
  const order = ids.map((id) => numbers.get(id)).filter((i) => i !== undefined);
  const ranges: string[] = [];
  for (let i = 0; i < order.length; i++) {
    const a = order[i];
    while (i + 1 < order.length && order[i + 1] === order[i] + 1) i++;
    ranges.push(a === order[i] ? String(a) : a + '-' + order[i]);
  }
  return ranges.join(', ');
}
const short = (x: number) => String(+x.toFixed(3));
export function positionControls(
  read: () => Show,
  index: () => number,
  accept: (s: Show, i: number, light?: string) => void,
  message: (m: unknown, error?: boolean) => void,
  signal: AbortSignal,
) {
  let picking = false;
  const sel = () => read().set?.[index()];
  let pieceId: string | undefined,
    member = '',
    tab = sel()?.hung ? 'mount' : 'object';
  let job: AbortController | undefined;
  const name = sc('direct').textContent!;
  function cancel() {
    job?.abort();
    job = undefined;
    sc('direct').textContent = name;
  }
  signal.addEventListener('abort', cancel, { once: true });
  function offsets() {
    const p = sel(),
      s = read();
    if (!p) return;
    sc('title').textContent = p.name;
    sc('xyz').textContent = 'X ' + short(p.x) + '   Y ' + short(p.y) + '   Z ' + short(p.z) + ' m';
    const f = s.fixtures.find((f) => f.id === member);
    if (f && p.hung?.includes(member)) {
      const vals = hungOffset(s, index(), member);
      vals.forEach((x, i) => (sc('offset-' + i).value = short(x)));
      sc('address').textContent =
        `Patch ${f.dmxUniverse}.${String(f.dmxChannel).padStart(3, '0')} · ${f.circuit || 'No circuit'} · ${f.watts > 0 ? f.watts + ' W' : 'Watts unknown'}`;
    }
  }
  function refresh() {
    const p = sel(),
      s = read(),
      members = p?.hung ?? [];
    const mounted = (s.set ?? []).reduce((n, p) => n + (p.hung?.length ?? 0), 0);
    if (pieceId !== p?.id) {
      picking = false;
      pieceId = p?.id;
      sc('numbers').value = '';
      sc('inset').value = short(Math.min(0.5, (p?.width ?? 1) / 4));
      sc('drop').value = p?.kind === 'truss' && Math.abs(p.roll) !== 90 ? '0.5' : '0';
    }
    if (!p || p.fixtureId) tab = 'object';
    if (tab !== 'mount') picking = false;
    sc('pick').setAttribute('aria-pressed', String(picking));
    sc('mount').disabled = !p || !!p.fixtureId;
    for (const id of ['object', 'mount']) sc(id).setAttribute('aria-pressed', String(tab === id));
    sc('piece').hidden = tab !== 'object';
    sc('hang').hidden = tab !== 'mount';
    sc('totals').textContent = mounted + ' / ' + s.fixtures.length + ' attached';
    sc('report').disabled = !mounted;
    sc('mount').lastChild!.textContent = members.length ? 'Fixtures · ' + members.length : 'Fixtures';
    sc('title').textContent = s.name;
    sc('xyz').textContent = '';
    const fx = new Map(s.fixtures.map((f, i) => [f.id, { f, i }]));
    sc('existing').disabled = !members.length;
    if (!members.includes(member)) member = members[0] || '';
    const here = fx.get(member);
    sc('adjust').hidden = !members.length;
    const list = members.map((id) => fx.get(id));
    const missing = list.filter((m) => !m).length;
    const rated = list.filter((m) => m && m.f.watts > 0);
    const total = rated.reduce((n, m) => n + m!.f.watts, 0);
    sc('count').textContent = members.length + ' attached';
    sc('load').textContent = members.length
      ? total.toLocaleString() +
        ' W entered' +
        (rated.length < members.length ? ' · ' + (members.length - rated.length) + ' unknown' : '')
      : '';
    sc('member').innerHTML = list
      .map(
        (m, i) =>
          `<option value="${i}" ${members[i] === member ? 'selected' : ''}>${m ? '#' + (m.i + 1) + ' · ' + esc(m.f.name) : 'Missing fixture'}</option>`,
      )
      .join('');
    sc('inventory').textContent = missing
      ? 'Detach ' + missing + ' missing fixture(s) to move this position.'
      : members.length
        ? 'Drag a dot along this position or enter offsets from its center.'
        : 'Enter a fixture range below or use Pick to select fixtures in the drawing.';
    if (!here) sc('address').textContent = 'Fixture missing from the patch.';
    for (let i = 0; i < 3; i++) sc('offset-' + i).disabled = !here;
    offsets();
  }
  function focus(id: string) {
    cancel();
    member = id;
    tab = 'mount';
    refresh();
  }
  function pick(id: string) {
    const s = read();
    const ids = sc('numbers').value.trim() ? resolveMask(sc('numbers').value, s.fixtures) : [];
    sc('numbers').value = fixtureNumbers(
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
      s.fixtures,
    );
    tab = 'mount';
    refresh();
  }
  function click(id: string) {
    const s = read(),
      i = index();
    const p = sel();
    if (id === 'report') {
      const csv = hangingPositionsCsv(s, 16 * 1024 * 1024);
      if (!csv) throw Error('Choose a smaller position list for CSV export.');
      download('Lighting positions - ' + s.name + '.csv', csv, 'text/csv');
    } else if (id === 'object' || id === 'mount') {
      tab = id;
      refresh();
    } else if (id === 'pick') {
      picking = !picking;
      refresh();
      message(
        picking
          ? 'Click lights on the drawing to build a selection. Click Pick again to finish.'
          : 'Selection ready. Link in place or space evenly.',
      );
    } else if (id === 'existing') {
      sc('numbers').value = fixtureNumbers(p?.hung ?? [], s.fixtures);
    } else if (id === 'unlink' || id === 'line' || id === 'link' || id === 'detach') {
      const ids =
        id === 'unlink' ? [member] : resolveMask(sc('numbers').value.replace(/[–—]/g, '-'), s.fixtures);
      const mode = id === 'unlink' ? 'detach' : id;
      if (mode === 'detach' && ids.some((x) => !p?.hung?.includes(x)))
        throw Error('Detach only fixtures attached to this position.');
      const next = hang(s, i, ids, mode, sc('inset').valueAsNumber, sc('drop').valueAsNumber);
      picking = false;
      accept(next, i, mode === 'detach' ? undefined : ids[0]);
      message(
        ids.length +
          ' fixture' +
          (ids.length === 1 ? '' : 's') +
          (mode === 'line' ? ' spaced along ' : mode === 'link' ? ' linked to ' : ' detached from ') +
          p!.name,
      );
    } else return false;
    return true;
  }
  function change(key: string) {
    const s = read(),
      i = index();
    if (key === 'member') {
      focus(sel()!.hung![+sc(key).value]);
    } else if (key.startsWith('offset-')) {
      const v: Point3 = hungOffset(s, i, member);
      v[+key.slice(-1)] = sc(key).valueAsNumber;
      accept(moveMember(s, i, member, v), i, member);
    } else return false;
    return true;
  }
  sc('direction').addEventListener(
    'submit',
    async (e) => {
      e.preventDefault();
      if (job) return cancel();
      const input = sc('brief'),
        text = input.value.trim();
      if (!text) return message('Describe the change first.', true);
      const request = (job = new AbortController());
      try {
        const s = read(),
          i = index();
        const generated = new Set<string>();
        let steps: string[];
        try {
          steps = directSet(s, i, text);
        } catch (err) {
          if (!isLauncher()) throw err;
          sc('direct').textContent = 'Stop';
          message('Preparing set edits…');
          steps = await suggestSet(s, i, text, request.signal, choices => choices.forEach(step => generated.add(step)));
        }
        if (request.signal.aborted || signal.aborted) return;
        const current = read();
        if (current.set !== s.set || current.fixtures !== s.fixtures || index() !== i || input.value.trim() !== text)
          throw Error('Position or request changed. Review the selection and try again.');
        const next = applySetSteps(s, steps),
          pick = setFocus(next, steps.join('\n'));
        const indices = steps.at(-1)?.match(/^set (\d+) (hang|link) (\S+)(.*)$/);
        const ids = indices
          ? indices[3] === 'all'
            ? next.set?.[pick]?.hung
            : resolveMask(indices[3], next.fixtures)
          : undefined;
        accept(next, pick < 0 ? (next.set?.length ?? 0) - 1 : pick, ids?.[0]);
        if (indices && ids) {
          sc('numbers').value = fixtureNumbers(ids, next.fixtures);
          if (indices[2] === 'hang')
            for (const option of ['inset', 'drop']) {
              sc(option).value = indices[4].match(new RegExp(option + ' ([0-9.]+)'))?.[1] ?? '0.5';
            }
        }
        if (input.value.trim() === text) input.value = '';
        message('Draft · ' + steps.map(step => generated.has(step) ? 'AI · ' + step : step).join(' · '));
      } catch (e) {
        if (!request.signal.aborted) message(e, true);
      } finally {
        if (job === request) cancel();
      }
    },
    { signal },
  );
  return {
    refresh,
    focus,
    pick,
    click,
    change,
    offsets,
    cancel,
    member: () => (tab === 'mount' ? member : ''),
    assigning: () => picking,
    picked: () => {
      try {
        return new Set(resolveMask(sc('numbers').value.replace(/[–—]/g, '-'), read().fixtures));
      } catch {
        return new Set<string>();
      }
    },
  };
}
