import { groups, type Cue, type Layer, type Show } from './model';
import { arcPalettes } from './arcLook';
import { leadOf } from './figures';
import { followsArcColor, visibleColors } from './arcColor';
import { esc, pad } from './ui';
import './arcLayers.css';

export function colorStyle(c: Cue, l: Layer) {
  const [a, b, d] = visibleColors(c, l);
  return `--a:${a};--b:${b};--c:${d}`;
}

function source(c: Cue, l: Layer) {
  if (l.keepColor) return 'Layer kept';
  if (followsArcColor(c, l)) return 'Arc · ' + arcPalettes[c.arc!.palette];
  return c.arc && c.arc.palette !== 'source' ? 'Mask or rest' : 'Layer colors';
}
function dots(colors: string[]) {
  return `<span class="arc-dots" aria-label="${colors.join(' ')}">${colors.map((x) => `<i title="${x}" style="background:${x}"></i>`).join('')}</span>`;
}
export function colorStatus(c: Cue, l: Layer) {
  return dots(visibleColors(c, l)) + source(c, l);
}
export function colorInspector(c: Cue, l: Layer) {
  if (!c.arc && !l.keepColor) return '';
  return `<div class="arc-inspector">
   <button class="text" data-act="arc" title="Edit Song arc">${colorStatus(c, l)}</button>
   <button class="box" data-act="keepColor" title="${l.keepColor ? 'Let Song arc change this layer’s colors' : 'Use layer colors through future palette changes'}">${l.keepColor ? 'Follow arc' : 'Keep color'}</button>
   ${followsArcColor(c, l) ? '<small>Editing a layer color keeps it through arc changes.</small>' : ''}
   </div>`;
}

export function matchingLayers(s: Show, ids: number[], filter: string) {
  return ids.flatMap((i) => {
    const cue = s.cues[i];
    if (cue.arc?.locked) return [];
    const lead = leadOf(cue);
    return cue.layers.flatMap((l, j) =>
      filter === 'every' ||
      (filter === 'linked' && l.links?.color) ||
      (filter === 'lead' && lead === j) ||
      (filter === 'mask' ? l.mask : !l.mask && filter === 'target-' + l.target)
        ? [{ i, j, kept: !!l.keepColor }]
        : [],
    );
  });
}
export function layerRows(s: Show, i: number) {
  const c = s.cues[i];
  return (
    `<div class="arc-layer-heading"><b>Cue ${pad(i + 1)} · ${esc(c.name)}</b><small>${c.arc?.locked ? 'Unlock this cue to edit' : 'Layer colors → Draft'}</small></div>` +
    c.layers
      .map((l, j) => {
        const label = l.mask
          ? l.mask.length + ' picked'
          : l.target === 'all'
            ? 'All fixtures'
            : groups[l.target];
        const name = l.links?.color && s.library?.find((e) => e.id === l.links!.color)?.name;
        const action = l.keepColor ? 'Follow arc' : 'Keep color';
        return `<div class="arc-layer-pick">
    <span><b>${esc(l.name)}</b><small>${l.enabled ? '' : 'Off · '}${label}${name ? ' · ' + esc(name) : ''}</small></span>
    <button type="button" class="cm-box" data-arc-layer="${j}" aria-label="${action} on ${esc(l.name)}" ${c.arc?.locked ? 'disabled' : ''}>${action}</button>
    <div>${dots(l.colors)} → ${dots(visibleColors(c, l))}<strong>${source(c, l)}</strong></div>
    </div>`;
      })
      .join('')
  );
}
export function filterOptions(s: Show) {
  const keys = new Set(s.cues.flatMap((c) => c.layers.map((l) => (l.mask ? 'mask' : 'target-' + l.target))));
  const options: Record<string, string> = {
    every: 'All layers',
    lead: 'Lead layer in each cue',
    linked: 'Linked color palettes',
    mask: 'Picked fixtures',
    'target-all': 'All-fixture layers',
  };
  for (const [key, name] of Object.entries(groups)) options['target-' + key] = name;
  return Object.entries(options)
    .filter(([key]) => ['every', 'lead', 'linked'].includes(key) || keys.has(key))
    .map(([key, name]) => `<option value="${key}">${esc(name)}</option>`)
    .join('');
}
