import type { Icon } from './ui';

export type Command = [
  action: string,
  glyph: Icon,
  title: string,
  description: string,
  shortcut?: string,
  keywords?: string,
];

const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const names = new Map([
    ['new', 'new'], ['new show', 'new'], ['new project', 'new'], ['open', 'open'],
    ['open file', 'open'], ['open show', 'open'], ['open project', 'open'],
    ['export show', 'save'], ['export project', 'save'], ['save', 'showFiles'], ['save as', 'showFiles'],
    ['undo', 'undo'], ['redo', 'redo'], ['add light', 'addFixture'], ['add lights', 'addFixture'],
    ['add fixture', 'addFixture'], ['add fixtures', 'addFixture'], ['compare mvr', 'compareMvr'],
    ['cad revision', 'importMvr:cad'], ['resume cad review', 'importMvr:cad'], ['merge mvr', 'importMvr:cad'],
    ['update mvr', 'reviseMvr'], ['native projects', 'exchange:native'], ['file exchange', 'exchange'],
    ['ai director', 'conduct'], ['show director', 'conduct'], ['tracking', 'tracking'],
    ['help', 'help'], ['shortcuts', 'help'],
    ['cue monitor', 'monitor'], ['second screen', 'monitor'], ['operator monitor', 'monitor'],
    ['layout', 'workspace'], ['workspace', 'workspace'], ['workspaces', 'workspace'],
]);

export function exactTool(query: string): string | undefined {
  return names.get(normalize(query));
}

/** Reserve partial and invalid U addresses too, without swallowing "DMX universe routing". */
export function isChannelLookup(text: string) {
  return /^(?:dmx(?=[\s:#@])\s*[:@#]?\s*)?u[+-]?\d[\d\s./:+-]*$/i.test(text.trim().normalize('NFKC'));
}

/** Only explicit numeric locators are exclusive. "Cue timing" must still find the timing editor. */
export function directLookup(text: string) {
  return isChannelLookup(text) ||
    /^(?:cue|fixture|dmx)(?=[\s:#@])\s*[:@#]?\s*[\d.]+(?:\s*[/:.]\s*\d+)?$|^mvr\s+id\s+\S/i.test(text.trim().normalize('NFKC'));
}

// Preserve the production order on a tie. No score can turn a search into an automatic command.
export function rankTools(items: Command[], query: string) {
  const text = normalize(query);
  if (!text) return [];
  const words = text.split(' ');
  return items.map((item) => {
    const [, , title, detail, key, terms] = item;
    const name = normalize(title);
    const tokens = normalize([title, detail, terms, key].join(' ')).split(' ');
    let score = 0;
    if (name === text) score = 6;
    else if (name.startsWith(text)) score = 5;
    else if (name.split(' ').includes(text)) score = 4;
    else if (name.includes(text)) score = 3;
    else if (words.every(w => tokens.includes(w))) score = 2;
    else if (words.every(w => tokens.some(t => t.startsWith(w) || (w.length > 2 && t.includes(w))))) score = 1;
    return { item, score };
  }).filter(row => row.score).sort((a, b) => b.score - a.score).map(row => row.item);
}
