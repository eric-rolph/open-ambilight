import { creative, selectedLayers } from './cueCommands';
import {
  attributes,
  validateLibrary,
  libraryKinds,
  applyPalette,
  makeEntry,
  maxLibrary,
  syncLibrary,
  unlinkLayer,
  usesOf,
  type LibraryEntry,
  type LibraryKind,
  type Use,
} from './library';
import { resolveMask, uid, type Show } from './model';
import { makeLayer } from './presets';
import { changeLayer } from './revision';
import type { Step } from './showPlan';

const layerCount = (n: number) => n + (n === 1 ? ' layer' : ' layers');

function select(show: Show, text: string, cue: number, layer: number): Use[] {
  const m =
    /^(?:cues?\s+("[^"]+"|[^\s"]+)|executor\s+([1-9]\d?)\s+steps?\s+(all|[1-9]\d?(?:-[1-9]\d?)?))\s+layers?\s+("[^"]+"|[^\s"]+)$/i.exec(
      text,
    );
  if (!m) throw Error('Choose cue 1-4 layer lead or executor 4 step all layer 1.');
  const executor = m[2] ? show.executors?.find((e) => e.slot === +m[2]) : undefined;
  if (m[2] && !executor) throw Error('Choose a programmed executor.');
  if (executor?.sequenceSource) throw Error('Edit the source playback or detach a local copy in Live.');
  const matches = executor
    ? selectedLayers(executor.steps, m[3], m[4], -1, -1).map((entry) => ({
        ...entry,
        executor,
        step: executor.steps.indexOf(entry.cue),
      }))
    : selectedLayers(show.cues, m[1], m[4], cue, layer);
  if (!matches.length) throw Error('No layers match that selection.');
  return matches;
}

function audition(show: Show, use?: Use) {
  if (!use) return {};
  return use.executor
    ? { executor: use.executor.slot, executorStep: use.step! + 1 }
    : { cueIndex: show.cues.indexOf(use.cue), layerIndex: use.index };
}

function nameOf(show: Show, kind: LibraryKind, name: string, except?: string) {
  const title = name.trim();
  if (!title || title.length > 96) throw Error('Use a palette name of 1–96 characters.');
  if (
    show.library?.some(
      (e) => e.id !== except && e.kind === kind && e.name.toLowerCase() === title.toLowerCase(),
    )
  )
    throw Error('That palette name is already used for ' + kind + '.');
  return title;
}

function duplicateName(show: Show, entry: LibraryEntry) {
  const names = new Set(show.library?.filter((e) => e.kind === entry.kind).map((e) => e.name.toLowerCase()));
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' copy' : ' copy ' + i;
    const label = entry.name.slice(0, 96 - suffix.length) + suffix;
    if (!names.has(label.toLowerCase())) return label;
  }
}

// Resolve quoted names against the current working library. Numbers continue to work
// when two attribute families happen to use the same name.
function numberOf(show: Show, name: string) {
  const ids = (show.library ?? []).flatMap((e, i) =>
    e.name.toLowerCase() === name.trim().toLowerCase() ? [i + 1] : [],
  );
  if (!ids.length) throw Error('Could not find that palette. Use its number or exact name.');
  if (ids.length > 1) throw Error('More than one palette has that name. Use a palette number.');
  return ids[0];
}
export function paletteBrief(brief: string, show: Show) {
  return brief.replace(
    /\bpalette\s+["“]([^"“”\r\n]+)["”]/gi,
    (_, name: string) => 'palette ' + numberOf(show, name),
  );
}

// Apply the ordinary cue grammar only to fields owned by this palette.
// Selecting an effect or routing fixtures while changing color must fail.
function adjust(show: Show, entry: LibraryEntry, raw: string) {
  if (entry.kind === 'group') {
    const m = /^fixtures?\s+(.+)$/i.exec(raw);
    if (!m) throw Error('Choose fixtures explicitly, for example group fixtures 1-4,7.');
    entry.values = { target: 'all', mask: resolveMask(m[1], show.fixtures) };
    return;
  }
  if (entry.kind === 'point') {
    const axes = raw.split(/\s+/);
    const { width, height, depth } = show.venue;
    const delta =
      /^(left|right|upstage|downstage|up|down)\s+(\d+(?:\.\d+)?|\.\d+)\s*(?:m|meters?|metres?)?$/i.exec(raw);
    if (delta) {
      const p = entry.values.point!;
      const side = delta[1].toLowerCase();
      const axis =
        side === 'left' || side === 'right'
          ? 'x'
          : side === 'upstage' || side === 'downstage'
            ? 'depth'
            : 'y';
      const extent = axis === 'x' ? width : axis === 'depth' ? depth : height;
      const direction = side === 'upstage' || side === 'right' || side === 'down' ? 1 : -1;
      const value = p[axis] + (direction * Number(delta[2])) / extent;
      if (!Number.isFinite(value) || value < -1e-10 || value > 1 + 1e-10)
        throw Error('That move would take the focus outside the venue.');
      entry.values = { point: { ...p, [axis]: Math.min(1, Math.max(value, 0)) } };
      return;
    }
    const bounds = [width, height, depth];
    if (axes.length !== 3 || axes.some((n, i) => !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(n) || +n > bounds[i]))
      throw Error('Enter X Y Z in metres within the venue, measured from front left, Y up.');
    entry.values = { point: { x: +axes[0] / width, y: 1 - +axes[1] / height, depth: +axes[2] / depth } };
    return;
  }
  const allowed: readonly string[] = attributes[entry.kind];
  const base = makeLayer(entry.values);
  const instruction = entry.kind === 'level' && /^[\d.]+%?(?:,|$| and )/.test(raw) ? 'level ' + raw : raw;
  const edit = creative(instruction, base)(base);
  if (Object.keys(edit).some((key) => !allowed.includes(key.replace(/Factor$/, ''))))
    throw Error('Use only ' + entry.kind + ' controls in this palette.');
  const next = changeLayer(base, edit);
  entry.values = makeEntry(show, entry.kind, entry.name, next).values;
}

export function resolvePaletteName(show: Show, line: string) {
  return line.replace(
    /^palette\s+["“]([^"“”]+)["”](?=\s)/i,
    (_, name: string) => 'palette ' + numberOf(show, name),
  );
}
export function libraryCommand(show: Show, line: string, cue: number, layer: number): Step | undefined {
  if (!/^palette\b/i.test(line)) return;
  if (/[\x00-\x1f;\u2028\u2029]/.test(line)) throw Error('Use one palette edit per line.');
  const library = (show.library ??= []);
  const [, selector = '', action = '', ...words] = line.trim().split(/\s+/);
  const key = selector.toLowerCase(),
    verb = action.toLowerCase(),
    args = words.join(' ');
  const source = (scope: string) => {
    const matches = select(show, scope, cue, layer);
    if (matches.length !== 1) throw Error('Store from exactly one layer.');
    return matches[0];
  };
  if (verb === 'store' || verb === 'duplicate') {
    if (library.length >= maxLibrary) throw Error('Use at most ' + maxLibrary + ' shared palettes.');
  }
  if (verb === 'store' && Object.hasOwn(libraryKinds, key)) {
    const kind = key as LibraryKind;
    if (/^from\b/i.test(args)) throw Error('Name the palette before its source.');
    const parts = args.split(/\s+from\s+/i);
    if (parts.length > 2 || /\sfrom$/i.test(args)) throw Error('Specify just one source layer.');
    const name = nameOf(show, kind, parts[0]);
    const from = source(parts[1] ?? 'cue current layer current');
    library.push(makeEntry(show, kind, name, from.layer));
    return {
      title: 'Store ' + kind + ' palette ' + library.length,
      detail: name + ' · ' + from.layer.name + ' · stored without linking',
      ...audition(show, from),
    };
  }
  const number = key === 'last' ? library.length : /^0?[1-9]\d{0,2}$/.test(key) ? +key : 0;
  const entry = library[number - 1];
  if (!entry) throw Error('Choose an existing palette number or try palette color store Arctic.');
  const title = 'Palette ' + number + ' · ' + entry.name;
  if (verb === 'duplicate') {
    const name = args ? nameOf(show, entry.kind, args) : duplicateName(show, entry);
    library.push({ ...entry, id: uid(), name, values: structuredClone(entry.values) });
    return {
      title: 'Duplicate palette ' + number,
      detail: 'Palette ' + library.length + ' · ' + name + ' · independent copy',
    };
  }
  const uses = usesOf(show, entry.id);
  if (verb === 'name' || verb === 'rename') {
    entry.name = nameOf(show, entry.kind, args, entry.id);
    return { title, detail: 'Rename to ' + entry.name, ...audition(show, uses[0]) };
  }
  if (verb === 'remove' && !args) {
    for (const use of uses) unlinkLayer(use.layer, entry.kind);
    library.splice(number - 1, 1);
    return {
      title: 'Remove ' + title,
      detail: 'Keep values on ' + layerCount(uses.length),
      destructive: true,
      ...audition(show, uses[0]),
    };
  }
  if (verb === 'link' || verb === 'relink') {
    const targets = select(show, args, cue, layer);
    let replaced = 0;
    for (const target of targets) {
      const prior = target.layer.links?.[entry.kind];
      if (prior && prior !== entry.id) replaced++;
      applyPalette(target.cue, target.layer, entry);
    }
    return {
      title,
      detail:
        'Link ' +
        layerCount(targets.length) +
        (replaced ? ' · replace links on ' + layerCount(replaced) : ''),
      ...audition(show, targets[0]),
    };
  }
  if (verb === 'unlink') {
    const targets = args
      ? select(show, args, cue, layer).filter((t) => t.layer.links?.[entry.kind] === entry.id)
      : uses;
    if (!targets.length) throw Error('No matching layers are linked to this palette.');
    for (const use of targets) unlinkLayer(use.layer, entry.kind);
    return {
      title,
      detail: 'Unlink and keep values on ' + layerCount(targets.length),
      ...audition(show, targets[0]),
    };
  }
  if (verb === 'update' && /^from /i.test(args)) {
    const from = source(args.slice(5));
    entry.values = makeEntry(show, entry.kind, entry.name, from.layer).values;
  } else if (verb === entry.kind && args) {
    adjust(show, entry, args);
  } else throw Error('Use ' + entry.kind + ', update from, name, link, unlink, duplicate or remove.');
  syncLibrary(show);
  return {
    title,
    detail: 'Update ' + entry.kind + ' · ' + layerCount(uses.length) + ' linked',
    ...audition(show, uses[0]),
  };
}

/** Both input paths use one scoped attribute edit. Validate on a copy before
 * passing settings to the draft. No link, playback or routing changes here. */
export function paletteSuggestion(s: Show, e: LibraryEntry, text: string) {
  const i = s.library?.indexOf(e) ?? -1;
  if (i < 0) throw Error('Reopen this palette.');
  const clone = structuredClone(s);
  const command = 'palette ' + (i + 1) + ' ' + e.kind + ' ' + text.trim();
  if (!text.trim() || command.length > 240 || /[\r\n]/.test(text))
    throw Error('Enter one edit for this palette.');
  libraryCommand(clone, command, 0, 0);
  validateLibrary(clone);
  return clone.library![i].values;
}
