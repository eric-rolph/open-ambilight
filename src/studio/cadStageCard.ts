import { mountDescription, type MountChange } from './cadMountReview';
import type { Viewpoint } from './gpu/camera';
import type { Show } from './model';
import { houseLabel } from './redBowl';
import { locateMount } from './cadCamera';
import type { ChannelOwners } from './cadChannelPanel';

export interface StageCard {
  before: Show;
  after: Show;
  pose: Viewpoint;
  angle: string;
  haze: boolean;
  at: number;
  isolated: boolean;
  motorAim: boolean;
  cue: string;
  source: string;
  proposal: string;
  delta: string;
  owners?: ChannelOwners;
  mountSummary?: string;
  mount?: MountChange;
}

export function cameraDescription(pose: Viewpoint, angle: string) {
  const v = pose.house;
  return v ? [
    houseLabel(v),
    ...(v.view === 'bowl' ? [] : [v.standing ? 'Standing eye' : 'Seated eye', v.fit ? 'Stage framing' : 'Fixed lens']),
    'Crowd ' + (v.crowd ?? 'empty'),
  ].join(' · ') : angle;
}

// Read both canvases during the same task as the explicit repaint. Nothing
// reads pixels or allocates a capture surface during normal rehearsal.
export function stageCard(left: HTMLCanvasElement, right: HTMLCanvasElement, card: StageCard) {
  const sheet = document.createElement('canvas');
  sheet.width = 1360;
  sheet.height = 700;
  const ctx = sheet.getContext('2d');
  if (!ctx) throw Error('Unable to create the image.');
  const aqua = '#77f2df', white = '#edf0fc', muted = '#b7b9cf', gold = '#ffdc70';
  function text(value: string, x: number, y: number, width: number, color = white, size = 16, bold = false) {
    ctx!.fillStyle = color;
    ctx!.font = (bold ? '600 ' : '') + size + 'px system-ui, sans-serif';
    const clean = value.replace(/\s+/g, ' ').trim();
    if (ctx!.measureText(clean).width <= width) return ctx!.fillText(clean, x, y);
    let lo = 0, hi = clean.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ctx!.measureText(clean.slice(0, mid) + '…').width <= width) lo = mid;
      else hi = mid - 1;
    }
    ctx!.fillText(clean.slice(0, lo) + '…', x, y);
  }
  ctx.fillStyle = '#13141e';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  text('OPEN AMBILIGHT     /     CAD REVIEW', 32, 35, 540, '#c5b1ff', 14, true);
  text(card.before.name + '   /   ' + card.cue, 32, 73, 960, white, 26, true);
  const time = Math.round(card.at * 1000);
  const stamp = [Math.floor(time / 60000), Math.floor(time / 1000) % 60]
    .map(n => String(n).padStart(2, '0')).join(':') + '.' + String(time % 1000).padStart(3, '0');
  ctx.textAlign = 'right';
  text(card.mountSummary ?? '', 1328, 35, 740, gold, 15, true);
  text((card.isolated ? 'Isolated step   +' : 'Show time   ') + stamp, 1328, 73, 320, aqua, 21, true);
  ctx.textAlign = 'left';
  const camera = cameraDescription(card.pose, card.angle);
  const aim = card.motorAim ? 'DMX aim · simulated motor targets' : 'Design aim · audience sweeps simulated';
  text([aim, camera, card.haze ? 'Haze on' : 'Haze off', card.source].join('   /   '), 32, 104, 1296, muted);
  const channel = card.owners?.channel;
  const side = (show: Show, x: number, image: HTMLCanvasElement, title: string, color: string,
    id?: string, byte?: number) => {
    const f = id ? show.fixtures.find(lamp => lamp.id === id) : undefined;
    const point = f && locateMount(show.venue, card.pose, f);
    text(title, x, 145, 470, color, 18, true);
    ctx.textAlign = 'right';
    text(show.fixtures.length + ' fixtures', x + 640, 145, 150, muted);
    ctx.textAlign = 'left';
    ctx.drawImage(image, x, 158, 640, 400);
    if (point) {
      ctx.beginPath();
      ctx.arc(x + point.x * 640, 158 + point.y * 400, 9, 0, 2 * Math.PI);
      ctx.strokeStyle = '#0a0b14';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    if (card.owners) {
      const owner = f ? f.name + (f.enabled ? '' : ' · muted') + (point ? '' : ' · outside view') : 'Unassigned';
      const value = channel ? channel.address + (byte === undefined ? '' : ' = ' + byte) : 'Mount';
      text(value + '   /   ' + owner, x, 592, 640, color, 16, true);
    }
  };
  side(card.before, 32, left, 'Studio', gold, card.owners?.before, channel?.before);
  side(card.after, 688, right, card.proposal, aqua, card.owners?.after, channel?.after);
  if (card.mount) {
    text(mountDescription(card.mount.before), 32, 616, 640, muted);
    text(mountDescription(card.mount.after), 688, 616, 640, muted);
  }
  text(card.delta || 'Isolated playback step · direct recall without song effects', 32, card.mount ? 645 : card.owners ? 624 : 603, 1296);
  ctx.fillStyle = '#35394a';
  ctx.fillRect(32, 657, 1296, 1);
  text('Simulated lighting   /   Approximate sightlines and shadows   /   External video and live inputs excluded',
    32, 684, 1296, muted, 15);
  return sheet;
}
