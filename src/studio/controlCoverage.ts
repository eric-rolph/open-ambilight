import { controlPatch } from './controlPatch';
import { projectionFor } from './projection';
import { laserControls, laserPhrases, laserPreviewLimit, type EffectClip } from './fx';
import type { Show } from './model';

export const controlNotes = 'https://github.com/eric-rolph/open-ambilight/blob/main/docs/control-coverage.md';
export const fxCaution = 'Laser clips are visual only. Studio cannot assess audience exposure or operate an emergency stop.';
export const patchCaution = 'Keep specialist effects off lighting destinations. Each occupied universe sends all 512 slots. Studio cannot identify the equipment connected to those addresses.';

// These describe product paths, never runtime detection, arming or approval.
export const protocols = [
  ['Art-Net 4', 'In / out', 'ArtDmx unicast, mirrors, two-source HTP preview and directed ArtSync. ArtPoll and ArtRdm inventory run on the local PC.'],
  ['sACN · E1.31', 'In / out', 'IPv4 unicast, multicast, discovery, priority and sync. Preview merges by universe or per-address priority and HTP. Manual standby, planned handover and automatic ArtTimeCode takeover over mutual TLS or a tunnel. One shared authority. No automatic gateway failover.'],
  ['DMX512', 'In / out', 'Network gateways or one ENTTEC DMX USB Pro 70304. Choose input or output on a dedicated USB adapter. No multi-port USB driver.'],
  ['RDM / RDMnet', 'Limited SET', 'Discovery, service counters, sensor watch and endpoint reports. Draft one label or DMX address for local confirmation and readback. RDMnet moves require a fully inventoried unpatched physical output. No arbitrary SET, direct serial RDM or persistent telemetry service.'],
  ['MIDI / MSC', 'In / file', 'Notes and CC input. Addressed lighting GO, STOP and RESUME in preview. Export sequenced GO messages as a MIDI file. No macro execution.'],
  ['LTC / MTC / ArtTimeCode', 'In / test', 'Chase LTC and MTC in either direction. Export LTC WAV, MTC MIDI, user bits and player clock settings. The player receives ArtTimeCode. A separate local tool sends finite MTC or unicast ArtTimeCode tests. No genlock or physical timing guarantee.'],
  ['OSC / PosiStageNet', 'In / out', 'Local monitor with explicit OSC and PSN destinations, read-only OSCQuery and position preview. Followspot uses separate OSC paths. Incoming trackers cannot move fixtures.'],
  ['External consoles', 'External', 'grandMA3 host Lua captures, sequence and whole-patch comparison, typed OSC feedback. Eos OSC over TCP or UDP with optional session queries, selection feedback and TCP channel inspection. No native MA-Net3 or Eos session, shared programmer, control ownership or console failover.'],
  ['GDTF / OFL / MVR', 'Files', 'Review fixture modes, retain original files and export single-mode planning GDTF or supported OFL mappings. Transfer MVR addresses, transforms and shared focus targets. Some switched functions and split bodies are inspection only.'],
  ['Pixels and serial', 'Output', 'Strip paths include WLED, DDP via the bridge, Adalight and TPM2. Strip conversion loses individual moving-head parameters.'],
  ['ILDA / IDN', 'File / preview', 'Review ILDA frames, export ranges and copy XY strokes. Inspect IDN-Hello service maps and view a copied IDN-RT graphic channel including fragmented frames. No stream output, projector control, pyro output or safety monitoring.'],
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
    ...protocols.map(p=>p.join('   ')), '', 'References and scope', controlNotes,
    'Independent project. No vendor endorsement or certification is claimed.',
    'ETC trademark and patent info · https://www.etcconnect.com/IP/', '',
  ].join('\n');
}
