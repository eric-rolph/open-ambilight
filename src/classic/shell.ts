import {
  createElement,
  LayoutGrid,
  ListMusic,
  Palette,
  AudioLines,
  Box,
  Brush,
  Layers,
  Monitor,
  Clock3,
  Activity,
  SlidersHorizontal,
  SkipBack,
  SkipForward,
  Shuffle,
  ArrowUpRight,
  Settings2,
  Plug,
  Search,
  Star,
  Check,
  MousePointer2,
  Orbit,
  PenLine,
  Undo2,
  Redo2,
  Trash2,
  Copy,
  Download,
  FolderOpen,
  Lock,
  LockOpen,
  Eye,
  EyeOff,
  Plus,
  Lightbulb,
  House,
  ZoomIn,
  Expand,
  Shrink,
  Music,
  Move3d,
} from 'lucide';
import { AnimationEngine } from '../engine/engine';
import type { SceneMeta } from '../types';
import '@fontsource-variable/inter';
import './shell.css';

const icons = {
  grid: LayoutGrid,
  list: ListMusic,
  palette: Palette,
  sound: AudioLines,
  box: Box,
  brush: Brush,
  layers: Layers,
  screen: Monitor,
  clock: Clock3,
  activity: Activity,
  sliders: SlidersHorizontal,
  back: SkipBack,
  next: SkipForward,
  shuffle: Shuffle,
  external: ArrowUpRight,
  settings: Settings2,
  plug: Plug,
  search: Search,
  star: Star,
  check: Check,
  select: MousePointer2,
  orbit: Orbit,
  draw: PenLine,
  undo: Undo2,
  redo: Redo2,
  remove: Trash2,
  copy: Copy,
  download: Download,
  open: FolderOpen,
  lock: Lock,
  unlock: LockOpen,
  visible: Eye,
  hidden: EyeOff,
  plus: Plus,
  light: Lightbulb,
  house: House,
  zoom: ZoomIn,
  expand: Expand,
  shrink: Shrink,
  music: Music,
  move: Move3d,
};
export function decorate(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('i[data-icon]').forEach((node) => {
    const icon = icons[node.dataset.icon as keyof typeof icons];
    if (icon)
      node.replaceWith(
        createElement(icon, { width: 16, height: 16, 'aria-hidden': 'true', 'stroke-width': 1.8 }),
      );
  });
}
export function setupShell() {
  decorate(document);
  document.querySelectorAll<HTMLElement>('[data-open]').forEach(
    (b) =>
      (b.onclick = () => {
        const d = document.getElementById(b.dataset.open!) as HTMLDialogElement;
        d.showModal();
        d.scrollTop = 0;
      }),
  );
  document.querySelectorAll('dialog').forEach((d) => {
    d.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => d.close();
    d.addEventListener('click', (e) => {
      const r = d.getBoundingClientRect();
      if (
        e.target === d &&
        (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      )
        d.close();
    });
  });
}
const previews = new Map<string, string>();
function preview(id: string) {
  if (previews.has(id)) return previews.get(id);
  const canvas = document.createElement('canvas');
  const width = (canvas.width = 448),
    height = (canvas.height = 124);
  const ctx = canvas.getContext('2d')!;
  const sim = new AnimationEngine(96);
  ctx.fillStyle = '#080c15';
  ctx.fillRect(0, 0, width, height);
  for (let row = 0; row < 70; row++) {
    const pixels = sim.renderScene(id, row / 18);
    if (row < 8) continue;
    for (let i = 0; i < pixels.length; i++) {
      const [r, g, b] = pixels[i].map((c) => Math.round(255 * Math.pow(c, 0.68)));
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect((i * width) / 96, (row - 8) * 2, 5, 2);
    }
  }
  ctx.globalCompositeOperation = 'screen';
  ctx.filter = 'blur(10px)';
  ctx.drawImage(canvas, 0, 0);
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-over';
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, '#0b101a11');
  shade.addColorStop(1, '#111721d9');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
  const image = canvas.toDataURL('image/webp', 0.86);
  previews.set(id, image);
  return image;
}
const categories: Record<string, string> = {
  'arcade-action': 'Action',
  'retro-game': 'Retro games',
  'cosmic-physics': 'Physics',
  'ambient-flow': 'Ambient flow',
  theatrical: 'Theatrical',
  soothing: 'Soothing',
};
export function sceneCards(host: HTMLElement, scenes: SceneMeta[], selected: string, favorites: Set<string>) {
  document.getElementById('sceneCount')!.textContent = String(scenes.length);
  document.querySelector<HTMLElement>('[data-cat="favorites"]')!.textContent =
    '★ Favorites' + (favorites.size ? '  ' + favorites.size : '');
  const observer = new IntersectionObserver(
    (items) => {
      for (const item of items)
        if (item.isIntersecting) {
          const el = item.target as HTMLElement;
          el.style.backgroundImage = 'url(' + preview(el.dataset.preview!) + ')';
          observer.unobserve(el);
        }
    },
    { rootMargin: '120px' },
  );
  host.innerHTML =
    scenes
      .map(
        (s) => `<article data-id="${s.id}" class="scene-card" data-active="${selected === s.id}">
    <button class="select-card" aria-pressed="${selected === s.id}" title="${s.description}">
      <span class="sweep" data-preview="${s.id}"></span>
      <strong>${s.name}</strong><small>${categories[s.category] ?? s.category}</small>
    </button>
    <button data-fav="${s.id}" class="fav-btn" aria-pressed="${favorites.has(s.id)}" title="Favorite ${s.name}"><i data-icon="star"></i></button>
    ${selected === s.id ? '<span class="selected-label"><i data-icon="check"></i>Selected</span>' : ''}
  </article>`,
      )
      .join('') || '<p class="empty">No matching scenes. Try another filter or search.</p>';
  decorate(host);
  host.querySelectorAll('[data-preview]').forEach((el) => observer.observe(el));
  return observer;
}
