import './dxfFixtures.css';
import { fixtureDxf, reviewFixtureDxf } from './dxfFixtures';
import type { Show } from './model';
import { maxCadBytes } from './scenicCad';
import { download, esc, icon, opts } from './ui';

const sizes = { 1: 'Metres', 0.01: 'Centimetres', 0.001: 'Millimetres', 0.3048: 'Feet', 0.0254: 'Inches' };

export function fixtureDxfPanel() {
  return (
    '<details id="df-panel"><summary>' +
    icon('Grid3x3', 16) +
    'Fixture positions <small>DXF blocks</small></summary>' +
    '<p>Move numbered markers in CAD or open your own blocks with an ID attribute. Only mount positions change.</p>' +
    '<div class="sc-flex"><button type="button" id="df-create">Export markers</button>' +
    '<button type="button" id="df-open">Open DXF…</button><input hidden id="df-file" type="file" accept=".dxf"></div>' +
    '<div id="df-source" hidden><p id="df-name"></p>' +
    '<div class="df-grid"><label>Attribute tag<input id="df-tag" value="FIXTURE_ID" maxlength="128"></label>' +
    '<label>Match with<select id="df-match"><option value="id">Studio ID</option><option value="mvr">MVR FixtureID</option><option value="number">Fixture number</option></select></label>' +
    '<label>Source units<select id="df-unit"><option value="auto">From drawing</option>' +
    opts(sizes, 'auto') +
    '</select></label>' +
    '<label>Layer<input id="df-layer" placeholder="All layers" maxlength="256"></label></div>' +
    '<div class="sc-ground-fields">' +
    ['X', 'Y', 'Z']
      .map(
        (axis) =>
          '<label>Origin ' + axis + '<input id="df-' + axis + '" type="number" value="0" step="any"></label>',
      )
      .join('') +
    '</div><div class="sc-flex"><label class="sc-check"><input id="df-center" type="checkbox">Center X</label>' +
    '<label class="sc-check"><input id="df-plan" type="checkbox">Plan only · keep Z</label></div>' +
    '<p>Enter front left or front center in drawing units. X runs right, Y upstage and Z up. Select Plan only for 2D plots to keep existing heights. Fixture numbers depend on patch order.</p>' +
    '<div class="sc-flex"><button type="button" id="df-review">Review</button><button type="button" id="df-close">Clear drawing</button></div>' +
    '<p id="df-status" role="status"></p>' +
    '<div id="df-result" hidden><div class="sc-flex"><label class="sc-check"><input type="checkbox" id="df-all">Select all</label><small id="df-axes"></small></div>' +
    '<div id="df-moves"></div><div class="sc-flex"><button type="button" id="df-apply">Move in Studio</button><button type="button" id="df-save">Save DXF copy</button></div>' +
    '<p>Move in Studio updates this draft from DXF. Save DXF copy writes Studio positions to a new drawing.</p></div>' +
    '<div id="df-errors" hidden></div></div></details>'
  );
}

export function wireFixtureDxf(
  draft: () => Show,
  replace: (fixtures: Show['fixtures']) => void,
  message: (msg: unknown, error?: boolean) => void,
  signal: AbortSignal,
) {
  const el = <T extends HTMLElement = HTMLInputElement>(id: string) =>
    document.getElementById('df-' + id) as T;
  const file = el('file'),
    all = el('all'),
    status = el('status'),
    errors = el('errors');
  let source: ArrayBuffer | undefined,
    name = '',
    review: ReturnType<typeof reviewFixtureDxf> | undefined,
    fixtures: Show['fixtures'] | undefined;
  let token = 0;
  const selected = new Set<string>();
  const listen = { signal };
  const clear = (text = '') => {
    review = undefined;
    fixtures = undefined;
    selected.clear();
    el('result').hidden = errors.hidden = true;
    el('moves').replaceChildren();
    errors.replaceChildren();
    status.textContent = text;
    status.classList.remove('sc-error');
  };
  function buttons() {
    all.indeterminate = !!selected.size && selected.size !== review?.rows.length;
    all.checked = !!selected.size && !all.indeterminate;
    el('apply').disabled = el('save').disabled = !selected.size;
    el('apply').textContent = selected.size ? 'Move ' + selected.size + ' in Studio' : 'Move in Studio';
  }
  function compare() {
    clear();
    if (!source) return;
    const show = draft();
    review = reviewFixtureDxf(source, show, {
      tag: el('tag').value,
      layer: el('layer').value,
      center: el('center').checked,
      plan: el('plan').checked,
      origin: [el('X').valueAsNumber, el('Y').valueAsNumber, el('Z').valueAsNumber],
      unit: el('unit').value === 'auto' ? undefined : +el('unit').value,
      match: el('match').value as 'number' | 'id' | 'mvr',
    });
    fixtures = show.fixtures;
    const { rows, issues, unchanged, ignored, scale } = review;
    status.textContent = [
      sizes[scale as keyof typeof sizes],
      rows.length + ' changes',
      unchanged + ' unchanged',
      issues.length + ' skipped',
      ignored + ' other blocks',
    ].join(' · ');
    if (!el('plan').checked && rows.length && rows.every((r) => r.cad[2] === 0))
      status.textContent += '. All changed positions are at deck height. For 2D drawings, select Plan only.';
    if (issues.length) {
      errors.hidden = false;
      errors.textContent =
        issues.slice(0, 50).join('\n') +
        (issues.length > 50 ? '\n… and ' + (issues.length - 50) + ' more' : '');
    }
    if (!rows.length) return;
    const plan = el('plan').checked;
    el('axes').textContent = 'Studio → DXF · ' + (plan ? 'X, Y' : 'X, Y, Z') + ' in m';
    const xyz = (p: number[]) =>
      p
        .slice(0, plan ? 2 : 3)
        .map((x) => +x.toFixed(7))
        .join(', ');
    el('moves').innerHTML = rows
      .map(
        (r, i) =>
          '<label><input type="checkbox" value="' +
          i +
          '"><span><strong>#' +
          (r.index + 1) +
          ' ' +
          esc(r.name) +
          '</strong> · ' +
          esc(r.layer) +
          '<small title="' +
          esc(r.id) +
          '">' +
          esc(r.id) +
          '</small>' +
          xyz(r.studio) +
          ' → ' +
          xyz(r.cad) +
          '</span></label>',
      )
      .join('');
    buttons();
    el('result').hidden = false;
  }
  function action(id: string, run: () => void | Promise<void>) {
    el(id).addEventListener(
      id === 'file' ? 'change' : 'click',
      async () => {
        try {
          await run();
        } catch (error) {
          message(error, true);
          if (!el('source').hidden) {
            clear(error instanceof Error ? error.message : String(error));
            status.classList.add('sc-error');
          }
        }
      },
      listen,
    );
  }
  action('create', () => download(draft().name + ' - fixtures.dxf', fixtureDxf(draft()), 'application/dxf'));
  action('open', () => file.click());
  action('file', async () => {
    const input = file.files?.[0];
    file.value = '';
    if (!input) return;
    const attempt = ++token;
    clear('Reading drawing…');
    source = undefined;
    name = input.name;
    el('source').hidden = false;
    el('name').textContent = name;
    if (!/\.dxf$/i.test(name) || input.size > maxCadBytes) throw Error('Choose a DXF up to 12 MiB.');
    const data = await input.arrayBuffer().catch((error) => {
      if (signal.aborted || token !== attempt) return;
      throw error;
    });
    if (!data || signal.aborted || token !== attempt) return;
    source = data;
    compare();
  });
  for (const id of ['tag', 'layer', 'center', 'unit', 'match', 'plan', 'X', 'Y', 'Z'])
    el(id).addEventListener('input', () => clear('Review the new mapping.'), listen);
  action('review', compare);
  action('close', () => {
    token++;
    clear();
    source = undefined;
    name = el('name').textContent = '';
    el('source').hidden = true;
  });
  all.addEventListener(
    'change',
    () => {
      if (!review) return;
      selected.clear();
      for (const row of el('moves').querySelectorAll('input')) {
        row.checked = all.checked;
        if (row.checked) selected.add(review.rows[+row.value].id);
      }
      buttons();
    },
    listen,
  );
  el('moves').addEventListener(
    'change',
    (event) => {
      if (!review) return;
      const box = event.target as HTMLInputElement;
      const id = review.rows[+box.value].id;
      if (box.checked) selected.add(id);
      else selected.delete(id);
      buttons();
    },
    listen,
  );
  function current() {
    if (!review || fixtures !== draft().fixtures) throw Error('Review the latest positions first.');
    return review;
  }
  action('apply', () => {
    const count = selected.size;
    replace(current().apply(selected));
    compare();
    message(
      'Updated ' +
        count +
        ' mounts in the draft. Check hanging offsets, cable lengths and focus before applying.',
    );
  });
  action('save', () => {
    const copy = current().revise(selected);
    download(name.replace(/\.dxf$/i, ' - revised.dxf'), copy, 'application/dxf');
    message('Created a DXF copy with ' + selected.size + ' revised blocks.');
  });
  return () => {
    if (review && fixtures !== draft().fixtures) clear('Positions changed. Review again.');
  };
}
