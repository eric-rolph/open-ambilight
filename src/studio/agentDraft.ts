import { agentLabel } from './agentInspect';
import { arcFallback } from './arcMusic';
import { composeArc, sectionOf } from './arcPlan';
import type { ArcStyle } from './arcDesign';
import { checkAnchor, rehearsal, type Rehearsal } from './assistantVersions';
import { lightSteps, readDirection, directLighting } from './lightDirection';
import type { Show } from './model';
import type { SongMap } from './songScan';
import { recordingHash, recordingLength, recordingMap } from './nightfallRecording';
import { buildPlan, needsConfirmation, type ShowPlan } from './showPlan';

// External clients only keep a list of replayable steps. Follow-ups compile
// against the previous look, then Studio replays the entire edit on the base.
type Request = {
  anchor?: { cue: number; layer?: number; fixture?: number };
  lines?: string[];
  direction?: string;
  style?: ArcStyle;
};
export type AgentDraft = { draft: Rehearsal; plan: ShowPlan; confirmation: boolean };

function evidence(show: Show, map?: SongMap) {
  const moments = map?.moments ?? (show.beatSha256 === recordingHash && show.duration === recordingLength
    ? recordingMap().moments : undefined);
  const starts = new Map(moments?.map(m => [m.time, m.scene]));
  const measured = map ? 'Studio analysis + estimates' : 'Nightfall analysis + estimates';
  return arcFallback(show, moments).map((row, i) => {
    const scene = starts.get(show.cues[i].time);
    return {
      ...row, evidenceSource: row.source ?? (scene ? measured : 'Cue estimate'),
      ...(map && scene && !row.source && { sceneAtStart: scene }),
    };
  });
}

export function musicRows(show: Show, map?: SongMap) {
  return evidence(show, map).map(({ reason, repeat, source, evidenceSource, ...row }, i) => ({
    cue: i + 1, start: show.cues[i].time, section: sectionOf(show.cues[i]), ...row, source: evidenceSource,
    repeatOf: repeat === undefined ? undefined : repeat + 1,
  }));
}

export function agentDraft(base: Show, edit: Request, revision: string, parent?: AgentDraft, map?: SongMap): AgentDraft {
  const { anchor, lines, direction, style } = edit;
  if ([lines, direction, style].filter(v => v !== undefined).length !== 1)
    throw Error('Choose exactly one of lines, direction or style.');
  if (parent && anchor) throw Error('A follow-up keeps the original selection. Use explicit step numbers.');
  const pos = parent?.draft.pos ?? {
    cue: (anchor?.cue ?? 1) - 1, layer: (anchor?.layer ?? 1) - 1, fixture: (anchor?.fixture ?? 0) - 1,
  };
  checkAnchor(base, pos);
  const prior = parent?.draft.text ?? '';
  const current = parent?.plan.show ?? base;
  let text: string, focus: Rehearsal['focus'];
  if (lines) {
    if (!lines.length || lines.some(line => !line.trim() || /[\r\n]/.test(line)))
      throw Error('Give one command per line.');
    text = [prior, ...lines].filter(Boolean).join('\n');
  } else {
    const index = parent?.draft.focus?.first ?? parent?.plan.position.cue ?? pos.cue;
    const scope = { label: 'Selection', ids: parent?.draft.focus?.ids ?? [index] };
    const change = style
      ? { scope: { label: 'Whole song', ids: current.cues.map((_, i) => i) }, words: '' }
      : readDirection(current, index, scope, direction!);
    const after = style ? composeArc(current, evidence(current, map), change.scope.ids, style)
      : directLighting(current, change);
    const result = lightSteps(current, after, change.scope, prior);
    text = result.text;
    focus = { first: result.first, ids: change.scope.ids };
  }
  return replayEdit(base, rehearsal(text, pos, focus), revision, map);
}

export function replayEdit(base: Show, draft: Rehearsal, revision: string, map?: SongMap): AgentDraft {
  const { pos } = draft;
  checkAnchor(base, pos);
  // Replacing the base skips the existing show's protected fields. Leave
  // whole-project replacement and releasing a lock to the editor.
  if (draft.text.split('\n').some(l => /^start\s|\barc\s+unlock$/i.test(l)))
    throw Error('Create the project or release the lock in Studio, then open that source.');
  const plan = buildPlan(base, pos, draft.text, map, revision);
  if (plan.replaces || draft.focus?.ids.some(i => !plan.show.cues[i]))
    throw Error('Use a saved edit with matching targets on this show.');
  return { draft, plan, confirmation: needsConfirmation(base, plan) };
}

export function draftSummary({ draft, plan, confirmation }: AgentDraft) {
  const severity = (level: string) => plan.checks.filter(x => x.severity === level).length;
  return {
    lines: draft.text.split('\n'), confirmation, focusCue: (draft.focus?.first ?? plan.position.cue) + 1,
    changes: plan.changes.length,
    fields: plan.changes.reduce((n, entry) => n + entry.fields.length, 0),
    checks: { error: severity('error'), review: severity('review'), info: severity('info') },
    universes: plan.universes, pixels: plan.pixels,
    steps: plan.steps.map(({ title, detail, previewTime }) => ({ title: agentLabel(title, 160), detail: agentLabel(detail, 420), previewTime })),
  };
}

// A single tracking change can affect hundreds of fixtures. Page by field,
// not just by cue, and keep operator-facing numbers one-based.
export function changePage(plan: ShowPlan, start: number, count: number) {
  const changes = [];
  let total = 0;
  for (const entry of plan.changes) {
    const offset = Math.max(0, start - 1 - total);
    total += entry.fields.length;
    if (offset >= entry.fields.length || changes.length >= count) continue;
    for (const row of entry.fields.slice(offset, offset + count - changes.length)) {
      const privateField = /\b(?:Notes|Circuit)$/.test(row.label);
      const display = (text: string) => privateField ? '[hidden]' : agentLabel(text, 600);
      changes.push({
        type: entry.type, name: agentLabel(entry.name, 160), previewTime: entry.previewTime,
        cue: entry.cue === undefined ? undefined : entry.cue + 1,
        fixture: entry.fixture === undefined ? undefined : entry.fixture + 1,
        label: row.label.split(' / ').map(part => agentLabel(part, 250)).join(' / '), before: display(row.before), after: display(row.after),
        truncated: !privateField && (row.before.length > 600 || row.after.length > 600),
      });
    }
  }
  if (start > total && start !== 1) throw Error('No change at that number.');
  return { start, total, nextStart: start + changes.length <= total ? start + changes.length : undefined, changes };
}
