import { esc } from './escapeHtml';
import { visibleColors } from './arcColor';
import {
  createElement,
  Activity,
  Aperture,
  ArrowDown,
  ArrowUp,
  AudioLines,
  AudioWaveform,
  Bolt,
  Box,
  Cable,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Circle,
  CircleDashed,
  CircleDot,
  CircleHelp,
  CircleOff,
  Clapperboard,
  Copy,
  Cpu,
  Disc3,
  Download,
  Drum,
  Ellipsis,
  Expand,
  Eye,
  EyeOff,
  FileMusic,
  FolderOpen,
  Frame,
  Gauge,
  Grid2x2,
  GripVertical,
  Headphones,
  House,
  LampCeiling,
  Layers,
  LayoutGrid,
  Lightbulb,
  ListMusic,
  LockKeyhole,
  LockKeyholeOpen,
  ChartSpline,
  Paintbrush,
  ListVideo,
  Maximize,
  Mic,
  Monitor,
  Music2,
  Orbit,
  PanelLeft,
  PanelRight,
  Pin,
  Pause,
  PencilRuler,
  Play,
  Plus,
  Power,
  Printer,
  Radio,
  Redo2,
  Repeat2,
  RotateCcw,
  Rows3,
  Save,
  Scan,
  Settings2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Spotlight,
  Sun,
  Table2,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Waves,
  Wind,
  X,
  Zap,
  Move,
  Guitar,
  FileText,
  Triangle,
  MousePointer2,
  RectangleHorizontal,
  Grid3x3,
  TreePine,
  ArrowLeft,
  ArrowRight,
  Keyboard,
  CircleStop,
  History,
  SquarePen,
  Search,
} from 'lucide';
import type { StageFixtureKind, StageGroupRole } from '../types';
import type { Cue } from './model';

const icons = {
  Activity,
  Aperture,
  ArrowDown,
  ArrowUp,
  AudioLines,
  AudioWaveform,
  Bolt,
  Box,
  Cable,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Circle,
  CircleDashed,
  CircleDot,
  CircleHelp,
  CircleOff,
  Clapperboard,
  Copy,
  Cpu,
  Disc3,
  Download,
  Drum,
  Ellipsis,
  Expand,
  Eye,
  EyeOff,
  FileMusic,
  FolderOpen,
  Frame,
  Gauge,
  Grid2x2,
  GripVertical,
  Headphones,
  House,
  LampCeiling,
  Layers,
  LayoutGrid,
  Lightbulb,
  ListMusic,
  LockKeyhole,
  LockKeyholeOpen,
  ChartSpline,
  Paintbrush,
  ListVideo,
  Maximize,
  Mic,
  Monitor,
  Music2,
  Orbit,
  PanelLeft,
  PanelRight,
  Pin,
  Pause,
  PencilRuler,
  Play,
  Plus,
  Power,
  Printer,
  Radio,
  Redo2,
  Repeat2,
  RotateCcw,
  Rows3,
  Save,
  Scan,
  Settings2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Spotlight,
  Sun,
  Table2,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Waves,
  Wind,
  X,
  Zap,
  Move,
  Guitar,
  FileText,
  Triangle,
  MousePointer2,
  RectangleHorizontal,
  Grid3x3,
  TreePine,
  ArrowLeft,
  ArrowRight,
  Keyboard,
  CircleStop,
  History,
  SquarePen,
  Search,
};
export type Icon = keyof typeof icons;
export const groupIcons: Record<StageGroupRole, Icon> = {
  truss: 'LampCeiling',
  wings: 'Rows3',
  center: 'CircleDot',
  floor: 'Spotlight',
  rim: 'AudioLines',
  ambient: 'Sun',
};
export const kindIcons: Record<StageFixtureKind, Icon> = {
  strip: 'RectangleHorizontal',
  moving_head: 'Spotlight',
  spot: 'Lightbulb',
  ring: 'Circle',
  matrix: 'Grid3x3',
  arch: 'Orbit',
  gable: 'Triangle',
  pathway: 'Rows3',
  tree: 'TreePine',
  window: 'Frame',
};
const cache = new Map<string, string>();
export function icon(i: Icon, size = 16) {
  const key = i + size;
  if (!cache.has(key))
    cache.set(
      key,
      createElement(icons[i], { width: size, height: size, 'stroke-width': 1.75, 'aria-hidden': 'true' })
        .outerHTML,
    );
  return cache.get(key)!;
}
export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
// The local operator kit omits the film. Open a separate tab so the current show stays loaded.
export function showcaseLink(menu = false) {
  const site = location.protocol === 'file:' || location.origin === 'http://127.0.0.1:5191'
    ? 'https://eric-rolph.github.io/open-ambilight/' : './';
  return `<a href="${site}showcase.html" class="${menu ? 'sm-classic sm-film' : 'watch-film'}"
    target="_blank" rel="noopener noreferrer" aria-label="Watch the Nightfall film in a new tab"
    title="Nightfall · 3:03 · Contains flashing lights · Opens in a new tab">${icon('Clapperboard', 15)}${menu ? 'Watch Nightfall' : 'Watch film'}</a>`;
}
export { esc };
export const btn = (a: string, i: Icon | null, label = '', title = label, cls = '', extra = '') =>
  `<button type="button" data-act="${esc(a)}" class="${cls}" title="${esc(title)}" aria-label="${esc(title || label)}" ${extra}>${i ? icon(i) : ''}${esc(label)}</button>`;
export const opts = (map: Record<string, string>, v: string | number) =>
  Object.entries(map)
    .map(
      ([key, name]) =>
        `<option value="${esc(key)}" ${String(v) === key ? 'selected' : ''}>${esc(name)}</option>`,
    )
    .join('');
export const select = (
  key: string,
  map: Record<string, string>,
  v: string | number,
  title: string,
  cls = '',
) =>
  `<select class="${cls}" data-key="${key}" aria-label="${esc(title)}" title="${esc(title)}">${opts(map, v)}</select>`;
export const field = (label: string, control: string) =>
  `<label class="field"><span>${esc(label)}</span>${control}</label>`;
export const input = (key: string, v: number | string, label: string, min = 0, max = 100000, step = 0.01) =>
  `<input aria-label="${esc(label)}" data-key="${esc(key)}" value="${esc(v)}" ${typeof v === 'number' ? `type="number" min="${min}" max="${max}" step="${step}"` : 'type="text" maxlength="256"'}>`;
export const range = (
  key: string,
  value: number,
  label: string,
  max = 1,
  unit = '%',
  min = 0,
  step = 0.01,
) => {
  const text = unit === '%' ? Math.round(value * 100) : +value.toFixed(2);
  return `<label class="slider"><span>${label}</span><output>${text}${unit}</output><input aria-label="${esc(label)}" type="range" data-key="${key}" min="${min}" max="${max}" step="${step}" value="${value}" data-unit="${unit}" style="--pct:${((value - min) * 100) / (max - min)}%"></label>`;
};
export const pad = (n: number) => String(n).padStart(2, '0');
export function clock(t: number, decimal = false) {
  const x = Math.max(0, t);
  return (
    pad(Math.floor(x / 60)) +
    ':' +
    pad(Math.floor(x) % 60) +
    (decimal ? '.' + pad(Math.floor(x * 100) % 100) : '')
  );
}
export const cueColor = (cue: Cue) => visibleColors(cue, cue.layers.at(-1)!)[1];
export function download(name: string, content: BlobPart, mime = 'application/json') {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  link.download = name.replace(/[<>:"/\\|?*]/g, '-');
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
let timer = 0;
export function toast(message: unknown, ms = 3400) {
  const el = byId('toast');
  el.textContent = message instanceof Error ? message.message : String(message);
  el.hidden = false;
  clearTimeout(timer);
  timer = window.setTimeout(() => (el.hidden = true), ms);
}
export const dialog = byId<HTMLDialogElement>('dialog');
export function open(title: string, content: string, wide = false) {
  dialog.className = wide ? 'wide' : '';
  dialog.innerHTML = `<div class="bar"><h2>${esc(title)}</h2>${btn('close', 'X', '', 'Close')}</div><section>${content}</section>`;
  dialog.setAttribute('aria-label', title);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
