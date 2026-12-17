import type { Show } from './model';
import { cameraAngles } from './gpu/camera';
import { pieceNames } from './scenic';
import { icon, esc, opts, type Icon } from './ui';
import { views } from './scenicPlot';
import { isLauncher } from './audio';
import { fixtureDxfPanel } from './dxfFixturePanel';
import { wallSurfacesMarkup } from './wallSurfacePanel';
export const tools = {
  box: 'Box',
  panel: 'RectangleHorizontal',
  house: 'House',
  truss: 'Grid3x3',
  arcTruss: 'ChartSpline',
  ringTruss: 'CircleDot',
  ladder: 'Rows3',
  polyFrame: 'Frame',
  cylinder: 'Circle',
  stairs: 'Layers',
} satisfies Record<string, Icon>;
export const fields = {
  x: 'X',
  y: 'Y',
  z: 'Z',
  width: 'Width',
  height: 'Height',
  depth: 'Depth',
  yaw: 'Yaw',
  pitch: 'Pitch',
  roll: 'Roll',
};
const button = (id: string, i: Icon | null, label: string, title = label) =>
  `<button type="button" data-sc="${id}" title="${esc(title)}" aria-label="${esc(title)}">${i ? icon(i, 15) : ''}${esc(label)}</button>`;

const b = button;
const num = (key: string, label: string, value: number) =>
  `<label>${label}<input data-sc="${key}" type="number" step="0.1" value="${value}"></label>`;

export function positionView(show: Show) {
  const camera = Object.fromEntries(cameraAngles.map((a, i) => [i, a.name]));
  return `<header><h2>${icon('PencilRuler', 18)} Set designer</h2>
     <div class="sc-tools">${(Object.keys(tools) as (keyof typeof tools)[]).map((t) => button('add-' + t, tools[t], pieceNames[t], 'Add ' + pieceNames[t].toLowerCase())).join('')}</div>
     <div class="sc-actions">${b('undo', 'Undo2', '', 'Undo edit') + b('redo', 'Redo2', '', 'Redo edit') + b('cancel', null, 'Cancel') + b('apply', 'Check', 'Apply set')}</div></header>
  <div class="sc-preview">
    <svg data-sc="stage" aria-label="3D drawing. Drag the wireframe center to move the piece. Shift-drag to change depth."></svg>
    <div class="sc-bar">${b('guides', 'Eye', '', 'Show or hide 3D guides')}<select data-sc="camera" aria-label="3D camera">${opts(camera, '3')}</select>
      <label class="sc-check"><input data-sc="scenic" type="checkbox" ${show.scenic ? 'checked' : ''}>Stock stage</label>
      ${b('test', 'Spotlight', 'Check focus', 'Preview the selected lights on a shared mark. Cues stay unchanged.')}<small data-sc="test-result" hidden></small>
    </div>
    <div class="sc-legend"><strong data-sc="title"></strong><span data-sc="xyz"></span></div>
  </div>
  <div class="sc-plot">
   <div class="sc-flex">${Object.entries(views)
     .map(([id, name]) => b('view-' + id, null, name))
     .join('')}
     ${b('detail', 'Scan', '', 'Fit selection')}
     <small data-sc="hint"></small>
     <select data-sc="snap" aria-label="Grid snap">${opts({ '0': 'Free', 0.01: '1 cm', 0.1: '10 cm', 0.5: '50 cm', 1: '1 m' }, 0.1)}</select></div>
   <div class="sc-cut"><canvas aria-label="Set drawing. Drag a piece or pull its square handles to resize."></canvas><svg data-sc="lights" aria-label="Drag a fixture along its position"></svg></div>
  </div>
  <section>
    <div class="sc-flex"><select class="sc-fill" data-sc="selection" aria-label="Selected piece"></select>
     ${b('copy', 'Copy', '', 'Duplicate piece without its fixtures') + b('remove', 'Trash2', '', 'Remove piece and leave fixtures in place')}</div>
    <div class="sc-tabs sc-flex">${b('object', 'Box', 'Object') + b('mount', 'LampCeiling', 'Fixtures')}</div>
    <div data-sc="piece">
      <div data-sc="inspector"></div>
      <div class="sc-flex">${b('fit', 'Maximize', 'Fit venue', 'Center on deck and shrink to fit venue') + b('deck', 'ArrowDown', 'Rest on deck')}</div>
    </div>
    <div data-sc="hang">
     <div class="sc-summary"><strong data-sc="count"></strong><span data-sc="load"></span></div>
     <div data-sc="inventory"></div>
     <div data-sc="adjust">
       <div class="sc-flex"><select class="sc-fill" data-sc="member" aria-label="Fixture on selected position"></select>${b('unlink', 'CircleOff', '', 'Detach this fixture')}</div>
       <div class="sc-values">${num('offset-0', 'Along · m', 0) + num('offset-1', 'Up · m', 0) + num('offset-2', 'Back · m', 0)}</div>
       <small data-sc="address"></small>
     </div>
     <div class="sc-assign">
       <div class="sc-flex"><h3>Assign fixtures</h3><div class="sc-flex">${b('pick', 'MousePointer2', 'Pick', 'Select individual fixtures in the drawing') + b('existing', null, 'Attached', 'Fill in all attached fixture numbers')}</div></div>
       <label>Fixture numbers<input data-sc="numbers" type="text" placeholder="1–8, 12, 16" maxlength="42000" autocomplete="off"></label>
       <div class="sc-values">${num('inset', 'End inset · m', 0.5) + num('drop', 'Drop · m', 0.5)}</div>
       <div class="sc-flex">${b('line', 'Rows3', 'Space evenly', 'Distribute in entered order along the piece') + b('link', null, 'Link in place') + b('detach', null, 'Detach')}</div>
       <small>Spacing replaces the selected fixtures’ positions. Linking keeps them where they are.</small>
     </div>
    </div>
    <div class="sc-flex sc-handoff">${b('report', 'Table2', 'Position sheet', 'Download all positions as CSV')}<small data-sc="totals"></small></div>
    <details data-sc="cad"><summary>${icon('FolderOpen', 16)} CAD import &amp; export <small>OBJ · DXF · GLB</small></summary>
      <label class="sc-flex sc-fill">Import as<select data-sc="mode"><option value="mesh">3D mesh</option><option value="ground">Ground plan · DXF</option></select></label>
      <p data-sc="mesh-help">Use OBJ faces, ASCII DXF 3DFACE, GLB or embedded glTF 2.0. Each file becomes one mesh. Up to 12 MiB and 24,000 triangles.</p>
      <div data-sc="ground" hidden>
        <p>Turn straight LINE and LWPOLYLINE segments into editable walls. Use a low height for floor guides. One piece per segment, up to 256 pieces in the set.</p>
        <div class="sc-ground-fields">
          <label>Height · m<input type="number" data-sc="height" value="2.4" min="0.001" max="1000" step="any"></label>
          <label>Thickness · m<input type="number" data-sc="thickness" value="0.12" min="0.001" max="1000" step="any"></label>
          <label>Layer name<input data-sc="layer" type="text" placeholder="All layers"></label>
        </div>
        <p>Set source units below. Leave Keep coordinates off to center the entire plan on the deck.</p>
      </div>
      <div class="sc-flex">
       <select data-sc="unit" aria-label="OBJ or DXF source units">${opts({ 1: 'Metres', 0.01: 'Centimetres', 0.001: 'Millimetres', 0.3048: 'Feet', 0.0254: 'Inches' }, 1)}</select>
       <label class="sc-check"><input data-sc="position" type="checkbox"> Keep coordinates</label>
      </div>
      <div class="sc-flex">${button('import', 'Upload', 'Import')}<input type="file" hidden accept=".obj,.dxf,.glb,.gltf" data-sc="file">
       <select aria-label="Export format" data-sc="format">${opts({ obj: 'OBJ', dxf: 'DXF', glb: 'GLB' }, 'obj')}</select>
       ${button('export', 'Download', 'Export set')}</div>
   </details>
   ${wallSurfacesMarkup(show)}
   ${fixtureDxfPanel()}
  </section>
  <form data-sc="direction" class="sc-flex">${icon('Sparkles', 18)}
    <input class="sc-fill" data-sc="brief" aria-label="Set direction" placeholder="Move it up 0.5 m" autocomplete="off" maxlength="480">
    <button type="submit" data-sc="direct">${isLauncher() ? 'Direct with AI' : 'Direct'}</button>
  </form>
  <footer><output role="status"></output><small>${show.venue.width} × ${show.venue.height} × ${show.venue.depth} m</small></footer>`;
}
