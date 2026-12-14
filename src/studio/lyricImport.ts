export type LyricLine = { text: string; time?: number };
type AddLine = (text: string, ms?: number) => void;

const maxLines = 1024;
const lineLimit = 'Use up to 1,024 lyric lines, including repeats.';
const timestamp = /^(?:(\d{1,2}):)?(\d{1,4}):([0-5]\d)(?:[.,](\d{1,3}))?$/;

function milliseconds(value: string, n: number) {
  const m = timestamp.exec(value);
  if (!m || (m[1] && +m[2] >= 60))
    throw Error('Check the timestamp at line ' + n + '. Use mm:ss.xx or hh:mm:ss.mmm.');
  return (
    ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number((m[4] ?? '').padEnd(3, '0'))
  );
}

function lyricText(text: string) {
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    /[\x00-\x1f\x7f\u2028\u2029]/.test(text) ||
    text.trim().length > 240
  )
    throw Error('Use 1–240 characters of text per lyric line, including simultaneous parts.');
  return text.trim();
}

function lrc(rows: string[], add: AddLine, warnings: string[]) {
  let offset = 0;
  // Metadata can follow the lyrics. Apply the final file-wide offset once.
  for (const row of rows) {
    if (!/^\[offset\s*:/i.test(row)) continue;
    const tag = /^\[offset\s*:\s*([+-]?\d+)\s*\]$/i.exec(row);
    if (!tag || Math.abs(+tag[1]) > 86400000) throw Error('Check the LRC offset in milliseconds.');
    offset = +tag[1];
  }
  if (offset)
    warnings.push(
      'LRC offset moves lines ' + Math.abs(offset) + ' ms ' + (offset > 0 ? 'earlier.' : 'later.'),
    );
  let enhanced = false;
  rows.forEach((row, i) => {
    if (
      !row ||
      /^\[(?:ar|al|ti|au|by|length|offset|re|tool|ve|la|id|language|artist|title)\s*:[^\]]*\]$/i.test(row)
    )
      return;
    const starts: number[] = [];
    while (/^\[\s*[+-]?\d+\s*:/.test(row)) {
      if (starts.length >= maxLines) throw Error(lineLimit);
      const end = row.indexOf(']');
      if (end < 0) throw Error('Close the timestamp at line ' + (i + 1) + ' with ].');
      starts.push(milliseconds(row.slice(1, end).trim(), i + 1));
      row = row.slice(end + 1).trimStart();
    }
    // Keep the line anchor even when the first word starts slightly later.
    const text = row
      .replace(/<(\d{1,4}:\d{2}(?:[.,]\d{1,3})?)>/g, (_, stamp) => {
        const ms = milliseconds(stamp, i + 1);
        if (!starts.length) starts.push(ms);
        enhanced = true;
        return '';
      })
      .trim();
    if (!text) return;
    if (!starts.length) add(text);
    for (const start of starts) add(text, start - offset);
  });
  if (enhanced) warnings.push('Imported word-timed lyrics as whole lines.');
}

const entities: Record<string, string> = {
  amp: '&',
  gt: '>',
  lt: '<',
  quot: '"',
  apos: "'",
  '#39': "'",
  nbsp: ' ',
};

function captions(rows: string[], add: AddLine) {
  let i = 0;
  while (i < rows.length) {
    if (!rows[i]) {
      i++;
      continue;
    }
    const start = i;
    while (i < rows.length && rows[i]) i++;
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(rows[start])) continue;
    // An optional cue identifier precedes the timing row in either format.
    const timing = rows[start].includes('-->') ? start : start + 1;
    const header = timing < i && /^(\S+)\s*-->\s*(\S+)(?:\s+.*)?$/.exec(rows[timing]);
    if (!header) throw Error('Check the caption timing near line ' + (start + 1) + '.');
    const ms = milliseconds(header[1], timing + 1);
    if (milliseconds(header[2], timing + 1) <= ms)
      throw Error('End the caption after its start at line ' + (timing + 1) + '.');
    const raw = rows.slice(timing + 1, i).join(' ');
    if (raw.includes('-->'))
      throw Error('Leave a blank line between captions near line ' + (timing + 1) + '.');
    // Caption formatting is stripped as text. Never interpret imported HTML.
    const text = raw
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^<>]*>|\{\\[^{}]*\}/g, '')
      .replace(/&(amp|gt|lt|quot|apos|#39|nbsp);/g, (_, name) => entities[name])
      .replace(/\s+/g, ' ')
      .trim();
    if (text) add(text, ms);
  }
}

export function parseLyricText(text: string, duration: number): { lines: LyricLine[]; warnings: string[] } {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 86400)
    throw Error('Check the song duration.');
  if (typeof text !== 'string' || text.length > 2 * 1024 * 1024) throw Error('Use a lyric file under 2 MB.');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw Error('Choose a UTF-8 lyric or caption file.');
  const rows = text
    .trim()
    .split(/\r\n?|\n/)
    .map((row) => row.replaceAll('\t', ' ').trim());
  const warnings: string[] = [];
  const timed = new Map<number, Set<string>>();
  const untimed: LyricLine[] = [];
  let count = 0,
    skipped = 0,
    combined = 0;
  const add: AddLine = (raw, ms) => {
    if (++count > maxLines) throw Error(lineLimit);
    const value = lyricText(raw);
    if (ms === undefined) untimed.push({ text: value });
    else if (ms < 0 || ms / 1000 >= duration) skipped++;
    else {
      const parts = timed.get(ms);
      if (parts) {
        parts.add(value);
        combined++;
      } else timed.set(ms, new Set([value]));
    }
  };
  if (/^WEBVTT(?:\s|$)/.test(rows[0]) || rows.some((row) => /^\d+:\S+\s*-->/.test(row))) captions(rows, add);
  else lrc(rows, add, warnings);
  if (!count) throw Error('Add at least one lyric line.');
  if (skipped === count)
    throw Error('All lyric times fall outside this song. Check the duration and offset.');
  const describe = (n: number) => n + (n === 1 ? ' line' : ' lines');
  if (skipped) warnings.push('Skipped ' + describe(skipped) + ' outside the song.');
  if (combined) warnings.push('Merged ' + describe(combined) + ' with matching start times.');
  if (untimed.length && timed.size)
    warnings.push(
      'Moved ' + untimed.length + ' untimed ' + (untimed.length === 1 ? 'line' : 'lines') + ' to the end.',
    );
  const lines = Array.from(timed, ([ms, parts]) => ({
    time: ms / 1000,
    text: lyricText([...parts].join(' / ')),
  }));
  lines.sort((a, b) => a.time - b.time);
  return { lines: [...lines, ...untimed], warnings };
}

export function lyricLrc(lines: LyricLine[]): string {
  if (lines.length > maxLines) throw Error(lineLimit);
  const timed = lines.filter((l): l is Required<LyricLine> => l.time !== undefined);
  if (!timed.length) throw Error('Time at least one line before exporting LRC.');
  return timed
    .sort((a, b) => a.time - b.time)
    .map(({ time, text }) => {
      if (!Number.isFinite(time) || time < 0 || time >= 86400)
        throw Error('Check lyric times before exporting.');
      const ms = Math.round(time * 1000);
      return (
        '[' +
        String(Math.floor(ms / 60000)).padStart(2, '0') +
        ':' +
        String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
        '.' +
        String(ms % 1000).padStart(3, '0') +
        ']' +
        lyricText(text) +
        '\n'
      );
    })
    .join('');
}
