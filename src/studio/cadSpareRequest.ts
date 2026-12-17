import { zoomDemand } from './cadBeamPace';
import { instruction } from './tracking';
import { adaptationPlan, adaptationPreview, type CadAdaptation } from './cadAdapt';
import { assertWidthsKept } from './cadAimHold';
import { spareId, withSpare } from './cadSpare';
import { callNumber } from './callNumbers';
import type { Show } from './model';
import { selectorChannel } from './transferHistory';

// A crew handoff contains the requested fixture and the reason for each
// passage. It must never stand in for a patch, command or show file.
export function equipmentRequest(
  cad: Show,
  equipment: Show,
  choices: ReadonlyMap<string, string>,
  adaptations: ReadonlyMap<string, CadAdaptation>,
) {
  // Do not hand the crew a stale physical target after programming changes.
  assertWidthsKept(equipment, adaptations);
  const requests = [];
  for (const [id, decision] of adaptations) {
    const { spare, key } = decision;
    if (!spare) continue;
    const receiver = equipment.fixtures.find((f) => f.id === spareId(id));
    const source = cad.fixtures.find((f) => f.id === id);
    const p = receiver?.personality;
    if (
      !receiver ||
      !source ||
      !p ||
      receiver.enabled ||
      receiver.zoomRate !== spare.zoomRate ||
      receiver.dmxChannel !== spare.start ||
      receiver.dmxUniverse !== spare.universe
    )
      throw Error('Prepare the revision again before saving the equipment request.');
    const preview = adaptationPreview(cad, id, choices, adaptations);
    const draft = withSpare(preview.show, id, spare, new Map(preview.choices).set(id, key));
    const { needs } = adaptationPlan(draft, id, key, preview.choices, spare);
    const passages = decision.routes
      .filter((r) => r.to === receiver.id)
      .map((r) => {
        const need = needs.find(
          (n) => n.first === r.first && n.playback === r.playback && n.attribute === r.attribute,
        );
        if (!need?.targets.includes(receiver.id))
          throw Error('Check the transferred passages and prepare the revision again.');
        const { playback, first, last, attribute, detail } = need;
        const label = (n: number) => String(playback === undefined ? callNumber(cad.cues[n - 1], n - 1) : n);
        return {
          playback: playback ?? 'main',
          first,
          last,
          firstLabel: label(first),
          lastLabel: label(last),
          attribute,
          protected: need.protected,
          detail,
          selectorChannel: selectorChannel(receiver, attribute),
        };
      });
    const { universe, start, x, height, depth } = spare;
    function timing(index:number){
      const move = instruction(equipment.cues[index],receiver!.id,'zoom');
      if(!move?.keys) throw Error('Review the held lens targets before the crew handoff.');
      const {peak, index:at} = zoomDemand(move.keys,spare!.zoomRate);
      return {peakDegPerSecond:peak,fromSeconds:move.keys[at-1].time,toSeconds:move.keys[at].time};
    }
    const targets = decision.holds?.filter(h => h.to === receiver.id).map(h => ({
      cue: String(callNumber(cad.cues[h.index], h.index)),
      x: h.x, depth: h.depth,
      ...(h.path ? {path:h.path.map(({time,x,depth})=>({secondsFromGo:time,x,depth}))} : {}),
      ...(h.diameter === undefined ? {} : { diameter: h.diameter }),
      ...(h.widths && spare.zoomRate!==undefined ? { zoomDemand:timing(h.index) } : {}),
      ...(h.widths ? { widths: h.widths.map(({ time, diameter }) => ({ secondsFromGo: time, diameter })) } : {}),
    }));
    requests.push({
      source: { id, name: source.name },
      receiver: {
        id: receiver.id,
        name: receiver.name,
        profile: p.name,
        mode: p.mode,
        catalog: p.catalog,
        universe,
        start,
        end: start + p.channels.length - 1,
        positionM: { x, height, depth },
        ...(spare.zoomRate!==undefined ? { zoomLimitDegPerSecond:spare.zoomRate } : {}),
      },
      passages,
      ...(targets?.length ? { deckTargetsM: targets } : {}),
    });
  }
  return {
    format: requests.some(r=>r.receiver.zoomLimitDegPerSecond!==undefined)
      ? 'open-ambilight/equipment-request-4'
      : requests.some(r => r.deckTargetsM?.some(t => t.widths))
      ? 'open-ambilight/equipment-request-3'
      : requests.some(r => r.deckTargetsM?.some(t => t.path))
        ? 'open-ambilight/equipment-request-2' : 'open-ambilight/equipment-request-1',
    status: 'planning',
    review:
      'Muted planning fixtures. Verify fixture mode, DMX address, mounting, power, cable, focus, movement and optics on site. Load and cable length are unassigned.',
    venueM: { width: cad.venue.width, height: cad.venue.height, depth: cad.venue.depth },
    requests,
  };
}
