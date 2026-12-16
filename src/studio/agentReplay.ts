import { checkAnchor, type Rehearsal } from './assistantVersions';
import type { Show } from './model';
import type { SongMap } from './songScan';
import { buildPlan, needsConfirmation, type ShowPlan } from './showPlan';

export type AgentDraft = { draft: Rehearsal; plan: ShowPlan; confirmation: boolean };

export function checkSharedDraft(base: Show, draft: Rehearsal) {
  checkAnchor(base, draft.pos);
  // Replacing the base skips the existing show's protected fields. Leave
  // whole-project replacement and releasing a lock to the editor.
  if (draft.text.split('\n').some(l => /^start\s|\barc\s+unlock$/i.test(l)))
    throw Error('Create the project or release the lock in Studio, then open that source.');
}

export function replayEdit(base: Show, draft: Rehearsal, revision: string, map?: SongMap): AgentDraft {
  checkSharedDraft(base, draft);
  const plan = buildPlan(base, draft.pos, draft.text, map, revision);
  if (plan.replaces || draft.focus?.ids.some(i => !plan.show.cues[i]))
    throw Error('Use a saved edit with matching targets on this show.');
  return { draft, plan, confirmation: needsConfirmation(base, plan) };
}
