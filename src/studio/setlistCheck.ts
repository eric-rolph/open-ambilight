import { StudioAudio } from './audio';
import { buildPatch } from './patch';
import { preflight, type PreflightItem } from './preflight';
import { nextIn, prepareItem, setCompatibility } from './setRun';
import type { SetItem, SetList } from './setlist';

export type SetCheck = {
  issue: string;
  songs: { index: number; items: PreflightItem[] }[];
  errors: number;
  reviews: number;
};

// Use the same load path as standby. No playback, output or audio buffers
// kept between checks. An unreadable song must not skip the rest of the set.
async function loadSilent(item: SetItem, signal: AbortSignal) {
  const player = new StudioAudio();
  const release = () => player.dispose();
  signal.addEventListener('abort', release, { once: true });
  try {
    await prepareItem(item, player);
  } finally {
    signal.removeEventListener('abort', release);
    release();
  }
}

export async function checkSet(
  list: SetList,
  signal: AbortSignal,
  progress: (index: number) => void,
  testAudio = loadSilent,
): Promise<SetCheck> {
  signal.throwIfAborted();
  const issue = setCompatibility(list);
  const report: SetCheck = { issue, songs: [], errors: issue ? 1 : 0, reviews: 0 };
  for (const [index, item] of list.items.entries()) {
    if (item.skip) continue;
    progress(index);
    // Yield between items for cancellation and the preview on long sets.
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal.throwIfAborted();
    const items = preflight(item.show, buildPatch(item.show.fixtures)).filter((i) => i.severity !== 'info');
    if (item.audio === 'file') {
      try {
        await testAudio(item, signal);
      } catch (e) {
        signal.throwIfAborted();
        items.unshift({
          severity: 'error',
          title: 'Music unavailable',
          detail: e instanceof Error ? e.message : 'Could not load this recording.',
        });
      }
    }
    signal.throwIfAborted();
    if (item.end === 'next' && nextIn(list, index) < 0)
      items.push({
        severity: 'review',
        title: 'Auto next has no standby',
        detail: 'This is the last enabled song. The last look will hold.',
      });
    for (const i of items) {
      if (i.severity === 'error') report.errors++;
      else report.reviews++;
    }
    report.songs.push({ index, items });
  }
  return report;
}

export function checkText(list: SetList, report: SetCheck) {
  const lines = [
    list.name + ' · Set check',
    report.songs.length +
      ' enabled · ' +
      report.errors +
      (report.errors === 1 ? ' error · ' : ' errors · ') +
      report.reviews +
      ' to review',
    report.issue || 'Same patch across enabled songs.',
    'Software and file checks only. Verify physical routing and rehearse before output.',
  ];
  for (const { index, items } of report.songs) {
    const song = list.items[index];
    lines.push(
      '',
      index + 1 + ' · ' + song.name + ' · ' + (song.audio === 'file' ? song.file?.name : song.audio),
    );
    if (!items.length) lines.push('No findings.');
    for (const i of items)
      lines.push(
        i.severity.toUpperCase() +
          ' · ' +
          i.title +
          (i.cueIndex !== undefined ? ' · cue ' + (i.cueIndex + 1) : ''),
        '  ' + i.detail,
      );
  }
  return lines.join('\r\n') + '\r\n';
}
