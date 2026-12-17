// Private local process. The host selects all paths at launch. No tool takes
// a path or can overwrite a show, send output or persist approval state.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, statSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url);
const studio = name => jiti('../../src/studio/' + name + '.ts');
const { agentLabel, agentOverview, agentCue, agentFixtures } = studio('agentInspect');
const { agentDraft, replayEdit, draftSummary, changePage, musicRows } = studio('agentDraft');
const { agentImpact } = studio('agentImpact');
const { explainOutput } = studio('explainOutput');
const { artistFormat, readArtist } = studio('artistBook');
const { captureDirection, personalizeDirection } = studio('artistAssistant');
const { artistOrderLabel, readArtistOrder, planArtistOrder } = studio('artistScope');
export const artistOrderGuide = 'Studio fixed the artist profile, cues, controls and parent for this revision. ' +
  'Call propose_artist with exactly revision, name and useShared=true. Omit all other arguments. ' +
  'Use a short name of 1 to 48 characters. If the brief conflicts with the selection, ask the operator to update it. ' +
  'Inspect or compare the result before delivery. To change scope, ask the operator to share again.';
const { readLinkMusic } = studio('linkMusic');
const { rehearsalSignal } = studio('replayMusic');
const { PLAYER_RATE } = studio('playerPackage');
const { readLinkAnalysis } = studio('linkAnalysis');
const { compareWheels, compareWheelRange, wheelMenu } = studio('wheelEvidence');
const { wheelSteps, verifyWheelSteps, directions, wheelValue } = studio('wheelDirection');
const { arcEnd } = studio('arcPlan');
const { cueDuration } = studio('transition');
const { inventory } = studio('equipment');
const { availableSurfaces } = studio('productionScore');
const { opticalInventory } = studio('productionOptics');
const { arcPalettes, neutralArc, artistReason } = studio('arcLook');
const { colorChoices, verifiedColorStep, confirmColor } = studio('colorProposal');
const { parseModeLine } = studio('modeLimits');
const { modeChoices, modeStep, verifyModeDraft } = studio('modeSelection');
const { confirmBalance } = studio('balanceTargets');
const { transferSource, exportVersions, importVersions, packetLimit, usesScore } = studio('assistantVersions');
const { serializeTourShow } = studio('tourShow');
const { validateShow } = studio('model');
const { preflight } = studio('preflight');
const { buildPatch } = studio('patch');
const { templateSources } = studio('programFields');
const { nightfallShowcase } = studio('nightfallShowcase');

const limit = 12;
const patternName = ({ label }) => label.replace(/^\d+\s*·\s*/, '').trim();
function resolveInsert(menus, { key, slot, pattern }) {
  if (slot === undefined && !pattern) throw Error('Choose a pattern or slot from inspect_optics.');
  const slots = menus.find(w => w.key === key)?.slots ?? [];
  const matching = slots.filter(s => !s.macro && (slot === undefined || s.slot === slot) &&
    (!pattern || [s.label, patternName(s)].some(label => label.toLowerCase() === pattern.toLowerCase())));
  if (matching.length !== 1)
    throw Error('Choose one matching position on ' + key + ' from inspect_optics. Check the pattern name and slot together.');
  const insert = matching[0];
  return { key, slot: insert.slot, pattern: patternName(insert) };
}
const digest = text => createHash('sha256').update(text).digest('hex');
function read(path, max) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > max) throw Error('Use a regular Studio file within the size limit.');
  const data = readFileSync(path);
  if (data.length > max) throw Error('Studio file size exceeded.');
  return data.toString('utf8').replace(/^\uFEFF/, '');
}

function page(list, start, count, describe) {
  if (start > list.length && start !== 1) throw Error('No item at that number.');
  const rows = list.slice(start - 1, start - 1 + count).map((row, i) => describe(row, start + i));
  return { start, total: list.length, nextStart: start + rows.length <= list.length ? start + rows.length : null, rows };
}
function catalog(show, plan, { section, start, count }, map) {
  const list = (rows, describe) => page(rows ?? [], start, count, describe);
  switch (section) {
    case 'music': return list(musicRows(show, map), row => row);
    case 'set': return list(show.set, (item, piece) => {
      const { name, kind, x, y, z, width, height, depth, yaw, pitch, roll, color, fixtureId, hung } = item;
      return { piece, name: agentLabel(name), kind, x, y, z, width, height, depth, yaw, pitch, roll, color,
        hung: hung?.length, anchorFixture: fixtureId && show.fixtures.findIndex(f => f.id === fixtureId) + 1 };
    });
    case 'effects': return list(show.effects, (item, clip) => {
      const { name, kind, start, duration, color, pattern, intensity, volume, enabled, count, phrasing } = item;
      return { clip, name: agentLabel(name), kind, start, duration, color, pattern, intensity, volume, enabled, count, phrasing, simulated: true };
    });
    case 'palettes': return list(show.library, ({ name, kind, values }, palette) =>
      ({ palette, name: agentLabel(name), kind, fields: Object.keys(values) }));
    case 'executors': return list(show.executors, item => {
      const { name, slot, mode, level, blend, motion, priorityClass, sequenceSource } = item;
      const linked = sequenceSource && show.executors.find(x => x.id === sequenceSource);
      return { name: agentLabel(name), slot, mode, level, blend, motion, priorityClass, sourceSlot: linked?.slot,
        steps: (linked || item).steps.length };
    });
    case 'checks': return list(plan?.checks ?? preflight(show, buildPatch(show.fixtures)), item => {
      const { title, severity, detail, cueIndex, fixtureIndex } = item;
      return { title: agentLabel(title, 180), severity, detail: agentLabel(detail, 600), cue: cueIndex == null ? undefined : cueIndex + 1,
        fixture: fixtureIndex == null ? undefined : fixtureIndex + 1 };
    });
    default: throw Error('Unknown production section.');
  }
}

export const diagnostic = message => agentLabel(message, 900);
export const { selectLook } = studio('compareLooks');
export const palettes = Object.keys(arcPalettes);
export const outputAttributes = studio('outputLanes').lanes;

// The same catalog ID can correspond to multiple revisions. Only share menus
// whose compiled mappings match. Re-match by raw ID before redacting labels.
function optics(before, after, fixture, fixtureSide, time) {
  const target = (fixtureSide === 'after' ? after : before).fixtures[fixture - 1];
  if (!Number.isInteger(fixture) || !target)
    throw Error('Choose a fixture on the ' + fixtureSide + ' side. Use fixtureSide after for new fixtures.');
  const pair = compareWheels(before, after, target.id, time);
  const menus = [];
  function snapshot(show, source) {
    if (!source) return null;
    const cue = show.cues[source.cue - 1];
    const result = {
      fixture: source.fixture, id: agentLabel(source.id, 128), name: agentLabel(source.name),
      catalog: source.catalog, enabled: source.enabled, lit: source.lit, cue: source.cue,
      start: cue.time, end: show.cues[source.cue]?.time ?? show.duration, transitionSeconds: cueDuration(cue),
      preview: source.preview, visibleMask: source.visibleMask, previewOrigin: source.previewOrigin,
      previewRecipe: source.previewRecipe, matchedPreview: source.matchedPreview, projectedMasks: source.projectedMasks,
    };
    if (!source.wheels.length) return { ...result, wheels: [], note: 'No verified wheel mapping in this fixture mode.' };
    // Give small clients a finite list of legal choices. Derive it from
    // the same slot validator used to compile the proposal. Holds and
    // dependencies still have to be checked across the entire cue range.
    const chart = source.wheels.map(w => {
      const { key, name, selector, role, drive, stepped } = w;
      const candidates = drive ? Object.keys(directions).filter(d => stepped || !d.startsWith('step')) : ['rest'];
      const slots = w.slots.map(slot => {
        const motions = slot.macro ? [] : slot.slot === '0' ? ['rest'] : candidates.filter(direction => {
          try { wheelValue(w, { slot: slot.slot, direction, amount: direction === 'rest' ? 0 : 50 }); return true; }
          catch { return false; }
        });
        return { ...slot, pattern: slot.macro ? undefined : patternName(slot), motions };
      });
      return { key, name, selector, role, drive, stepped, slots };
    });
    const existing = menus.find(m => m.catalog === source.catalog && isDeepStrictEqual(m.wheels, chart));
    const menu = existing?.number ?? menus.push({ number: menus.length + 1, catalog: source.catalog, wheels: chart });
    const wheels = source.wheels.map(w => {
      const { key, origin, recipe, patched, requested, resolved, readback, bytes, status, reason } = w;
      // Never place a name, raw selector byte or user-supplied ID in a command.
      const position = w.slots.find(s => !s.macro && s.slot !== '0' && s.value !== requested?.split('@')[0]);
      const example = source.enabled && position && !cue.arc?.locked && !recipe && !origin?.protectedOnRegeneration && status !== 'unknown'
        ? 'cue ' + source.cue + ' fixture ' + source.fixture + ' ' + key.toLowerCase() + ' ' +
          position.slot + (w.drive ? '@forward35' : '') + ' only' : undefined;
      return { key, origin, recipe, patched, requested, resolved, readback, bytes, status, reason, example };
    });
    return { ...result, menu, wheels };
  }
  return {
    scope: pair.scope, time: pair.time, audio: pair.audio,
    before: snapshot(before, pair.before), after: snapshot(after, pair.after), changes: pair.changes, menus,
    syntax: 'Join menu to menus.number and key to wheels.key. Use propose_edit with a listed slot. Slot 0 opens. ' +
      'Drive counts motion bytes. Only numbered nonzero slots with a drive accept @index0–100, @forward1–100 or @reverse1–100. ' +
      'Stepped drives also accept @stepforward1–100 or @stepreverse1–100. Use macros only on explicit request. ' +
      'Generic gobo patterns are preview only. Examples show syntax. Preserve protected moves and check subsequent cues.',
  };
}

export async function openSession({ show, out, versions, snapshot, assertLinked }) {
  if (snapshot && (show || out || versions || typeof assertLinked !== 'function'))
    throw Error('Use the paired tab as the only source.');

  const readShow = () => read(show, 16 * 1024 * 1024);
  const text = show ? readShow() : undefined;
  const original = text && digest(text);
  const base = snapshot ? validateShow(snapshot.show) : show ? validateShow(JSON.parse(text)) : nightfallShowcase();
  if (!show && !snapshot) templateSources(base);
  const sharedArtist = snapshot && Object.hasOwn(snapshot, 'artist') ? readArtist(snapshot.artist) : undefined;
  const sharedMusic = readLinkMusic(snapshot?.music, base);
  if (snapshot?.music) snapshot = { ...snapshot, music: undefined };
  const map = readLinkAnalysis(snapshot?.analysis, base);
  const source = await transferSource(base, map);
  // An older tab sends moments only. Do not infer that an absent hit list
  // means the tab had none, or return a different score under the same name.
  const scoring = !map || (snapshot.analysis.scoring !== 'private' && !!snapshot.analysis.score);
  if (snapshot?.analysis?.score && source.score !== snapshot.analysis.score)
    throw Error('Section scoring analysis mismatch. Share the current snapshot again.');
  if (snapshot && (!snapshot.portable ||
      (source.portable !== snapshot.portable && source.legacyPortable !== snapshot.portable)))
    throw Error('Studio source fingerprint mismatch.');
  // Session capabilities expire on every Share, even for an identical source.
  // Stable replay IDs still use the shared portable hash on both sides.
  const revision = snapshot ? randomBytes(32).toString('hex') : source.source;
  const seed = snapshot?.portable ?? revision;
  const folder = out && realpathSync(out);
  if (folder && !statSync(folder).isDirectory()) throw Error('--out must be an existing folder.');
  const items = new Map();

  function requireCurrent() {
    if (snapshot) return assertLinked();
    if (!show) return;
    try { if (digest(readShow()) === original) return; } catch { /* no path disclosure */ }
    throw Error('Source file changed or unavailable. Restart with the current show.');
  }
  function find(id) {
    if (!items.has(id)) throw Error('Unknown or discarded draft. Inspect the show to list available drafts.');
    return items.get(id);
  }
  const view = id => id ? find(id).plan.show : base;
  const signalFor = (left, right) => rehearsalSignal(base, left, right, sharedMusic);
  function pair({ id, against, playback, replayFrom }) {
    const left = view(against), right = view(id);
    if (playback === 'score' && replayFrom !== undefined)
      throw Error('A history start requires take playback.');
    const take = playback ? playback === 'take' :
      !!(left.take?.length || right.take?.length || sharedMusic || replayFrom !== undefined);
    const replay = take ? { start: replayFrom, music: signalFor(left, right) } : undefined;
    return { left, right, replay };
  }
  function available(name) {
    if (items.size >= limit) throw Error('Session full. Discard a draft first (12 maximum).');
    if ([...items.values()].some(d => d.name === name)) throw Error('Choose a different draft name.');
  }
  function remember(name, data, created = Date.now(), sharedSteps = 0) {
    available(name);
    const id = randomUUID();
    const summary = { id, name, ...draftSummary(data) };
    // A manually shared prefix can contain private notes or circuit labels.
    // Return its field changes via the existing redacted change reader. The
    // actual commands are needed only for replay and the tab's review packet.
    if (sharedSteps) {
      summary.sharedSteps = sharedSteps;
      summary.lines = summary.lines.slice(sharedSteps);
      summary.steps = summary.steps.slice(sharedSteps);
    }
    items.set(id, { ...data, name, created, sharedSteps, summary });
    return summary;
  }
  function checkRevision(expected) {
    if (expected !== revision) throw Error('Different show revision. Inspect the source again.');
    requireCurrent();
  }
  function checkOpenDraft(expected) {
    checkRevision(expected);
    if (artistOrder) throw Error(artistOrderGuide);
  }
  // The ordered path is private to proposeArtist. A generic command or
  // another tool cannot opt into it by supplying an argument over stdio.
  function propose({ revision: expected, name, parent, ...edit }, verify, reply, order) {
    checkRevision(expected);
    if (artistOrder && (order !== artistOrder || !verify || parent !== sharedDraft)) throw Error(artistOrderGuide);
    const prior = parent ? find(parent) : undefined;
    // A tab's selection may refer to objects introduced by its draft.
    // Only use it as an implicit source anchor when it came from the source.
    if (selection && !sharedDraft && !prior && !edit.anchor) {
      const { cue, layer, fixture } = selection;
      edit.anchor = { cue, layer, fixture: fixture ?? undefined };
    }
    const data = agentDraft(base, edit, seed, prior, map);
    if (!scoring && usesScore(data.draft)) throw Error('Share section scoring analysis in Studio first.');
    verify?.(data.plan.show);
    if (reply && Buffer.byteLength(JSON.stringify({ ...reply, proposal: draftSummary(data) })) > 127 * 1024)
      throw Error('Artist review too large. Select fewer cues or a shorter parent.');
    requireCurrent();
    return remember(name, data, Date.now(), prior?.sharedSteps);
  }
  let sharedDraft;
  if (snapshot?.versions !== undefined) {
    const incoming = importVersions(snapshot.versions, source);
    if (incoming.length !== 1) throw Error('Share one working draft.');
    const [{ draft, created }] = incoming;
    if (!scoring && usesScore(draft)) throw Error('Share section scoring analysis in Studio first.');
    const data = replayEdit(base, draft, seed, map);
    sharedDraft = remember('Studio draft', data, created, data.plan.steps.length).id;
  }
  const selection = snapshot?.selection;
  let artistOrder;
  if (snapshot) {
    const current = view(sharedDraft);
    if (Object.hasOwn(snapshot, 'artistOrder')) {
      if (!sharedArtist) throw Error('Choose an artist profile for the selected controls.');
      artistOrder = readArtistOrder(snapshot.artistOrder, current);
    }
    const { cue, layer, fixture, time } = selection;
    if (!current.cues[cue - 1]?.layers[layer - 1] ||
        (fixture !== null && !current.fixtures[fixture - 1]) || time < 0 || time >= current.duration)
      throw Error('The Studio selection is outside this view.');
  }
  if (versions) {
    const incoming = importVersions(read(versions, packetLimit), source);
    if (incoming.length > limit) throw Error('Open up to 12 saved versions at once.');
    for (const { name, draft, created } of incoming) {
      remember(name, replayEdit(base, draft, revision), created);
    }
  }
  function reviewPacket(ids) {
    if (artistOrder && ids.length !== 1) throw Error('Send exactly one artist proposal for this request.');
    if (new Set(ids).size !== ids.length) throw Error('Select each version once.');
    if (sharedDraft && ids.includes(sharedDraft)) throw Error('Choose a new draft to send to Studio.');
    const batch = ids.map(id => {
      const { name, draft, plan, created } = find(id);
      return { name, draft, created, cue: plan.position.cue, time: 0, colors: [], project: 'mcp', base: revision };
    });
    const packet = exportVersions(source, batch);
    requireCurrent();
    return { packet, names: batch.map(v => v.name) };
  }
  const context = snapshot && {
    selection, selectionView: sharedDraft ?? 'source', sharedDraft, analysisSections: map?.moments.length,
    sectionScoring: scoring ? 'available' : 'needs analysis',
    ...(artistOrder && { artistOrder: structuredClone(artistOrder) }),
    guide: artistOrder ? [
      'Inspection complete. The operator approved exactly this draft: ' + artistOrderLabel(artistOrder) + '.',
      'Compare the request to the approved cue numbers, controls, surface and replacement permission.',
      'If they conflict, stop and ask the operator to change the selection. Never propose a different edit.',
      'If they agree, the next tool is propose_artist. Use a short draft name, for example "Artist variation".',
      artistOrderGuide,
    ].join(' ') : sharedDraft
      ? 'Pass sharedDraft as id to inspect the working draft and as parent to extend it. Omit for the source. Shared commands are hidden and preserved in follow-ups. Inspect their field changes with review_changes.'
      : 'The selection belongs to the shared source. New drafts start at that selection unless you supply an anchor. Follow-ups keep the original anchor.',
  };
  return {
    revision, writable: !!folder, requireCurrent, selection, context,
    rehearsal({ id, against, scope, at, ...filters }) {
      if (id === against) throw Error('Compare two different drafts or omit against to compare to source.');
      const before = view(against), after = view(id);
      return { kind: 'compare', before, after, music: signalFor(before, after), cacheKey: this,
        scope, at: scope === 'show' ? 0 : at ?? selection?.time ?? 0, ...filters };
    },
    explanation({ id, peer, replayFrom, expected, start, count, ...query }) {
      const show = view(id);
      return { kind: 'explain', show, query, replayFrom: replayFrom ?? query.time, expected,
        music: signalFor(show, peer === undefined ? show : view(peer === 'source' ? undefined : peer)) };
    },
    checkViews({ id, against, peer }) {
      requireCurrent();
      view(id);
      view(against);
      if (peer && peer !== 'source') view(peer);
    },
    studioReview({ revision: expected, ids }) {
      if (!snapshot) throw Error('Link a Studio tab first.');
      checkRevision(expected);
      return reviewPacket(ids);
    },
    overview({ id }) {
      const show = id ? find(id).plan.show : base;
      const info = agentOverview(show);
      if (map) {
        const rows = musicRows(show, map);
        for (const row of info.timeline)
          if (row.music?.source !== 'live capture') row.music = rows[row.cue - 1];
      }
      const { audio, sensitivity } = signalFor(show, show);
      return { ...info, revision, view: id ?? 'source',
        artistTools: { surfaces: availableSurfaces(inventory(show.fixtures)), optics: opticalInventory(show),
          personalized: show.cues.flatMap((c,i) => c.arc?.reason === artistReason ? [i+1] : []) },
        artist: { shared: !!sharedArtist, examples: sharedArtist?.samples.length ?? 0 },
        rehearsal: { audio, sensitivity, shared: !!sharedMusic, takeEvents: show.take?.length ?? 0, rate: PLAYER_RATE },
        canExport: !!folder, ...(snapshot && { ...context, canSend: true }), drafts: [...items].map(([id, { name }]) => ({ id, name })) };
    },
    cue({ id, cue, layer }) {
      const show = id ? find(id).plan.show : base;
      const info = agentCue(show, cue, layer);
      info.personalized = show.cues[cue-1].arc?.reason === artistReason;
      if (map && info.music?.source !== 'live capture') info.music = musicRows(show, map)[cue - 1];
      return info;
    },
    fixtures({ id, start, count }) { return agentFixtures(id ? find(id).plan.show : base, start, count); },
    explain(args, report) {
      const { id, start = 1, count = 25 } = args;
      const { show, query, music } = this.explanation(args);
      const { claims, ...sample } = report ?? explainOutput(show, query, music);
      // Always resolve every active playback before paging. A later claim on
      // another page can override, blend with or tie a claim on this page.
      const slice = page(claims, start, count, c => c);
      const contributingSlots = [...new Set(claims.filter(c =>
        ['winner', 'blend', 'tie'].includes(c.status)).map(c => c.slot))];
      const claimSummary = !contributingSlots.length ? 'No recorded executor contributes a tracked claim here.'
        : contributingSlots.length > 1 ? 'Executors ' + contributingSlots.join(', ') + ' contribute to this tracked attribute.'
        : 'Executor ' + contributingSlots[0] + (claims.some(c => c.status === 'winner')
          ? ' wins this tracked attribute.' : ' blends into this tracked attribute.');
      return { revision, view: id ?? 'source', claimSummary, contributingSlots, ...sample,
        start, totalClaims: slice.total, nextStart: slice.nextStart, claims: slice.rows };
    },
    optics({ id, against, time, fixture, fixtureSide = 'before' }) {
      const left = against ? find(against).plan.show : base;
      const right = id ? find(id).plan.show : base;
      return { revision, left: against ?? 'source', right: id ?? 'source',
        ...optics(left, right, fixture, fixtureSide, time) };
    },
    catalog(args) {
      const plan = args.id && find(args.id).plan;
      return catalog(plan?.show ?? base, plan, args, map);
    },
    propose: args => propose(args),
    captureArtist({ revision: expected, approved, id, against, cues, ...scope }) {
      checkOpenDraft(expected);
      if (approved !== true || !id) throw Error('Only capture a draft that the operator explicitly approved.');
      const { samples, sources, skipped } = captureDirection(view(against), view(id), cues, map, scope);
      const profile = samples.length ? readArtist({ format: artistFormat, samples }) : null;
      return { profile, sources, skipped, scope: scope.surface || scope.optics ? [scope.lighting !== false && 'Song arc', scope.surface, scope.optics && 'optics'].filter(Boolean).join(', ') : 'Song arc only' };
    },
    artistPreview(expected) {
      checkRevision(expected);
      if (!artistOrder) throw Error('Choose cues and fields in Studio and share that snapshot first.');
      const prior=sharedDraft ? find(sharedDraft).draft.text : '';
      return planArtistOrder(base,view(sharedDraft),sharedArtist.samples,artistOrder,prior,map).changes;
    },
    proposeArtist({ revision: expected, name, parent, profile, useShared, cues, ...scope }) {
      checkRevision(expected);
      if (artistOrder) {
        if (useShared !== true || parent !== undefined || profile !== undefined ||
            cues !== undefined || Object.keys(scope).length) throw Error(artistOrderGuide);
        parent = sharedDraft;
      }
      if ((profile !== undefined) === (useShared === true))
        throw Error('Supply one artist profile or request the one shared by Studio.');
      const selected = useShared ? sharedArtist : readArtist(profile);
      if (!selected) throw Error('No artist profile was shared with this snapshot.');
      const prior = parent ? find(parent).draft.text : '';
      const result = artistOrder
        ? planArtistOrder(base, view(parent), selected.samples, artistOrder, prior, map)
        : personalizeDirection(view(parent), selected.samples, cues, prior, map, base, scope);
      const { changes, skipped, unsupported, summary, lines } = result;
      const review = {
        ...(artistOrder && { artistOrder: structuredClone(artistOrder) }),
        surface: result.surface, optics: result.optics.slice(0,48), omittedOptics: Math.max(0,result.optics.length-48),
        summary, unsupported, changes: changes.slice(0,96), skipped: skipped.slice(0,32),
        omittedChanges: Math.max(0,changes.length-96), omittedSkips: Math.max(0,skipped.length-32),
      };
      const proposal = lines.length ? propose({ revision: expected, name, parent, lines }, result.verify, review, artistOrder) : null;
      return { proposal, ...review };
    },
    proposeOptics({ revision: expected, name, parent, cue, fixture, through = fixture, scope, wheels }) {
      checkOpenDraft(expected);
      available(name);
      const current = parent ? find(parent).plan.show : base;
      const start = current.fixtures[fixture - 1], entry = current.cues[cue - 1];
      if (!start || !entry) throw Error('Choose an existing cue and fixture.');
      if (new Set(wheels.map(w => w.key)).size !== wheels.length) throw Error('Choose each wheel once.');
      if (wheels.some(w => w.direction === 'rest' && w.amount)) throw Error('Use zero percent at rest.');
      const selection = { cue, fixture, last: through, scope };
      const menus = wheelMenu(start);
      const inserts = wheels.map(w => resolveInsert(menus, w));
      const edits = Object.fromEntries(wheels.map(({ key, direction, amount }, i) =>
        [key, { slot: inserts[i].slot, direction, amount }]));
      const batch = wheelSteps(current, selection, menus, edits, true);
      const ids = current.fixtures.slice(fixture - 1, through).map(f => f.id);
      // Complete readback before allocating a draft. A rejected request cannot
      // consume a version slot or leave partially applied wheel positions.
      const samples = [];
      const draft = propose({ revision: expected, name, parent, lines: batch.lines }, after => {
        verifyWheelSteps(current, after, selection, batch);
        for (const i of [cue - 1, cue]) {
          if (!current.cues[i]) continue;
          const time = (current.cues[i].time + arcEnd(current, i)) / 2;
          const rows = compareWheelRange(current, after, ids, time);
          const changes = rows.flatMap(r => r.changes.filter(c => Object.hasOwn(edits, c.key)));
          const review = rows.filter(r => r.after.wheels.some(w =>
            Object.hasOwn(edits, w.key) && (w.recipe || !['matched', 'held'].includes(w.status))));
          samples.push({
            cue: i + 1, time, audio: rows[0].audio,
            changedBytes: changes.reduce((total, c) => total + c.changedBytes, 0),
            changedFixtures: rows.filter(r => r.changes.some(c => c.changedBytes && Object.hasOwn(edits, c.key))).length,
            darkFixtures: rows.filter(r => !r.after.lit).length,
            reviewCount: review.length, reviewFirst: review.slice(0, 8).map(r => r.after.fixture),
          });
        }
      });
      const ends = batch.expected.map(row => row.end);
      return { draft, selection, inserts, firstEndCue: Math.min(...ends), lastEndCue: Math.max(...ends), samples,
        note: 'Last affected cues are inclusive. Samples compare these wheels with the parent or source at cue midpoints. Use inspect_optics at other instants. Dark fixtures may still move. No physical readback.' };
    },
    modes({ id, selection }) { return { revision, view: id ?? 'source', ...modeChoices(view(id),selection) }; },
    startMode({ id, selection, key, time, fixture, start, count, maxSlots, keepFine, revision: expected, name }) {
      if (name !== undefined) {
        checkOpenDraft(expected);
        available(name);
      }
      const before = view(id);
      if (key===undefined && name===undefined) return {
        job:{kind:'modeSearch',before,selection,maxSlots,keepFine},
        finish(data) {
          requireCurrent();
          if (view(id)!==before) throw Error('The source changed. Inspect the selection again.');
          return {revision,view:id??'source',...data};
        },
      };
      const choice = { selection, key, maxSlots, keepFine };
      const { line } = modeStep(before,choice);
      if (time === undefined && (fixture !== undefined || start !== undefined || count !== undefined))
        throw Error('Choose a rehearsal time in seconds for control rows.');
      const job = { kind:'mode', before, selection, key, time, fixture, start, count, maxSlots, keepFine,
        music:time === undefined ? undefined : signalFor(before,before) };
      function finish(data) {
        requireCurrent();
        if (view(id) !== before) throw Error('Inspect the current fixture selection again.');
        const { review, sample } = data;
        if (review.target?.key !== key || (review.status === 'ready' ? data.line !== line : data.line !== undefined))
          throw Error('The rehearsal no longer matches the selected mode.');
        const response = { revision, view:id ?? 'source', review, sample, scope:data.scope, limits:{maxSlots,keepFine:!!keepFine} };
        if (name !== undefined && review.status === 'ready') {
          if (!sample || sample.requestedTime !== time || sample.fixtures !== review.changed)
            throw Error('The rehearsal no longer matches the selection or timing.');
          response.draft = propose({ revision:expected, name, parent:id, lines:[line] },
            next => verifyModeDraft(before,next,choice));
        }
        return response;
      }
      return { job, finish };
    },
    startColor({ revision: expected, name, parent, cue, intent, palettes, cameras, wall, maxLumaShift }) {
      checkOpenDraft(expected);
      available(name);
      const current = view(parent);
      if (!current.cues[cue - 1]) throw Error('Choose a cue inside the selected version.');
      if (new Set(cameras).size !== cameras.length) throw Error('Choose each camera once.');
      const previous = current.cues[cue - 1].arc ?? neutralArc();
      const choices = palettes ?? colorChoices[intent].filter(key => key !== previous.palette);
      if (new Set(choices).size !== choices.length) throw Error('Choose each palette once.');
      const goal = { cue, intent, palettes: choices, cameras, wall, maxLumaShift };
      const request = { show: serializeTourShow(current), audition: goal, music: signalFor(current, current) };
      function finish(result) {
        checkRevision(expected);
        if (parent) find(parent);
        const line = verifiedColorStep(current, goal, result);
        const report = { revision, parent: parent ?? 'source', ...result,
          scope: 'Simulated screen color at the sampled times and views, including recorded actions from cue start. No hardware, live inputs or external media.',
          units: 'Warmth and colorfulness are screen scores. Luma shift is in percentage points. Positive means warmer, more colorful or brighter.' };
        if (line) report.draft = propose({ revision, name, parent, lines: [line] },
          next => confirmColor(current, next, cue, result.palette));
        return report;
      }
      return { request, finish };
    },
    startLook({ revision: expected, name, parent, goals, cameras, wall }) {
      checkOpenDraft(expected);
      available(name);
      if (new Set(goals.map(g => g.cue)).size !== goals.length) throw Error('Give one goal per cue.');
      if (new Set(cameras).size !== cameras.length) throw Error('Choose each camera once.');
      if (goals.length * cameras.length > 4) throw Error('Choose at most four cue-camera combinations.');
      const current = parent ? find(parent).plan.show : base;
      if (goals.some(g => !current.cues[g.cue - 1])) throw Error('Choose cues inside the selected show.');
      const ordered = [...goals].sort((a, b) => a.cue - b.cue);
      const request = { show: serializeTourShow(current), goals: ordered, cameras, wall };
      function finish({ audio, solutions, scope }) {
        // A renderer can take several seconds. The host can replace its
        // source or the client can discard the parent while we wait.
        requireCurrent();
        if (parent) find(parent);
        const lines = [], warnings = [];
        if (!Array.isArray(solutions) || solutions.length !== ordered.length) throw Error('Incomplete visual rehearsal.');
        for (const [i, result] of solutions.entries()) {
          const { cue, palette, delta } = ordered[i];
          const before = current.cues[cue - 1].arc ?? neutralArc();
          if (result.cue !== cue || result.target !== delta) throw Error('Visual goal mismatch.');
          if (result.status !== 'met' && result.status !== 'unchanged')
            warnings.push('Cue ' + cue + ' · ' + result.reason);
          if (!result.line) continue;
          // Accept only a level and the explicitly requested palette.
          // Rebuild the line locally and pass the complete edit through
          // the same patch, ownership and protection checks as propose_edit.
          const color = palette && palette !== before.palette ? ' ' + palette : '';
          const line = 'cue ' + cue + ' arc' + color + ' level ' + result.level;
          if (!['met', 'partial'].includes(result.status) || before.locked || result.line !== line ||
              !Number.isInteger(result.level) || result.level < 1 || result.level > 100 ||
              result.palette !== (palette ?? before.palette))
            throw Error('Unexpected visual edit. No draft was created.');
          lines.push(line);
        }
        const report = { revision, parent: parent ?? 'source', cameras, wall, audio, solutions, warnings, scope,
          units: 'Mean display luma in percent. Deltas and errors are percentage points. Level is the Song arc setting in percent.' };
        if (lines.length) report.draft = propose({ revision, name, parent, lines }, next => {
          confirmBalance(current, next, solutions);
        });
        return report;
      }
      return { request, finish };
    },
    changes({ id, start, count }) {
      const { summary, plan } = find(id);
      return { draft: summary, ...changePage(plan, start, count) };
    },
    compare(args) {
      if (args.id === args.against) throw Error('Compare two different drafts or omit against to compare to source.');
      const { left, right, replay } = pair(args);
      return agentImpact(left, right, args.times, args.fixture, replay?.music);
    },
    renderInput(args) {
      requireCurrent();
      const { times, camera, wall } = args;
      const { left, right, replay } = pair(args);
      let screen = right;
      if (args.modePreview) {
        const prior = args.against ? find(args.against).draft.text.trimEnd() + '\n' : '';
        const text = args.id && find(args.id).draft.text;
        const single = text?.startsWith(prior) &&
          parseModeLine(text.slice(prior.length));
        if (!single) throw Error('Use the substitution draft and its exact parent for modePreview.');
        const indices = verifyModeDraft(left,right,single);
        screen = studio('modeRehearsal').previewMode(left,right,indices);
      }
      if (times.some(t => !Number.isFinite(t) || t < 0 || t >= Math.min(left.duration, right.duration)))
        throw Error('Choose a time inside both scores.');
      const serialized = serializeTourShow(left);
      return { left: serialized, right: screen === left ? serialized : serializeTourShow(screen), times, camera, wall, ...(replay && { replay }) };
    },
    discard({ id }) {
      if (id === sharedDraft) throw Error('Only the operator can replace the shared Studio draft.');
      const { name } = find(id);
      items.delete(id);
      return { discarded: name };
    },
    exportReview({ ids }) {
      if (!folder) throw Error('Start with --out and an existing review folder.');
      const { packet, names } = reviewPacket(ids);
      const file = 'review-' + randomUUID() + '.versions.json';
      try { writeFileSync(join(folder, file), packet, { flag: 'wx', mode: 0o600 }); }
      catch { throw Error('Cannot save to review folder. Check free space and write permission.'); }
      return { file, names, revision,
        next: 'Open the same show in Studio. Choose Assistant → Open and select this file. Preview before applying.' };
    },
  };
}
