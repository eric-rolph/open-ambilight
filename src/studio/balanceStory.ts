import { type ArcPalette, sceneOrder } from './balanceArc';
import { localRequest } from './director';
import { sceneNames } from './score';

export function readArc(value: string): ArcPalette {
  if (!/^arc(?: (?:0|[1-9]\d?|[12]\d\d|3[0-5]\d)){8}$/.test(value) || /[\r\n]/.test(value))
    throw Error('Use arc followed by eight hue angles from 0 to 359.');
  const list = value.split(' ').slice(1).map(Number);
  return Object.fromEntries(sceneOrder.map((scene, i) => [scene, list[i]])) as ArcPalette;
}
export const arcLine = (p: ArcPalette) => 'arc ' + sceneOrder.map((s) => p[s]).join(' ');
export async function requestStory(brief: string, context: string, signal: AbortSignal) {
  const request = brief.trim();
  if (!request || request.length > 1600)
    throw Error('Describe a color progression in up to 1,600 characters.');
  signal.throwIfAborted();
  const reply = await localRequest('direct', { task: 'plan', brief: request, context }, signal);
  signal.throwIfAborted();
  if (
    !reply ||
    Object.keys(reply).length !== 1 ||
    !Array.isArray(reply.commands) ||
    reply.commands.length !== 1 ||
    typeof reply.commands[0] !== 'string'
  )
    throw Error('Expected one color progression. Try another description.');
  return readArc(reply.commands[0]);
}

export const storyboard = () => `<div id="bm-chapters" hidden>
 <div class="bm-chapter-title">Chapter colors <span>Looks · Hue</span></div>
 ${sceneOrder
   .map(
     (scene) => `<div class="bm-chapter" data-chapter="${scene}">
   <label for="bm-tone-${scene}">${sceneNames[scene]}</label>
   <input id="bm-tone-${scene}" type="range" min="0" max="359" step="1">
   <span id="bm-hits-${scene}"></span>
   <label class="bm-number"><input type="number" min="0" max="359" aria-label="${sceneNames[scene]} hue" id="bm-angle-${scene}">°</label>
 </div>`,
   )
   .join('')}
 <div class="bm-hint">Set a hue for each chapter. The swatches below the stage estimate the result on this zone.</div>
 </div>`;
