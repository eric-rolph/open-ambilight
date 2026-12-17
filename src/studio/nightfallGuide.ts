import { archive, demoSlot, lessons, mixes } from './demoLibrary';
import { openFrameReview } from './frameReview';
import { storeKey } from './history';
import { recordingLength } from './nightfallRecording';
import { btn, clock, dialog, esc, icon, open } from './ui';
import './nightfallGuide.css';

function saved(id: string) {
  try {
    const key = storeKey + '-' + demoSlot(id);
    return !!(localStorage.getItem(key) || localStorage.getItem(key + '-running-order'));
  } catch {
    return false;
  }
}

export function nightfallGuide(time: number | undefined, paused: boolean, monitor: () => AudioBuffer | undefined, launch: (action: string) => void) {
  const canResume = time !== undefined && time > 0 && time < recordingLength;
  const badge = (id: string) => (saved(id) ? '<small class="ng-save">Saved here</small>' : '');
  const row = ({ mix, icon: glyph, title, hint, at, comparison }: (typeof lessons)[number]) => {
    const name = mixes[mix].name;
    const openLabel = comparison ? 'Open' : mix === 'touring' ? 'Open patch' : 'Open seats';
    return `<div class="ng-row">
      <div class="ng-glyph">${icon(glyph, 20)}</div>
      <div class="ng-copy">
        <div class="ng-names">${comparison ? esc(comparison.label) + ' → ' : ''}${esc(name)}${badge(mix)}</div>
        <h3>${esc(title)}</h3><p>${esc(hint)}</p>
      </div>
      <div class="ng-actions">
        ${comparison ? `<button type="button" data-compare="${mix}" aria-label="Compare ${esc(name)} at ${clock(at)}">${icon('Columns2', 15)}Compare ${clock(at)}</button>` : ''}
        ${btn('concert:' + mix, null, openLabel, 'Open ' + name + ' in a separate workspace', 'ng-open', 'data-study="' + mix + '"')}
      </div>
    </div>`;
  };
  const previous = archive
    .map(([action, glyph, label, hint]) => {
      const id = action.split(':')[1];
      if (id === 'nightfall' && !saved(id)) return '';
      return `<button type="button" class="menuitem" data-act="${action}">${icon(glyph, 17)}
      <span>${esc(label)}<small>${esc(hint)}</small></span>${badge(id)}${icon('ChevronRight', 14)}</button>`;
    })
    .join('');
  open(
    'Inside Nightfall',
    `
    <p class="ng-intro">One recording · 32 cues · 400 fixtures</p>
    <p>Choose Compare to see both designs and loop a passage. Open restores your saved edits.</p>
    ${canResume ? `<label class="ng-here"><input type="checkbox" id="ng-here" ${paused ? 'checked' : ''}>Keep my position at ${clock(time)} when opening a study</label>` : ''}
    <div class="ng-list">${lessons
      .filter((l) => l.comparison)
      .map(row)
      .join('')}</div>
    <h3 class="ng-rigs">Explore the rig</h3>
    <div class="ng-list">${lessons
      .filter((l) => !l.comparison)
      .map(row)
      .join('')}</div>
    <details id="ng-archive"><summary>Earlier versions & saved shows</summary>${previous}</details>
    <div>${btn('source', 'ArrowLeft', 'Audio source')}</div>`,
  );
  dialog.className = 'nightfall-guide';
  const here = dialog.querySelector<HTMLInputElement>('#ng-here');
  dialog.querySelectorAll<HTMLButtonElement>('[data-study]').forEach((button) => {
    button.onclick = (event) => {
      event.stopPropagation();
      // Keep the choice with the action across a pending Director handoff.
      launch(button.dataset.act + ':study:' + (here?.checked ? time : ''));
    };
  });
  dialog.querySelectorAll<HTMLButtonElement>('[data-compare]').forEach((button) => {
    button.onclick = () => {
      const lesson = lessons.find((l) => l.mix === button.dataset.compare)!;
      const comparison = lesson.comparison!;
      const mix = mixes[lesson.mix];
      openFrameReview({
        original: comparison.create(),
        originalLabel: comparison.label,
        draft: mix.create(),
        at: lesson.at,
        camera: comparison.camera ?? 'front',
        initialLayout: 'pair',
        name: mix.name,
        guidance: lesson.hint,
        passage: { ...comparison.passage, openStudy: true },
        versions: [],
        music: Object.assign(async () => ({ audio: 'measured' as const, sensitivity: 1 }), { monitor }),
        seekLabel: 'Open B here',
        seek: (at) => launch('concert:' + lesson.mix + ':study:' + at),
      });
    };
  });
}
