import { arcOf } from './arcPlan';
import { arcScope, directArc } from './arcWords';
import { arcPalettes } from './arcLook';
import { inventory } from './equipment';
import type { Show } from './model';
import { patterns } from './pixelLook';
import { opticalInventory } from './productionOptics';
import { compatibleArc, type Policies, type Proposal } from './productionScore';
import type { StoryBeat } from './productionStory';

// A small, explicit instruction grammar works offline and only changes the
// addressed fields. The caller can discard the entire transaction on error.
export function productionWords(
  s: Show,
  rows: Proposal[],
  story: StoryBeat[],
  ids: number[],
  text: string,
  policy: Policies,
) {
  const commands = text
    .toLowerCase()
    .trim()
    .split(/\n+|\.(?:\s+|$)/)
    .map((x) => x.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  if (!commands.length || commands.length > 32 || text.length > 1600)
    throw Error('Enter up to 32 short sentences.');
  const rig = inventory(s.fixtures),
    lenses = opticalInventory(s);
  const editable = ids.filter((i) => rows[i]?.use && !s.cues[i].arc?.locked);
  const next = rows.slice();
  const changed = new Set<number>();
  function update(i: number, edit: Partial<Proposal>) {
    next[i] = {
      ...next[i],
      ...edit,
      origin: 'Edited',
      reason: 'Directed from your brief · ' + story[i].role + '.',
    };
    changed.add(i);
  }
  for (const [n, command] of commands.entries()) {
    try {
      const role = /^(?:the )?(impacts?|pullbacks?|reprises?)\b\s*/.exec(command);
      const scope = role
        ? editable.filter(
            (i) =>
              story[i].role ===
              (role[1].startsWith('impact') ? 'impact' : role[1].startsWith('pull') ? 'withhold' : 'return'),
          )
        : editable;
      if (!scope.length) throw Error('No matching unlocked, unpinned cues in scope.');
      const line = command.slice(role?.[0].length ?? 0);
      if (/\b(?:current|selected|selection)\b/.test(line))
        throw Error('Choose This cue in the scope menu or use a cue number.');
      const part = /^(?:(.+?) )?(wall|pixels?|optics?|optical) (.+)$/.exec(line);
      if (part) {
        if (role && part[1]) throw Error('Choose one cue selector per sentence.');
        const picked = arcScope(s.cues, scope, part[1] ?? '');
        if (!picked.length) throw Error('No cues matched the request in this scope.');
        if (part[2].startsWith('optic')) {
          const optic = part[3];
          if (!policy.optics) throw Error('Enable tracked optics on a rig with verified wheels.');
          if (
            optic !== 'inherit' &&
            optic !== 'fan' &&
            optic !== 'halo' &&
            optic !== 'texture' &&
            optic !== 'clear'
          )
            throw Error('Choose fan, halo, texture, clear or inherit.');
          if (optic !== 'inherit' && !lenses[optic])
            throw Error('The enabled rig has no mapped ' + optic + ' insert.');
          for (const i of picked) update(i, { optic });
        } else {
          if (!policy.pixels) throw Error('Enable a pixel feed first.');
          const fields: Partial<Proposal> = {};
          for (const word of part[3].split(' ')) {
            if (Object.hasOwn(patterns, word) && !fields.pattern)
              fields.pattern = word as Proposal['pattern'];
            else if (
              (word === 'contrast' || word === 'follow' || Object.hasOwn(arcPalettes, word)) &&
              !fields.backing
            )
              fields.backing = word as Proposal['backing'];
            else if (/^\d{1,3}%$/.test(word) && parseInt(word) <= 100 && fields.pixelLevel === undefined)
              fields.pixelLevel = parseInt(word);
            else
              throw Error('Use one pattern, palette or level per screen edit. Try “wall orbit glacier 40%”.');
          }
          for (const i of picked) {
            if (!next[i].surface || !(fields.pattern ?? next[i].pattern))
              throw Error('Select a surface and a pixel pattern first.');
            update(i, fields);
          }
        }
        continue;
      }
      if (!policy.lighting) throw Error('Enable unlocked light arcs first.');
      const base = { ...s, cues: s.cues.map((c, i) => ({ ...c, arc: next[i].light })) };
      const directed = directArc(base, scope, line);
      for (const i of scope)
        if (directed.cues[i] !== base.cues[i]) {
          const light = arcOf(directed.cues[i]);
          const fit = compatibleArc(light, rig);
          if (fit.width !== light.width || fit.motion !== light.motion || fit.palette !== light.palette)
            throw Error('The patch cannot reproduce this light direction.');
          update(i, { light: fit });
        }
    } catch (e) {
      throw Error('Direction ' + (n + 1) + ' · ' + (e instanceof Error ? e.message : 'Check the edit.'));
    }
  }
  if (!changed.size) throw Error('Those choices are already in the draft.');
  return { rows: next, changed: changed.size, first: Math.min(...changed) };
}
