// Layouts belong to this operator's browser. Never include transport or production state.
export type Workspace = 'design' | 'conduct' | 'patch' | 'cues';
export type Edge = 'left' | 'right' | 'time';
export interface Layout {
  left?: number;
  right?: number;
  time?: number;
  hideLeft?: boolean;
  hideRight?: boolean;
  swap?: boolean;
}
export type SavedLayout = { name: string; layout: Layout };
export const maxLayouts = 12;
export const presets = {
  balanced: {},
  stage: { hideLeft: true, hideRight: true, time: 112 },
  detail: { left: 240, right: 386, time: 138 },
  timing: { left: 220, right: 280, time: 310 },
} satisfies Record<string, Layout>;

function cleanLayout(input: unknown): Layout {
  const saved: Layout = {};
  if (!input || typeof input !== 'object') return saved;
  const data = input as Record<string, unknown>;
  for (const key of ['left', 'right', 'time'] as const) {
    const v = data[key];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) saved[key] = Math.min(1024, Math.round(v));
  }
  for (const key of ['hideLeft', 'hideRight', 'swap'] as const) if (data[key] === true) saved[key] = true;
  return saved;
}

export function readWorkspace(raw: string | null): { current: Layout; saved: SavedLayout[] } {
  const saved: SavedLayout[] = [];
  try {
    const data = JSON.parse(raw || '{}');
    if (Array.isArray(data.saved)) {
      for (const row of data.saved) {
        if (typeof row?.name !== 'string' || !row.layout || typeof row.layout !== 'object') continue;
        const name = row.name.trim().slice(0, 40);
        if (!name || saved.some((s) => s.name.toLowerCase() === name.toLowerCase())) continue;
        saved.push({ name, layout: cleanLayout(row.layout) });
        if (saved.length === maxLayouts) break;
      }
    }
    return { current: cleanLayout(data.current), saved };
  } catch {
    return { current: {}, saved: [] };
  }
}

const limit = (n: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, n)));
export function fitLayout(layout: Layout, mode: Workspace, width: number, height: number) {
  const desktop = width > 860 && height > 610;
  const docks = desktop && (mode === 'design' || mode === 'conduct');
  // Keep the draft review and Keep cues controls reachable in Director.
  const leftVisible = docks && (mode === 'conduct' || !layout.hideLeft);
  const rightVisible = docks && !layout.hideRight;
  const small = width <= 1060;
  const compact = height <= 880;
  const min = { left: small ? 195 : 210, right: small ? 239 : 260, time: 108 };
  const leftAuto = small ? 195 : width <= 1250 ? 211 : limit(width * 0.176, 218, 295);
  const rightAuto = small ? 239 : width <= 1250 ? 260 : limit(width * 0.21, 270, 336);
  const timeAuto = compact ? limit(height * 0.17, 116, 148) : limit(height * 0.176, 136, 200);
  const reserved = Math.min(480, width - min.left - min.right);
  const available = width - reserved;
  // Fit the inspector first when recalling a wide desktop layout on a small laptop.
  // Never persist the fitted sizes over the original preferences.
  const right = rightVisible
    ? limit(layout.right ?? rightAuto, min.right, Math.min(510, available - (leftVisible ? min.left : 0)))
    : 0;
  const left = leftVisible ? limit(layout.left ?? leftAuto, min.left, Math.min(430, available - right)) : 0;
  const max = {
    left: Math.min(430, available - right),
    right: Math.min(510, available - left),
    time: Math.max(min.time, Math.min(560, Math.floor(height * 0.44), height - (compact ? 133 : 148) - 300)),
  };
  const time = limit(layout.time ?? timeAuto, min.time, max.time);
  return { desktop, docks, left, right, time, min, max, swap: docks && !!layout.swap };
}
export type Fitted = ReturnType<typeof fitLayout>;
export function resizePanel(layout: Layout, fit: Fitted, edge: Edge, value: number): Layout {
  return { ...layout, [edge]: limit(value, fit.min[edge], fit.max[edge]) };
}
