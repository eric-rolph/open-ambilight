import { byId, icon, toast } from './ui';
import {
  fitLayout,
  readWorkspace,
  resizePanel,
  type Edge,
  type Layout,
  type SavedLayout,
  type Workspace,
} from './workspaceLayout';
import { layoutEditor } from './workspaceEditor';
import './workspace.css';

const labels = {
  design: { left: 'Layers and rig', right: 'Inspector' },
  conduct: { left: 'Show story', right: 'Direction' },
};
const key = (mode: Workspace) => 'oa.studio.layout.v1.' + mode;
type Preferences = ReturnType<typeof readWorkspace>;
const edges = ['left', 'right', 'time'] as const;
const isDesk = (root: HTMLElement) =>
  root.matches('.expanded,.monitoring,.house-open,.running-stack,.running-set,.has-playbacks');

export class WorkspaceLayout {
  private mode?: Workspace;
  private settings = new Map<Workspace, Preferences>();
  private cancelDrag?: () => void;
  private sessionOnly = false;
  private main: HTMLElement;

  constructor(private root: HTMLElement) {
    this.main = root.querySelector('main')!;
    for (const edge of edges) {
      const grip = document.createElement('div');
      grip.className = 'ws-grip';
      grip.dataset.size = edge;
      grip.tabIndex = 0;
      grip.setAttribute('role', 'separator');
      grip.setAttribute('aria-controls', edge === 'time' ? 'timeline' : edge);
      grip.setAttribute('aria-orientation', edge === 'time' ? 'horizontal' : 'vertical');
      this.main.append(grip);
      this.bindGrip(grip, edge);
      if (edge !== 'time') {
        const restore = document.createElement('button');
        restore.className = 'ws-restore';
        restore.type = 'button';
        restore.dataset.panel = edge;
        restore.onclick = () => {
          this.reveal(edge);
          grip.focus({ preventScroll: true });
        };
        this.main.append(restore);
      }
    }
    window.addEventListener('resize', () => {
      this.cancelDrag?.();
      this.paint();
    });
    window.addEventListener('blur', () => this.cancelDrag?.());
    window.addEventListener('storage', (e) => {
      // Another console window may save a preset. Don't move this operator's panels.
      for (const [mode, prefs] of this.settings)
        if (e.key === key(mode) || !e.key) prefs.saved = readWorkspace(e.newValue).saved;
    });
  }

  private get prefs() {
    return this.settings.get(this.mode!)!;
  }
  private fit() {
    return fitLayout(this.prefs.current, this.mode!, innerWidth, innerHeight);
  }

  sync() {
    const mode = this.root.dataset.mode as Workspace | 'live';
    if (mode === this.mode) return;
    this.cancelDrag?.();
    this.mode = mode === 'live' ? undefined : mode;
    if (this.mode && !this.settings.has(this.mode)) {
      let raw = null;
      try {
        raw = localStorage.getItem(key(this.mode));
      } catch {
        this.sessionOnly = true;
      }
      this.settings.set(this.mode, readWorkspace(raw));
    }
    this.paint();
  }

  private save(current: Layout, saved: SavedLayout[] = this.prefs.saved) {
    if (!this.mode) return;
    this.settings.set(this.mode, { current, saved });
    this.paint();
    try {
      localStorage.setItem(key(this.mode), JSON.stringify(this.prefs));
    } catch {
      if (!this.sessionOnly) toast('Storage unavailable. This layout will last until you reload.');
      this.sessionOnly = true;
    }
  }

  reveal(panel: 'left' | 'right') {
    if (!this.mode || !this.fit().docks) return;
    const field = panel === 'left' ? 'hideLeft' : 'hideRight';
    if (this.prefs.current[field]) this.save({ ...this.prefs.current, [field]: false });
  }

  edit(openMonitor: () => void) {
    if (!this.mode || isDesk(this.root)) return toast('Return to the editing workspace to arrange panels.');
    if (!this.fit().desktop) return toast('Panel layouts are available in desktop view above 860 × 610.');
    const initial = this.prefs.saved;
    const mode = this.mode;
    layoutEditor(mode, this.prefs.current, initial, this.sessionOnly, openMonitor, (current, saved) => {
      if (this.mode !== mode || isDesk(this.root)) return toast('Reopen Layout in your editing workspace.');
      if (initial !== this.prefs.saved && JSON.stringify(initial) !== JSON.stringify(this.prefs.saved))
        return toast('Another window changed your layouts. Reopen Layout to review them.');
      this.save(current, saved);
    });
  }

  private paint() {
    const fit = this.mode && this.fit();
    const { style } = this.root;
    if (!fit?.desktop) {
      style.removeProperty('--workspace-time');
      delete this.root.dataset.docks;
      delete this.root.dataset.resizable;
      return;
    }
    this.root.dataset.resizable = 'true';
    if (this.prefs.current.time) style.setProperty('--workspace-time', fit.time + 'px');
    else style.removeProperty('--workspace-time');
    if (fit.docks) {
      this.root.dataset.docks = fit.swap ? 'swapped' : 'normal';
      style.setProperty('--dock-start', (fit.swap ? fit.right : fit.left) + 'px');
      style.setProperty('--dock-end', (fit.swap ? fit.left : fit.right) + 'px');
    } else delete this.root.dataset.docks;
    for (const edge of edges) {
      const grip = this.main.querySelector<HTMLElement>(`[data-size="${edge}"].ws-grip`)!;
      grip.hidden = !fit[edge] || fit.max[edge] <= fit.min[edge];
      const label = edge === 'time' ? 'Timeline' : labels[this.mode === 'conduct' ? 'conduct' : 'design'][edge];
      const start = (edge === 'left') !== fit.swap;
      if (edge !== 'time') {
        const button = this.main.querySelector<HTMLButtonElement>(`.ws-restore[data-panel="${edge}"]`)!;
        button.hidden = !fit.docks || !!fit[edge];
        if (!fit.docks) continue;
        byId(edge).classList.toggle('ws-hidden', !fit[edge]);
        button.dataset.side = grip.dataset.side = start ? 'start' : 'end';
        button.title = 'Show ' + label;
        button.setAttribute('aria-label', button.title);
        if (!button.hidden) button.innerHTML = icon(start ? 'PanelLeft' : 'PanelRight');
      }
      grip.title = label + ' · Drag or use arrow keys to resize · Double-click to reset';
      grip.setAttribute('aria-label', label);
      grip.setAttribute('aria-valuenow', String(fit[edge]));
      grip.setAttribute('aria-valuetext', fit[edge] + ' pixels');
      grip.setAttribute('aria-valuemin', String(fit.min[edge]));
      grip.setAttribute('aria-valuemax', String(fit.max[edge]));
    }
  }

  private bindGrip(grip: HTMLElement, edge: Edge) {
    const reset = () => this.save({ ...this.prefs.current, [edge]: undefined });
    const sign = () => (grip.dataset.side === 'start' ? 1 : -1);
    const vertical = edge === 'time';
    grip.ondblclick = reset;
    grip.onkeydown = (e) => {
      if (e.key === 'Escape' && this.cancelDrag) {
        e.stopPropagation();
        return this.cancelDrag();
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', ' '].includes(e.key))
        return;
      e.stopPropagation();
      e.preventDefault();
      if (!this.mode || this.cancelDrag) return;
      if (e.key === 'Enter') return reset();
      const fit = this.fit();
      const delta = (e.shiftKey ? 32 : 8) * sign();
      const next =
        e.key === 'Home'
          ? fit.min[edge]
          : e.key === 'End'
            ? fit.max[edge]
            : e.key === (vertical ? 'ArrowUp' : 'ArrowLeft')
              ? fit[edge] - delta
              : e.key === (vertical ? 'ArrowDown' : 'ArrowRight')
                ? fit[edge] + delta
                : null;
      if (next !== null) this.save(resizePanel(this.prefs.current, fit, edge, next));
    };
    grip.onpointerdown = (e) => {
      if (!this.mode || e.button || this.cancelDrag || isDesk(this.root)) return;
      e.preventDefault();
      const { pointerId } = e;
      const fit = this.fit();
      const before = this.prefs.current;
      const start = vertical ? e.clientY : e.clientX;
      grip.focus({ preventScroll: true });
      grip.setPointerCapture(pointerId);
      grip.classList.add('dragging');
      const finish = (keep: boolean) => {
        grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = grip.onpointercancel = null;
        this.cancelDrag = undefined;
        grip.classList.remove('dragging');
        if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId);
        if (keep && !isDesk(this.root)) this.save(this.prefs.current);
        else {
          this.prefs.current = before;
          this.paint();
        }
      };
      this.cancelDrag = () => finish(false);
      grip.onpointermove = (move) => {
        if (move.pointerId !== pointerId) return;
        const delta = (vertical ? move.clientY : move.clientX) - start;
        this.prefs.current = delta ? resizePanel(before, fit, edge, fit[edge] + delta * sign()) : before;
        this.paint();
      };
      grip.onpointerup = (up) => {
        if (up.pointerId === pointerId) finish(true);
      };
      grip.onlostpointercapture = grip.onpointercancel = () => finish(false);
    };
  }
}
