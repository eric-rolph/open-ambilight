import type { Cue, Layer, Show } from './model';
import { type Choreography, validateChoreography } from './choreography';
import { type Parameter, parameters } from './figures';
import { changeKey, scaleValue } from './motionEdit';
import { fieldKept } from './programFields';
import { layerPreserves } from './programming';
import { checkGeneratedPath, cueWindow, pathTargets, replacePath } from './pathEdit';
import { directPath } from './pathDirector';
import { arcOf } from './arcPlan';
import { type Inventory, inventory, layerLimits, layerUnits } from './equipment';

export function motionPolicy(cue: Cue, layer: Layer) {
  const keep = layerPreserves(layer);
  const locked = !!cue.arc?.locked || fieldKept(cue, 'layers');
  return { path: locked || keep.has('focusPath'), phrase: locked || keep.has('choreography') };
}

const scalar = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
function editPhrase(curve: Choreography, words: string) {
  let next = curve, beat = 0, lane = '';
  const length = /^over (\S+) beats?$/.exec(words);
  const key = /^key ([1-9]\d?) (\w+) (\S+)$/.exec(words);
  if (words === 'loop' || words === 'once') {
    next = { ...curve, loop: words === 'loop' };
    beat = curve.beats;
  } else if (length && scalar.test(length[1])) {
    const beats = Number(length[1]);
    next = { ...curve, beats, keys: curve.keys.map(k => ({ ...k, at: (k.at / curve.beats) * beats })) };
    beat = next.keys[1].at;
  } else if (key) {
    const i = Number(key[1]) - 1, token = key[3];
    lane = key[2];
    if (!curve.keys[i]) throw Error('Choose an existing motion key from 1 to ' + curve.keys.length + '.');
    if (lane === 'ease') {
      if (token !== 'smooth' && token !== 'linear' && token !== 'hold') throw Error('Use smooth, linear or hold.');
      if (i === curve.keys.length - 1) throw Error('Change the ease of a key with an outgoing segment.');
      next = changeKey(curve, i, { ease: token });
    } else if (lane === 'at' && scalar.test(token)) {
      if (!i || i === curve.keys.length - 1) throw Error('Keep both endpoints. Use phrase over N beats to resize.');
      const at = Number(token);
      if (at <= curve.keys[i-1].at || at >= curve.keys[i+1].at)
        throw Error('Place key ' + (i + 1) + ' between beats ' + curve.keys[i-1].at + ' and ' + curve.keys[i+1].at + '.');
      next = changeKey(curve, i, { at });
    } else {
      if (!Object.hasOwn(parameters, lane)) throw Error('Choose a motion lane, at or ease.');
      const percent = lane !== 'zoom' && lane !== 'hue';
      const value = percent ? token.replace(/%$/, '') : token;
      if (!scalar.test(value) || (percent && !token.endsWith('%')))
        throw Error(percent ? 'Include the % sign for this control.' : 'Use degrees without a suffix.');
      next = changeKey(curve, i, { [lane]: scaleValue(lane as Parameter, Number(value)) });
    }
    beat = next.keys[i].at;
    if (lane === 'ease') beat += (next.keys[i+1].at - beat) * .5;
  } else throw Error('Try phrase over 8 beats, phrase once or phrase key 2 level 75%.');
  validateChoreography(next);
  return { next, beat, lane };
}

// One shared edit path for typed steps, the visual controls and generated plans.
// Keep all edits on the draft until every selected layer has passed validation.
export function editMotionStep(show: Show, cue: number, layer: number, command: string, rig: Inventory) {
  const c = show.cues[cue], l = c.layers[layer];
  const duration = cueWindow(show, cue);
  const path = command.startsWith('path ');
  const policy = motionPolicy(c, l);
  if (path ? policy.path : policy.phrase)
    throw Error('Protected ' + (path ? 'focus path' : 'choreography') + ' on ' + l.name +
      '. Check Song arc and Cues → Sources before changing it.');
  if (!l.enabled || !l.level) throw Error('Choose an enabled layer above zero.');
  let next: Layer, seconds: number, note = '';
  if (path) {
    if (!l.focusPath?.active) throw Error('Select an active focus path. Create or enable it in Focus paths first.');
    const where = { cue, layer };
    checkGeneratedPath(show, where);
    const route = directPath(l.focusPath, command.slice(5), { venue: show.venue, duration, bpm: show.bpm });
    next = replacePath(show, where, route).cues[cue].layers[layer];
    const targets = pathTargets(show, where);
    note = targets.available.length + ' of ' + targets.heads.length + ' heads available';
    const mark = /^(?:path )?(?:key|mark) #?(\d+)\b/.exec(command);
    const point = mark && route.keys[Number(mark[1]) - 1];
    seconds = point ? point.time : route.keys.at(-1)!.time * .35;
  } else {
    if (!l.choreography) throw Error('Select an existing motion phrase. Create one in Motion first.');
    const { next: curve, beat, lane } = editPhrase(l.choreography, command.slice(7));
    next = { ...l, choreography: curve };
    const limit = layerLimits(rig, next).find(w => w.label.startsWith('No enabled') ||
      (['zoom','iris','frost'].includes(lane) && w.label.toLowerCase().includes(lane)));
    if (limit) throw Error(l.name + ' · ' + limit.label + '. Review Rig fit before editing.');
    // Dimmer, iris and frost stay on the beat when Song arc retimes the motion clock.
    const pace = ['level','iris','frost'].includes(lane) ? 1 : (c.arc?.motion ?? 100) / 100;
    if (!pace && beat > 0 && lane && !['at','ease'].includes(lane))
      throw Error('Song arc holds motion at zero. Increase Motion to play this key.');
    seconds = beat * 60 / show.bpm / (pace || 1);
    if (beat === curve.beats && curve.loop && lane) seconds -= .001;
  }
  if (seconds >= duration) note += (note ? ' · ' : '') + 'Beyond this cue. Preview stops at cue end.';
  return { layer: next, note, previewTime: c.time + Math.max(0, Math.min(seconds, duration - .001)) };
}

// Put the requested layer first so a dense rig cannot push its bounds out of
// the model's context. No media, fixture IDs or stage coordinates are sent.
export function motionContext(show: Show, pos: {cue:number;layer:number}, text: string) {
  const rows = new Map<string,string>();
  const rig = inventory(show.fixtures);
  function describe(i: number, j: number) {
    const cue = show.cues[i], l = cue?.layers[j];
    if (!l || (!l.focusPath && !l.choreography)) return;
    const keep = motionPolicy(cue, l);
    const protectedLane = keep.path ? (keep.phrase ? 'both' : 'path') : (keep.phrase ? 'phrase' : 'none');
    const path = l.focusPath?.active ? l.focusPath.keys.length : 0;
    const phrase = l.choreography;
    const levels = phrase ? ' levels ' + phrase.keys.map(k => Math.round((k.level ?? 1) * 100)).join(',') : '';
    const key = 'Motion cue ' + (i + 1) + ' layer ' + (j + 1);
    if (rows.has(key)) return;
    const arc = arcOf(cue);
    const units = layerUnits(rig, l);
    const support = (['pan','tilt','zoom','iris','frost'] as const)
      .map(k => k + ' ' + units.filter(u => u.controls[k]).length).join(', ');
    const timing = phrase ? ' Key beats ' + phrase.keys.map(k => +k.at.toFixed(4)).join(',') + '.' : '';
    const info = '\nArc ' + arc.palette + ' ' + arc.shape + ', level ' + arc.level + ', motion ' + arc.motion +
      ', width ' + arc.width + '. Cue length ' + +cueWindow(show, i).toFixed(4) + ' s.' + timing +
      ' Enabled targets ' + units.length + ' (' + support + ').';
    rows.set(key, key + ' path ' + path + ' phrase ' + (phrase?.keys.length ?? 0) +
      ' beats ' + (phrase?.beats ?? 0) + ' keep ' + protectedLane + levels + info);
  }
  for (const match of text.matchAll(/\bcue\s+(current|\d+)\s+layer\s+(current|\d+)\b/gi)) {
    describe(match[1].toLowerCase() === 'current' ? pos.cue : Number(match[1])-1,
      match[2].toLowerCase() === 'current' ? pos.layer : Number(match[2])-1);
  }
  describe(pos.cue, pos.layer);
  return rows.values();
}
