import { SYNTH_STUDY } from './nightfall';
import { groups, type Fixture, type Show } from './model';
import { feedName, pixelInput, pixelKind, pixelOn } from './pixelLook';
import type { TraceReport, TraceRow, TraceSource } from './outputTrace';
import type { Step } from './showPlan';
import { csv } from './tourData';

export const attributeLabels = {
  shutter:'Shutter', control:'Fixed / off', position:'Position', intensity:'Dimmer', color:'Color', beam:'Beam',
};
export type Attribute = keyof typeof attributeLabels;

export const signalLabels: Record<TraceSource,string> = {
  measured:'Nightfall analysis', recording:'Recorded spectrum', nightfall:SYNTH_STUDY, clock:'Beat clock only',
};

export function channelName(f: Fixture, offset: number): string {
  if (f.personality) return f.personality.channels[offset].name;
  if (f.profile === 'head')
    return ['Pan','Pan fine','Tilt','Tilt fine','Dimmer','Red','Green','Blue'][offset];
  if (f.profile === 'dimmer') return 'Dimmer';
  const width = f.profile === 'rgbw' ? 4 : 3;
  const color = ['Red','Green','Blue','White'][offset%width];
  return f.ledCount === 1 ? color : 'LED ' + (1+Math.floor(offset/width)) + ' · ' + color;
}
export function slotLabel(before: Show, after: Show, r: TraceRow, p = r.peak) {
  if (!p) return '';
  const a = before.fixtures[p.beforeOwner], b = after.fixtures[p.afterOwner];
  const old = channelName(a,p.beforeSlot), next = channelName(b,p.afterSlot);
  if (a.id !== b.id) return a.name+' / '+old+' → '+b.name+' / '+next;
  return old === next ? old : old+' → '+next;
}
export const addressOf = (f?: Fixture) => f ? slotAddress(f.dmxUniverse,f.dmxChannel) : '—';
export const slotAddress = (universe: number, channel: number) => universe+'.'+String(channel).padStart(3,'0');
export function outside(r: TraceRow, a: Show, b: Show, group: string) {
  return !!group && ((r.before >= 0 && a.fixtures[r.before].group !== group)
    || (r.after >= 0 && b.fixtures[r.after].group !== group));
}

// Explain coverage on a selected layer without assigning the cause of a
// whole-show result to it. Pixel palettes can still sample a layer's colors.
export function layerCoverage(show: Show, steps: Step[], cueIndex: number) {
  const cue = show.cues[cueIndex];
  const info = steps.findLast(e => e.cueIndex === cueIndex && e.layerIndex !== undefined);
  if (!cue || info?.layerIndex === undefined) return '';
  const layer = cue.layers[info.layerIndex];
  if (!layer || layer.liveOverlay) return '';
  const ids = layer.mask && new Set(layer.mask);
  const targets = show.fixtures.filter(f => ids ? ids.has(f.id) : layer.target === 'all' || f.group === layer.target);
  if (!targets.length) return layer.name + ' has no assigned fixtures in this rig.';
  const feeds = new Set<string>();
  let covered = 0, muted = 0;
  for (const f of targets) {
    if (!f.enabled || !show.master || !show.levels[f.group]) { muted++; continue; }
    const k = pixelInput(f);
    if (k && (pixelOn(cue,k) || pixelOn(cue,pixelKind(k)))) {
      feeds.add(feedName(k));
      covered++;
    }
  }
  const notes = [];
  if (covered) notes.push(covered + ' of ' + targets.length + ' receive pixel patterns over the layer. Check ' +
    [...feeds].join(', ') + ' in Pixel design.');
  if (muted) notes.push(muted + ' have a closed fader or are disabled.');
  return notes.length ? layer.name + ' · ' + notes.join(' ') : '';
}

export function traceCsv(before: Show, after: Show, r: TraceReport, group = '') {
  const metadata = [before.name,after.name,r.scope,signalLabels[r.audio],r.start,r.end,
    r.rate,r.frames,r.compared,r.slots,r.assigned,r.released,r.reassigned,
    groups[group as Fixture['group']] ?? 'Any group'];
  const rows: (string|number)[][] = [[
    'Original','Proposal','Scope','Signal','From seconds','To seconds','Hz','Samples','Shared addresses',
    'Changed addresses','New addresses','Released addresses','Reassigned addresses','Intended group',
    'Fixture ID','Original fixture','Proposed fixture','Group before','Group after','Outside group',
    'Start before','Start after','Patch change','Changed slots','Changed frames','First seconds','Last seconds',
    'Peak seconds','Universe','Channel','Attribute at peak','Byte before','Byte after','Changed controls',
  ]];
  for (const row of r.rows) {
    const a = before.fixtures[row.before], b = after.fixtures[row.after], p = row.peak;
    rows.push([...metadata,row.id,a?.name ?? '',b?.name ?? '',a ? groups[a.group] : '',b ? groups[b.group] : '',
      group ? outside(row,before,after,group) ? 'yes' : 'no' : '',addressOf(a),addressOf(b),row.patch,row.slots,row.frames,
      p ? row.first : '', p ? row.last : '',p?.at ?? '',p?.universe ?? '',p?.channel ?? '',slotLabel(before,after,row),
      p?.from ?? '',p?.to ?? '',Object.keys(row.attributes).map(k => attributeLabels[k as Attribute]).join(', ')]);
  }
  if (!r.rows.length) rows.push([...metadata,...Array(rows[0].length-metadata.length).fill('')]);
  return csv(rows);
}
