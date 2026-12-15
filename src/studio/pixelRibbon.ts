import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import type { Show } from './model';
import { pixelSurfaces } from './pixelCommands';
import { paintPixels, patterns, pixelBrush, pixelKind, pixelOn, pixelTargets, pixelTitle, type PixelTarget } from './pixelLook';
import { groups } from './stageGroups';

// Each lane uses one preview bitmap. Even at the cue limit this avoids a
// separate graphics context per cell, while keeping real, focusable buttons.
const w = 24, h = 18;
const sample = {
  xy: Float32Array.from({length:w*h*2}, (_,j) => j%2 ?
    Math.floor(j/(2*w))/(h-1)-.5 : 2*(Math.floor(j/2)%w)/(w-1)-1),
  footprint: .025,
};

export function pixelRibbon(ribbon: HTMLElement, choose: (cue: number, surface: PixelTarget, extend: boolean) => void) {
  let source: Show | undefined;
  let lanes: HTMLElement[] = [];
  let buttons: HTMLButtonElement[][] = [];
  let marked: HTMLButtonElement[] = [];
  let tab: HTMLButtonElement | undefined;
  const compact = matchMedia('(max-width: 760px), (max-height: 560px)');

  function clear() {
    for (const lane of lanes) lane.remove();
    lanes = [];
    buttons = [];
    marked = [];
    tab = source = undefined;
    delete ribbon.dataset.lanes;
    ribbon.style.removeProperty('grid-template-columns');
  }

  function laneLabel(name: string) {
    const label = document.createElement('strong');
    label.className = 'sa-track-label';
    label.textContent = name;
    lanes.push(label);
    return label;
  }

  function draw(show: Show, enabled: boolean) {
    if (!enabled || compact.matches) return clear();
    if (source === show && lanes[0]?.parentElement === ribbon) return;
    clear();
    const counts = pixelSurfaces(show);
    const tracks = pixelTargets.filter(k => counts[k] && (k === pixelKind(k)
      ? !pixelTargets.some(other => other !== k && pixelKind(other) === k && counts[other] && counts[other] < counts[k])
      : counts[k] < counts[pixelKind(k)] || show.cues.some(c => pixelOn(c,k))));
    // If a rig was downsized and a named override still exists, it occupies
    // the single remaining group. Avoid two rows for the same emitters.
    const rows = tracks.filter(k => !tracks.some(other => other !== k && pixelKind(other) === k));
    if (!rows.length) return;
    source = show;
    ribbon.dataset.lanes = String(Math.min(4,rows.length));
    ribbon.style.gridTemplateColumns = `84px repeat(${show.cues.length}, minmax(${show.cues.length >= 100 ? 32 : 24}px,1fr))`;
    ribbon.prepend(laneLabel('Cue'));
    const pixels = new Uint8Array(w*h*3);
    for (const [row,k] of rows.entries()) {
      const role = k.split('-')[1] as keyof typeof groups | undefined;
      const name = role ? groups[role] : k === 'strip' ? 'Strips' : 'Wall';
      const label = laneLabel(name);
      label.title = pixelTitle(k) + ' · ' + counts[k].toLocaleString() + ' LEDs';
      label.dataset.row = k;
      ribbon.appendChild(label);
      const lane = document.createElement('div');
      lane.className = 'sa-pixel-lane';
      lane.setAttribute('aria-label',pixelTitle(k));
      lane.setAttribute('role','group');
      const bitmap = document.createElement('canvas');
      bitmap.width = w * show.cues.length;
      bitmap.height = h;
      bitmap.setAttribute('aria-hidden','true');
      const ctx = bitmap.getContext('2d');
      const img = ctx?.createImageData(w,h);
      lane.appendChild(bitmap);
      buttons.push(show.cues.map((cue,i) => {
        const own = pixelOn(cue,k), p = own ?? pixelOn(cue,pixelKind(k));
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.track = k;
        button.dataset.column = String(i);
        button.tabIndex = -1;
        const description = pixelTitle(k) + ' · ' + (i+1) + ' ' + cue.name + ' · ' +
          (p ? patterns[p.pattern] + ' ' + p.level + '%' + (own ? '' : ' from base') : 'Layers') +
          (cue.arc?.locked ? ' · Locked' : '');
        button.title = description;
        button.setAttribute('aria-label',description);
        if (p && ctx && img) {
          paintPixels(pixels,sample,pixelBrush(cue,{...p,level:100},1.5,EMPTY_AUDIO_ANALYSIS));
          for (let j=0,n=0; j<pixels.length; j+=3,n+=4) {
            img.data[n]=pixels[j];
            img.data[n+1]=pixels[j+1];
            img.data[n+2]=pixels[j+2];
            img.data[n+3]=Math.round(255*(.12+.88*p.level/100));
          }
          ctx.putImageData(img,w*i,0);
          button.style.setProperty('--level',p.level+'%');
        } else button.className = 'sa-track-empty';
        button.onclick = e => choose(i,k,e.shiftKey);
        button.onkeydown = e => {
          const dir = {ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowDown:[1,0],ArrowUp:[-1,0]}[e.key];
          if (!dir) return;
          e.preventDefault();
          e.stopPropagation();
          const next = buttons[row+dir[0]]?.[i+dir[1]];
          if (next) {
            choose(i+dir[1],next.dataset.track as PixelTarget,e.shiftKey);
            next.focus({preventScroll:true});
          }
        };
        lane.appendChild(button);
        return button;
      }));
      lanes.push(lane);
      ribbon.appendChild(lane);
    }
  }

  function select(target: PixelTarget, indices: number[]) {
    if (!source) return;
    for (const button of marked) button.removeAttribute('aria-pressed');
    if (tab) tab.tabIndex = -1;
    marked = [];
    let first: HTMLButtonElement | undefined;
    for (const row of buttons) {
      const k = row[0].dataset.track as PixelTarget;
      const exact = k === target;
      for (const i of indices) {
        if (!row[i]) continue;
        if (exact || (pixelKind(k) === target && !pixelOn(source.cues[i],k))) {
          row[i].setAttribute('aria-pressed','true');
          marked.push(row[i]);
          first ??= row[i];
        }
      }
    }
    tab = first ?? buttons[0]?.[indices[0] ?? 0];
    if (tab) tab.tabIndex = 0;
  }
  return { draw, select, compact, gutter: () => source ? 84 : 0 };
}
