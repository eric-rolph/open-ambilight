import { esc, icon } from './ui';
import { handoffGuide, platforms, projectKindFor, type ProjectKind } from './nativeFormats';
import './exchangeFinder.css';

type Path = {
  title: string;
  via: string;
  open: string;
  save: string;
  tab: number;
  target: string;
  also?: string;
  source?: string;
};
const projectFormats = Object.keys(platforms).map(key => key.toUpperCase());
const paths: Path[] = [
  {
    title: 'Native projects',
    via: projectFormats.join(' · ') + ' · .native.zip',
    open: 'Choose the original project and its companion export together, or reopen a handoff ZIP.',
    save: 'Keep a revision with the original in a private ZIP. Compare the returned file after a reload.',
    tab: 0,
    target: 'native',
    also: 'round trip return comparison compare revision handoff backup hash grandMA3 Vectorworks Spotlight ETC Eos Augment3d TouchDesigner REAPER Resolume Arena Avenue Wire Max Ableton Live QLC+ xLights',
  },
  {
    title: 'Studio production',
    via: 'ZIP · JSON · OAP',
    open: 'Recover a show or individual modules.',
    save: 'Production ZIP with editable programming and exchange files. Keep media separately.',
    tab: 0,
    target: 'zip',
    also: 'open ambilight archive backup',
  },
  {
    title: 'Vectorworks Spotlight',
    via: 'MVR with GDTF',
    open: 'Export MVR with profiles from Spotlight. Compare the returned plot with your rig.',
    save: 'New MVR or an update to the original plot. Finish the VWX in Spotlight.',
    tab: 0,
    target: 'mvr',
    also: 'cad design suite vision vsn',
    source: 'vwx',
  },
  {
    title: 'Touring rig',
    via: 'MVR · GDTF',
    open: 'Read a compatible rig and embedded models. Verify modes and transforms.',
    save: 'New plot with planning profiles or a revision of the supplied MVR.',
    tab: 0,
    target: 'mvr',
    also: 'capture lighting plot rig touring patch grandMA3 ETC Eos',
  },
  {
    title: 'Fixture library',
    via: 'GDTF · OFL JSON · ZIP',
    open: 'Inspect compatible modes, channel maps and geometry.',
    save: 'Individual planning GDTFs and Studio profiles. Check reserved controls.',
    tab: 0,
    target: 'gdtf-view',
    also: 'open fixture library',
  },
  {
    title: 'Studio patch',
    via: 'CSV',
    open: 'Review a patch worksheet.',
    save: 'Fixture rows with address and channel details.',
    tab: 0,
    target: '[data-act=exportCsv]',
    also: 'spreadsheet',
  },
  {
    title: 'grandMA3',
    via: 'XML · MVR',
    open: 'Export sequence and timecode objects in grandMA3. Use MVR for the rig.',
    save: 'Selected labels and Goto times in object copies. Keep the native show backup in grandMA3.',
    tab: 1,
    target: 'ma3',
    source: 'show',
    also: 'ma3 grand ma 3 sequence goto timecode',
  },
  {
    title: 'grandMA2',
    via: 'Layer XML',
    open: 'Use a supported single-instance layer as a placement reference.',
    save: 'Selected XYZ edits in a matching XML copy.',
    tab: 1,
    target: 'ma2',
    also: 'ma2 grand ma 2',
    source: 'ma2',
  },
  {
    title: 'ETC Eos',
    via: 'CSV',
    open: 'Export patch, cues or supported intensity looks in Eos.',
    save: 'Selected addresses, cue fields or static levels in a CSV copy. Keep the desk master in Eos.',
    tab: 1,
    target: 'eos',
    source: 'esf',
    also: 'lighting dimmer levels theater theatre',
  },
  {
    title: 'ETC Augment3d',
    via: 'ESF3D · A3D',
    open: 'Read supported flat scenes as disabled reference mounts.',
    save: 'Experimental position changes in a matching archive. Verify in Eos.',
    tab: 1,
    target: 'aug',
    also: 'eos augment 3d',
  },
  {
    title: 'QLC+',
    via: 'QXW',
    open: 'Match a workspace by name and footprint.',
    save: 'Addresses in a copy. New workspaces require generic dimmers.',
    tab: 1,
    target: 'qlc',
    also: 'qlcplus',
  },
  {
    title: 'USITT ASCII',
    via: 'ASC',
    open: 'Rehearse a conventional dimmer patch and cues.',
    save: 'Compatible dimmer stack. Moving-light programming stays in the source project.',
    tab: 1,
    target: 'asc',
    also: 'theater theatre dimmers',
  },
  {
    title: 'Blender',
    via: 'GLB · Fixture plot',
    open: 'Return Studio mounts with Custom Properties enabled in Blender.',
    save: 'Individual fixture objects and a stage reference. Use Blender to save the BLEND project.',
    tab: 2,
    target: 'mounts',
    source: 'blend',
    also: '3d fixture plot mounts',
  },
  {
    title: 'CAD & scenery',
    via: 'GLB · glTF · OBJ · DXF',
    open: 'Convert DWG or FBX in the authoring app. Use a self-contained model or supported ASCII DXF.',
    save: 'Static geometry in metres as GLB, OBJ or DXF.',
    tab: 2,
    target: '[data-act=buildSet]',
    also: 'autocad blender modeling dwg fbx mesh set designer',
  },
  {
    title: 'Ground plan',
    via: 'SVG',
    open: 'Move groups on a Studio plan, preserving IDs and scale.',
    save: 'Layered 2D plan with fixture centers.',
    tab: 2,
    target: 'svg',
    also: 'inkscape vector illustrator',
  },
  {
    title: 'Resolume Arena & Avenue',
    via: 'AVC · CSV',
    open: 'Review supported decks and link columns to show cues.',
    save: 'Column names in an AVC copy and a call sheet. Relink clips in Resolume.',
    tab: 2,
    target: 'avc',
    also: 'vj video',
  },
  {
    title: 'Resolume Wire',
    via: 'WIRE',
    open: 'Inspect an uncompiled patch and compare a returned graph.',
    save: 'Move the layout or edit a disconnected numeric input in a copy.',
    tab: 2,
    target: 'wire',
    also: 'nodes graph vj video',
  },
  {
    title: 'Wall Studio',
    via: 'OTIO · CMX 3600 EDL',
    open: 'Open a single track of video cuts in Wall Studio.',
    save: 'Cut timeline or native wall score. Keep media separately.',
    tab: 2,
    target: 'a[href*="walls.html"]',
    also: 'edit decision list video timeline',
  },
  {
    title: 'Visual effects',
    via: 'OTIO',
    open: 'Read a Studio preview timeline with its metadata.',
    save: 'Simulated effects, markers and timing sheets.',
    tab: 2,
    target: 'otio',
    also: 'fx vtt webvtt',
  },
  {
    title: 'xLights & Falcon Player',
    via: 'FSEQ',
    open: 'Rehearse rendered channels and capture a frame into a cue.',
    save: 'Full lighting timeline or a frame range. Keep source layers in xLights.',
    tab: 3,
    target: 'frames',
    also: 'fpp xlights pixels strip christmas holiday sequence',
  },
  {
    title: 'xLights',
    via: 'XSQ',
    open: 'Read compatible timing tracks.',
    save: 'Append a new timing track in a sequence copy.',
    tab: 3,
    target: 'xsq',
    also: 'sequence christmas holiday timing',
  },
  {
    title: 'Ableton Live',
    via: 'ALS',
    open: 'Match arrangement locators in a constant-tempo set.',
    save: 'Update or add locators in a Live Set copy.',
    tab: 3,
    target: 'als',
    also: 'daw markers',
  },
  {
    title: 'REAPER',
    via: 'RPP',
    open: 'Read project markers.',
    save: 'Create a marker project or revise markers in a copy.',
    tab: 3,
    target: 'rpp',
    also: 'cockos daw markers',
  },
  {
    title: 'Standard MIDI',
    via: 'MID · MIDI',
    open: 'Read markers and cue points.',
    save: 'Marker file or track in a compatible MIDI copy.',
    tab: 3,
    target: 'midi',
    also: 'daw tempo markers',
  },
  {
    title: 'TouchDesigner',
    via: 'Table DAT · TSV · TABLE',
    open: 'Review a TSV or an expanded .table. Compare either with the returned cue table.',
    save: 'Keep custom columns. Use the local helper to add a disconnected cue table to a new TOE copy.',
    tab: 3,
    target: 'td',
    also: 'touch designer derivative video vj',
    source: 'toe',
  },
  {
    title: 'Max',
    via: 'MAXPAT',
    open: 'Inspect a patch or review supported signal mappings in bypass.',
    save: 'Edit patch layout and saved scalars, compare nested wiring or generate calibration patches in Signals.',
    tab: 3,
    target: 'maxpat',
    also: 'max msp cycling 74 jitter',
  },
];

const clean = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '');
export function isNativeProjectQuery(value: string) {
  const term = value.trim().toLowerCase();
  return /(?:^|\.)native\.zip$/.test(term) || !!projectKindFor(term);
}
export function findExchange(value: string) {
  const term = value.trim().toLowerCase();
  const q = clean(term);
  if (!q) return [];
  const ext = /\.([a-z0-9]+)$/i.exec(term)?.[1];
  const search = ext ?? q;
  const native = isNativeProjectQuery(term);
  const words = (ext ?? term).split(/\s+/).map(clean).filter(Boolean);
  return paths
    .map((item) => {
      const { title, via, also, source } = item;
      const tags = [clean(title), clean(via), clean(also ?? ''), source ?? ''];
      const formats = via.toLowerCase().split(/[^a-z0-9]+/);
      // A project file is different from the app's exchange format. Keep both paths visible.
      if (native && item.target === 'native') {
        const kind = projectKindFor(term);
        if (!kind) return { item, rank: 7 };
        const guide = handoffGuide(kind);
        return { item: { ...item, title: guide.title, via: guide.files, open: guide.scope, save: guide.how }, rank: 7 };
      }
      const rank =
        source === search || tags[0] === search
          ? 6
          : formats[0] === search ||
              title
                .toLowerCase()
                .split(/[^a-z0-9]+/)
                .includes(search)
            ? 5
            : formats.includes(search)
              ? 4
              : tags[0].startsWith(search)
                ? 3
                : tags.some((t) => t.includes(search))
                  ? 2
                  : words.every((word) => tags.some((t) => t.includes(word)))
                    ? 1
                    : 0;
      return { item, rank };
    })
    .filter((r) => r.rank)
    .sort((a, b) => b.rank - a.rank)
    .map((r) => r.item);
}
export const finderMarkup = `<div class="ef" id="fe-finder" hidden>
<label>${icon('Search', 15)}<input type="search" id="ef-query" placeholder="Find an app or format" aria-label="Find an app or format" maxlength="120" autocomplete="off" spellcheck="false"></label>
</div>`;
export function exchangeFinder(root: HTMLElement, render: (tab: number) => void, showNative: (kind: ProjectKind | null) => void) {
  const input = root.querySelector<HTMLInputElement>('#ef-query')!;
  const finder = root.querySelector<HTMLElement>('#fe-finder')!;
  const shelf = document.createElement('div');
  shelf.className = 'ef-list';
  shelf.hidden = true;
  root.querySelector('#fe-body')!.before(shelf);
  const body = root.querySelector<HTMLElement>('#fe-body')!;
  let selectedTab: HTMLElement | null = null;
  function clear() {
    selectedTab?.setAttribute('aria-pressed', 'true');
    selectedTab = null;
    input.value = '';
    body.hidden = false;
    shelf.hidden = true;
    shelf.replaceChildren();
    root.querySelector('.ef-match')?.classList.remove('ef-match');
  }
  function choose(path: Path) {
    const kind = projectKindFor(input.value);
    clear();
    if (path.target === 'native') showNative(kind ?? null);
    else render(path.tab);
    const el = path.target.includes('[')
      ? root.querySelector<HTMLElement>(path.target)
      : root.querySelector<HTMLElement>('#fe-' + path.target);
    if (!el) return;
    const group = el.closest('.fe-format,.fe-plot,.fe-foot') ?? el;
    group.classList.add('ef-match');
    el.focus({ preventScroll: true });
    group.scrollIntoView({ block: 'nearest' });
  }
  function search() {
    if (!input.value.trim()) {
      clear();
      return;
    }
    const items = findExchange(input.value);
    // Search spans the whole exchange library. Restore the tab when results close.
    if (shelf.hidden) {
      selectedTab = root.querySelector('.fe-tabs [aria-pressed="true"]');
      selectedTab?.setAttribute('aria-pressed', 'false');
    }
    shelf.hidden = false;
    body.hidden = true;
    shelf.innerHTML = `<div class="ef-heading"><span role="status">${items.length ? items.length + ' exchange ' + (items.length === 1 ? 'route' : 'routes') : 'No matching format'}</span><button type="button">Show all</button></div>`;
    shelf.querySelector('button')!.onclick = () => {
      clear();
      input.focus();
    };
    if (!items.length)
      shelf.insertAdjacentHTML(
        'beforeend',
        '<p>Try a file extension such as MVR, XML or CSV. For other projects, check Formats &amp; limits below.</p>',
      );
    for (const path of items) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ef-hit';
      row.innerHTML = `<span><strong>${esc(path.title)}</strong><small>${esc(path.via)}</small></span><span><span><b>Open</b> ${esc(path.open)}</span><span><b>Save</b> ${esc(path.save)}</span></span>${icon('ChevronRight', 15)}`;
      row.onclick = () => choose(path);
      shelf.append(row);
    }
  }
  input.oninput = search;
  input.onkeydown = (e) => {
    if (!input.value || e.isComposing) return;
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const first = shelf.querySelector<HTMLButtonElement>('.ef-hit');
      if (e.key === 'Escape') clear();
      else if (e.key === 'Enter') first?.click();
      else first?.focus();
    }
  };
  shelf.onkeydown = (event) => {
    if (event.isComposing) return;
    const row = event.target;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      clear();
      input.focus();
    } else if (row instanceof HTMLButtonElement && row.classList.contains('ef-hit') &&
        (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
      if (next instanceof HTMLButtonElement) next.focus();
      else if (event.key === 'ArrowUp') input.focus();
    }
  };
  return (show: boolean, term = '') => {
    clear();
    finder.hidden = !show;
    if (show && term) {
      input.value = term.slice(0, input.maxLength);
      search();
      input.focus();
    }
  };
}
