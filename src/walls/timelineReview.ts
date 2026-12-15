import { rates, type Rate } from '../studio/timecode';
import { cmxRate } from './edl';
import { conformEdl, readTimeline, type Conform } from './interchange';
import type { Score } from './score';

const el = (id: string) => document.getElementById(id)!;
const select = (id: string) => el(id) as HTMLSelectElement;
const short = (hz: number) => Number(hz.toFixed(3)) + ' fps';
export function rateControls() {
  for (const rate of rates) {
    const label = rate === '29.97df' ? '29.97 DF' : rate + ' fps';
    for (const id of ['timelineRate', 'reviewRate']) select(id).add(new Option(label, rate));
  }
  select('timelineRate').value = '30';
  return () => select('timelineRate').value as Rate;
}

export function reviewTimeline(
  name: string,
  text: string,
  music: string,
  length: number,
  deckSize: number,
  rate: Rate,
): Promise<Score | undefined> {
  const dialog = el('timelineReview') as HTMLDialogElement;
  const edl = /\.edl$/i.test(name);
  if (dialog.open) throw Error('Finish reviewing this timeline first.');
  const choose = select('reviewRate');
  const expected = edl ? cmxRate(text) : undefined;
  choose.value = expected ?? rate;
  choose.disabled = !!expected;
  el('reviewRateLabel').hidden = !edl;
  el('reviewName').textContent = name;
  el('reviewDeck').textContent = deckSize
    ? 'Replacing stops and unloads the current deck. Undo restores the score only.'
    : '';
  const summary = el('reviewStats'),
    slots = el('reviewSlots'),
    loss = el('reviewLoss');
  const apply = el('reviewApply') as HTMLButtonElement;
  let next: Conform | undefined;
  function refresh() {
    slots.replaceChildren();
    summary.classList.remove('error');
    loss.textContent = '';
    apply.disabled = true;
    next = undefined;
    try {
      next = edl ? conformEdl(text, music, length, choose.value as Rate) : readTimeline(text, music, length);
      const { score, native, origin, audio } = next;
      summary.textContent = [
        score.scenes.length + ' cuts',
        length.toFixed(3) + ' s',
        short(next.rate),
        native ? 'Wall metadata' : 'Cuts only',
      ].join(' · ');
      const warnings = [
        native
          ? 'Wall settings and flash events stay on the song clock.'
          : 'Imported cuts are pinned. The editor uses fallback generators until media is linked.',
        'Wall flashes start disabled. External markers and editor effects do not transfer.',
      ];
      if (audio) warnings.push('Ignoring ' + audio + ' audio track(s).');
      if (origin) warnings.push('Record origin ' + origin.toFixed(3) + ' s becomes zero.');
      if (next.slots.length)
        warnings.push(
          'Add media in slot order and link each slot in Director. No files or URLs open automatically.',
        );
      loss.textContent = warnings.join(' ');
      for (const { number, label } of next.slots) {
        const row = document.createElement('div');
        row.textContent = '0' + number + '   ·   ' + label;
        slots.append(row);
      }
      apply.disabled = false;
    } catch (e) {
      summary.classList.add('error');
      summary.textContent =
        e instanceof SyntaxError
          ? 'Choose a valid OTIO JSON timeline.'
          : e instanceof Error
            ? e.message
            : 'Could not read this timeline.';
    }
  }
  refresh();
  choose.onchange = refresh;
  el('reviewCancel').onclick = () => dialog.close('cancel');
  apply.onclick = () => dialog.close('apply');
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.onclose = () => {
      choose.onchange = dialog.onclose = null;
      slots.replaceChildren();
      resolve(dialog.returnValue === 'apply' ? next?.score : undefined);
    };
  });
}
