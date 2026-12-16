import type { ArcEvidence } from './arcMusic';
import { sectionOf } from './arcPlan';
import { catalogGobo, isPrism, wheelMotion, splitWheel, type GoboWheel } from './goboSlots';
import { cook } from './recipeDesk';
import type { Show } from './model';
import { instruction, preserveTrackingInterval, trackedSource, trackingIssue } from './tracking';
import type { WheelMenu } from './wheelEvidence';

export type WheelDirection = 'rest'|'index'|'forward'|'reverse'|'stepforward'|'stepreverse';
export type WheelChoice = { slot: string; direction: WheelDirection; amount: number };
export type Selection = { cue: number; fixture: number; last: number; scope: 'only'|'track' };
export type ChoiceMap = Partial<Record<GoboWheel,WheelChoice>>;
export const directions = { rest:'At rest', index:'Index', forward:'Forward', reverse:'Reverse',
  stepforward:'Stepped forward', stepreverse:'Stepped reverse' };

export function fromToken(token: string): WheelChoice {
  const motor = wheelMotion(token);
  return { slot: splitWheel(token).split(':')[1],
    direction: motor ? (motor.stepped ? 'step' + motor.kind : motor.kind) as WheelDirection : 'rest',
    amount: motor?.percent ?? 35 };
}

export function wheelValue(menu: WheelMenu, choice: WheelChoice) {
  const entry = menu.slots.find(s => s.slot === choice.slot);
  if (!entry || !Object.hasOwn(directions, choice.direction)) throw Error('Choose a listed position and motion.');
  const { direction, amount } = choice;
  if (direction === 'rest') return entry.value;
  if (!menu.drive || entry.macro || entry.slot === '0' || (direction.startsWith('step') && !menu.stepped))
    throw Error('This slot does not support that motion.');
  if (!Number.isInteger(amount) || amount > 100 || amount < (direction === 'index' ? 0 : 1))
    throw Error('Use a whole motor percentage within the marked range.');
  if (direction === 'index' && !amount && !menu.stepped) return entry.value;
  const value = entry.value + '@' + direction + amount;
  if (!catalogGobo(menu.key,value)) throw Error('No verified motion on this insert.');
  return value;
}

export function lastCue(show: Show, cue: number, id: string, key: GoboWheel, scope: Selection['scope']) {
  if (scope === 'only') return cue;
  for (let n = cue; n < show.cues.length; n++) if (instruction(show.cues[n],id,key)) return n;
  return show.cues.length;
}

// All indices at this boundary are one-based, as in the Assistant and MCP.
export function wheelSteps(show: Show, selection: Selection, menus: WheelMenu[], edits: ChoiceMap, automated = false) {
  const { cue, fixture, last, scope } = selection;
  if (![cue,fixture,last].every(Number.isInteger) || !show.cues[cue-1] || last < fixture || last-fixture >= 256 ||
      !show.fixtures[last-1] || fixture < 1 || !['only','track'].includes(scope))
    throw Error('Check the cue, first fixture, last fixture and tracking scope.');
  const f = show.fixtures[fixture-1];
  const lines: string[] = [];
  const expected: { id:string; key:GoboWheel; value:string; end:number }[] = [];
  // A recipe can take precedence even when the sampled frame is dark or
  // the operator is inspecting a different cue. Resolve membership once.
  const recipes = new Map<string, Set<number>>();
  if (automated && show.desk) {
    const patch = new Map(show.fixtures.map(x=>[x.id,x]));
    for (let i=cue-1;i<(scope==='only'?cue:show.cues.length);i++) {
      for (const line of show.cues[i].recipes ?? []) {
        const {p,members} = cook(show.desk,line,patch);
        if (!Object.hasOwn(edits,p.attr)) continue;
        for (const {id} of members) {
          const key = id+':'+p.attr;
          if (!recipes.has(key)) recipes.set(key,new Set());
          recipes.get(key)!.add(i);
        }
      }
    }
  }
  for (const menu of menus) {
    const choice = edits[menu.key];
    if (!choice) continue;
    const value = wheelValue(menu,choice);
    for (let n=fixture;n<=last;n++) {
      const target = show.fixtures[n-1];
      const issue = (target.personality?.catalog !== f.personality?.catalog ? 'Choose the same verified mode throughout the range.'
        : !target.enabled ? 'Fixture is disabled.' : trackingIssue(target,menu.key,value));
      if (issue) throw Error('Fixture ' + n + ' · ' + issue);
      const origin = trackedSource(show.cues,cue-1,target.id,menu.key);
      const end = lastCue(show,cue,target.id,menu.key,scope);
      if (preserveTrackingInterval(origin,automated))
        throw Error('Fixture '+n+' · '+menu.name+' is held by cue '+(origin!.index+1)+'. Review it in Cues → Tracking.');
      if (automated && (choice.slot.startsWith('macro') || show.cues.slice(cue-1,end).some(c=>c.arc?.locked)))
        throw Error('Automated optics cannot select macros or rewrite a locked cue.');
      const assigned = recipes.get(target.id+':'+menu.key);
      if (assigned && [...assigned].some(i=>i<end))
        throw Error('Fixture '+n+' · A recipe controls this wheel. Review its preset first.');
      expected.push({ id:target.id, key:menu.key, value, end });
    }
    const numbers = fixture===last ? String(fixture) : fixture+'-'+last;
    lines.push('cue '+cue+' fixture '+numbers+' '+menu.key.toLowerCase()+' '+value.split(':')[1]+' '+scope);
  }
  if (lines.length !== Object.keys(edits).length) throw Error('The selected fixture mode changed.');
  return { lines, expected };
}

export function verifyWheelSteps(show: Show, draft: Show, selection: Selection, batch: ReturnType<typeof wheelSteps>) {
  const index = selection.cue - 1;
  if (draft.cues.length !== show.cues.length || draft.fixtures.length !== show.fixtures.length ||
      draft.cues.some((c,i) => c.id !== show.cues[i].id || c.time !== show.cues[i].time) ||
      draft.fixtures.some((f,i)=>f.id!==show.fixtures[i].id || f.personality?.catalog!==show.fixtures[i].personality?.catalog))
    throw Error('Fixture identity or timeline changed. Reopen optics.');
  for (const { id,key,value,end } of batch.expected) {
    const move = instruction(draft.cues[index],id,key);
    if (move?.value !== value || move.owner !== 'assistant' || move.kind !== 'move')
      throw Error('The replayed position does not match this proposal.');
    for (let i=index+1;i<end;i++) if (instruction(draft.cues[i],id,key))
      throw Error('An intervening instruction interrupted the proposed tracking range.');
    // A cue-only move restores the incoming value, including an explicit
    // release. An existing following instruction must keep its own identity.
    if (end < draft.cues.length) {
      const before = trackedSource(show.cues,end,id,key), after = trackedSource(draft.cues,end,id,key);
      if ((before?.value ?? null) !== (after?.value ?? null) || after?.index !== end ||
          (before?.owner ?? 'assistant') !== after.owner || !!before?.protected !== !!after.protected ||
          after.kind !== (before?.index === end ? before.kind : 'restore'))
        throw Error('Review the following cue. Its previous wheel setting was not restored.');
    }
  }
}

const drivers = { bass:'Bass', attacks:'Attacks', tone:'Tone', energy:'Energy', rise:'Rise', air:'Highs' };
const intent = { reveal:'Reveal the motif', punctuate:'Mark the accent', suspend:'Suspend motion', widen:'Widen the image', echo:'Echo a phrase', clear:'Clear the beam' };
export function opticRequest(show: Show, s: Selection, m: ArcEvidence, menu: WheelMenu, brief: string) {
  const c = show.cues[s.cue-1];
  if (!brief.trim()) throw Error('Describe the look you want first.');
  // Only provide the chosen wheel. No alternative fixture, raw DMX or
  // undocumented macro can be requested through the response.
  const choices = menu.slots.filter(x=>!x.macro).map(({slot,label,mask}) => ({ slot,label,mask:mask??'' }));
  const origin = trackedSource(show.cues,s.cue-1,show.fixtures[s.fixture-1].id,menu.key);
  if (!choices.length) throw Error('Choose a mapped wheel.');
  const current = typeof origin?.value==='string' ? origin.value.split(':')[1] : 'patch';
  const music = { energy:m.energy,bass:m.bass,tone:m.tone,rise:m.rise,air:m.air,attacks:m.attacks };
  return { task:'wheel', brief:brief.trim(), section:sectionOf(c), bpm:show.bpm,
    duration:(show.cues[s.cue]?.time??show.duration)-c.time, music, current,
    wheel:menu.key, family:isPrism(menu.key)?'prism':'gobo', choices,
    drive:!!menu.drive, stepped:menu.stepped && !!menu.drive };
}

export function readOptic(input: unknown, menu: WheelMenu, music: ArcEvidence) {
  const x = input as Record<string,unknown>;
  if (!x || Object.keys(x).sort().join()!=='amount,direction,intent,signal,slot' ||
      typeof x.slot!=='string' || !menu.slots.some(s=>!s.macro && s.slot===x.slot) ||
      typeof x.direction!=='string' || !Object.hasOwn(directions,x.direction) ||
      !Number.isInteger(x.amount) || (x.direction==='rest' && x.amount!==0) ||
      typeof x.intent!=='string' || !Object.hasOwn(intent,x.intent) || (x.slot==='0')!==(x.intent==='clear') ||
      typeof x.signal!=='string' || !Object.hasOwn(drivers,x.signal))
    throw Error('The response exceeded the available wheel controls. Your edits are unchanged.');
  const choice = {slot:x.slot, direction:x.direction as WheelDirection,amount:x.amount as number};
  wheelValue(menu,choice);
  const key = x.signal as keyof typeof drivers;
  return { choice, note:intent[x.intent as keyof typeof intent]+' · '+drivers[key]+' '+music[key] };
}
