import { opts, esc, icon } from './ui';
import { sparkline } from './motionGraph';
import { patterns, styles, lookFor, scoreLooks, type LookOptions } from './showLooks';
import type { Colors, Show } from './model';
import type { Index } from './motionEdit';
import './showLooks.css';

const names = (list: Record<string, { title: string }>) =>
  Object.fromEntries(Object.entries(list).map(([k, v]) => [k, v.title]));
const looksView = () => `
<label>Show style<select id="cm-look-style">${opts(names(styles), 'canyon')}</select></label>
<div class="cl-style">
<div id="cm-look-strip" aria-hidden="true"></div>
<div class="cl-sequence"><span>Opening</span><span>Peak</span></div>
<p id="cm-look-note"></p>
</div>
<label>Pattern<select id="cm-look-pattern">${opts({ score: 'Follow cue sections', ...names(patterns) }, 'score')}</select></label>
<div class="cm-pair">
<label>Colors<select id="cm-look-palette">${opts({ style: 'Show style', current: 'Keep current', custom: 'Custom' }, 'style')}</select></label>
<label>Length<select id="cm-look-pace">${opts({ normal: 'As written', slow: 'Double', fast: 'Half', fit: 'Fit cue' }, 'normal')}</select></label>
</div>
<div id="cm-look-swatches">${['Base', 'Body', 'Accent'].map((n, i) => `<label>${n}<input type="color" id="cm-look-color${i}" aria-label="${n} color"></label>`).join('')}</div>
<label id="cm-look-link-row"><input id="cm-look-local" type="checkbox">Replace linked colors locally</label>
<div class="cl-actions">
<button type="button" id="cm-look-song" class="cm-box">Select song leads</button>
<button type="button" id="cm-look-use" class="cm-main">${icon('Play', 15)}Try in draft</button>
</div>
<div id="cm-look-sample"></div>
<small id="cm-look-advice"></small>
<small>Replaces the effect, response and keys on eligible layers. Check movement and transitions before applying.</small>
`;

type Options = {
  root: HTMLElement;
  show: () => Show;
  index: () => Index;
  selection: () => Index[];
  apply: (show: Show, message: string) => void;
  leads: () => void;
  attempt: (fn: () => void) => void;
};
export function looksPanel({ root, show, index, selection, apply, leads, attempt }: Options) {
  const panel = root.querySelector<HTMLElement>('#cm-looks-panel')!;
  panel.innerHTML = looksView();
  const el = (id: string) => root.querySelector<HTMLElement>('#cm-look-' + id)!;
  const input = (id: string) => el(id) as HTMLInputElement;
  const colors = [0, 1, 2].map((i) => input('color' + i));
  const options = (): LookOptions => ({
    style: input('style').value as LookOptions['style'],
    pattern: input('pattern').value as LookOptions['pattern'],
    palette:
      input('palette').value === 'custom'
        ? (colors.map((c) => c.value) as Colors)
        : (input('palette').value as 'style' | 'current'),
    pace: input('pace').value as LookOptions['pace'],
    localColor: input('local').checked,
  });
  function refresh() {
    if (panel.hidden) return;
    const o = options();
    const s = show(),
      p = index(),
      l = s.cues[p.cue].layers[p.layer];
    const { scene, pattern, colors: palette, choreography } = lookFor(s, p, o);
    const recipe = styles[o.style];
    el('strip').style.background =
      'linear-gradient(90deg,' + [...recipe.opening, ...recipe.peak].join(',') + ')';
    el('note').textContent = recipe.description;
    const linked = !!l.links?.color && !o.localColor;
    input('local').disabled = o.palette === 'current';
    colors.forEach((c, i) => {
      c.disabled = linked;
      if (!Array.isArray(o.palette)) c.value = palette[i];
    });
    el('sample').innerHTML =
      `<span><b>${esc(pattern.title)}</b><small>${scene} · ${+choreography.beats.toFixed(3)} beats${choreography.loop ? ' ↻' : ''}</small></span>${sparkline(choreography, l)}`;
    const advice = el('advice');
    advice.classList.toggle('cm-warn', o.pattern === 'double');
    advice.textContent =
      o.pattern === 'double'
        ? 'Two intensity accents in one cue. The pattern plays once per cue trigger. Cue loop repeats the preview.'
        : linked
          ? 'This layer keeps its linked colors. Replace locally to use new colors only in the selection.'
          : 'Edit the result in Keys or drag the curve. Compare Original and Draft on stage.';
  }
  for (const id of ['style', 'pattern', 'pace', 'palette', 'local']) input(id).onchange = refresh;
  for (const c of colors)
    c.oninput = () => {
      input('palette').value = 'custom';
      refresh();
    };
  el('song').onclick = () => attempt(leads);
  el('use').onclick = () =>
    attempt(() => {
      const o = options(),
        result = scoreLooks(show(), selection(), o);
      if (!result.changed && result.skipped)
        throw Error('No new looks. Check locks, dark layers, saved reference cues and marks.');
      apply(
        result.show,
        styles[o.style].title +
          ' · ' +
          result.changed +
          ' changed · ' +
          result.skipped +
          ' skipped · Undo to restore',
      );
    });
  return refresh;
}
