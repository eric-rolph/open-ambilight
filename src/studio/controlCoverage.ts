import { controlPatch } from './controlPatch';
import { projectionFor } from './projection';
import { laserControls, laserPhrases, laserPreviewLimit, type EffectClip } from './fx';
import type { Show } from './model';

export const controlNotes = 'https://github.com/eric-rolph/open-ambilight/blob/main/docs/control-coverage.md';
export const fxCaution = 'Laser clips are visual only. Studio cannot assess audience exposure or operate an emergency stop.';
export const patchCaution = 'Keep specialist effects off lighting destinations. Each occupied universe sends all 512 slots. Studio cannot identify the equipment connected to those addresses.';

// These describe product paths, never runtime detection, arming or approval.
export const protocols = [
  ['Art-Net · ArtDmx', 'In / out', 'Local unicast output and mirrored routes. A separate receiver previews one source. No ArtPoll discovery, ArtSync or ArtRdm.'],
  ['sACN · E1.31', 'In / out', 'Local IPv4 unicast output at priority 100. Separate single-source preview. No multicast subscriptions, source merging, per-address priority or universe sync.'],
  ['DMX512', 'Output', 'Via a network node or the local bridge with ENTTEC DMX USB Pro 70304. USB accepts one selected universe. No USB input, RDM or multi-port support.'],
  ['RDM / RDMnet', 'Missing', 'No E1.20 or E1.33 fixture discovery, remote configuration or sensor feedback.'],
  ['MIDI / MSC', 'Input', 'Notes and CC for lighting controls. Limited MIDI Show Control GO rehearsal. No general two-way desk session.'],
  ['LTC / MTC / ArtTimeCode', 'Partial', 'Studio follows LTC and forward MIDI timecode and can export LTC WAV. ArtTimeCode input belongs to the independent timeline player.'],
  ['OSC / tracking', 'Partial', 'Follow desk sends up to eight positions using its own OSC paths. No general OSC console adapter, OSCQuery or PosiStageNet.'],
  ['Console networks', 'Missing', 'No native MA-Net3 or ETC Eos session, shared programmer or automatic cross-host takeover.'],
  ['GDTF / OFL / MVR', 'Files', 'Selected modes and one DMX break per fixture. MVR exchange covers a subset. Import does not verify the connected fixture.'],
  ['Pixels and serial', 'Output', 'Strip paths include WLED, DDP via the bridge, Adalight and TPM2. Strip conversion loses individual moving-head parameters.'],
  ['Projection / laser FX', 'Visual only', 'No BEYOND or FB4 integration, ILDA frame exchange, IDN stream, projector DAC or hardware safety monitoring.'],
] as const;

export function laserDemand(clips: readonly EffectClip[], design?:Show['projection']) {
  const events = new Map<number,number>();
  const add = (time:number, change:number) => events.set(time,(events.get(time) ?? 0) + change);
  const rows = clips.flatMap((original, index) => {
    const projection = projectionFor(design,original);
    const c = projection ? {...original,count:projection.projectors.length} : original;
    if (c.kind !== 'laser') return [];
    const status = !c.enabled ? 'Muted' : !c.intensity ? 'Zero level' : 'Scored';
    if (status === 'Scored') {
      add(c.start, c.count);
      add(c.start + c.duration, -c.count);
    }
    return [{clip:c, index, status, vector:!!projection}];
  }).sort((a,b) => a.clip.start - b.clip.start || a.index - b.index);
  // Count open intervals, coalescing simultaneous starts/ends. A fade has
  // positive gain in the interior and still needs all of its sources.
  const steps = [...events.keys()].sort((a,b) => a-b);
  const spans: {from:number,to:number,requested:number}[] = [];
  let peak = 0, requested = 0, limitedSeconds = 0;
  for (let i=0; i+1<steps.length; i++) {
    const from = steps[i], to = steps[i+1];
    requested += events.get(from)!;
    // Equal musical boundaries can differ by a few floating point ULPs.
    if (!requested || to-from <= Number.EPSILON * 8 * Math.max(1, to)) continue;
    peak = Math.max(peak, requested);
    if (requested > laserPreviewLimit) limitedSeconds += to - from;
    spans.push({from,to,requested});
  }
  return {rows,spans,peak,limitedSeconds};
}

export function controlCoverage(show:Show) {
  return {
    name:show.name, fixtures:show.fixtures.length, duration:show.duration,
    patch:controlPatch(show), laser:laserDemand(show.effects ?? [],show.projection),
    other:(show.effects ?? []).filter(f => f.kind !== 'laser').length,
  };
}
export type Coverage = ReturnType<typeof controlCoverage>;
const line = (s:string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g,' ');
const sec = (t:number) => t.toFixed(3)+' s';
export const gesture = (c:EffectClip) => `${c.pattern} · ${laserPhrases[c.phrasing ?? 'flow']} · ${c.rays ?? laserControls.rays} rays`;

// A human cue brief. No show import format, addressing, targeting or device commands.
export function coverageText(report:Coverage) {
  const {name,fixtures,patch,laser,other} = report;
  return [
    'Open Ambilight Studio   /   Control coverage', line(name),
    'Project snapshot only. Equipment, routing and physical safety are unverified.',
    '', 'Laser rehearsal', fxCaution,
    `${laser.rows.length} laser clips, ${other} other simulated FX. Times are relative to show start.`,
    `Peak virtual sources ${laser.peak} before master and blackout. WebGL limit ${laserPreviewLimit}.`,
    ...laser.spans.filter(s => s.requested > laserPreviewLimit).map(s =>
      `Reduced preview from ${sec(s.from)} to ${sec(s.to)}   ${s.requested} sources requested`),
    ...laser.rows.map(({clip:c,index,status,vector}) =>
      `FX ${index+1}   ${sec(c.start)} – ${sec(c.start+c.duration)}   ${status}   ${line(c.name)}   ${c.color}   ${vector?'Custom artwork and path':gesture(c)}   ${c.count} virtual sources`),
    '', 'Lighting patch', patchCaution,
    patch.valid ? 'Address check passed in software.' : 'Address check failed. Resolve patch errors before using these totals.',
    ...patch.errors.map(line),
    `${fixtures} fixtures, ${patch.generic} generic, ${patch.muted} muted, ${patch.slots} allocated slots, ${patch.universes} universes.`,
    'Fixed includes literals and gated shutter values. Off slots send zero. Totals include muted fixtures.',
    ...patch.groups.map(g =>
      `${g.basis}   ${line(g.name)}   first fixture #${g.first}   ${g.count} fixtures, ${g.muted} muted   ${g.slots} slots, ${g.fixed} fixed, ${g.off} off   ${g.controls.join(', ') || 'No variable controls'}${g.note ? '\n    '+g.note : ''}`),
    '', 'Protocol support across Studio and local tools',
    ...protocols.map(p=>p.join('   ')), '', 'References and scope', controlNotes, '',
  ].join('\n');
}
