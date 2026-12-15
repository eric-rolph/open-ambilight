# Audience review for laser effects

Open **Live prep → Audience review** to identify possible conflicts in the virtual show. Use the findings to brief the venue and the qualified laser safety lead. **Keep unresolved effects out of physical playback.** Studio cannot measure exposure, verify hardware protections, authorize a performance or stop laser emission.

## Walk through Nightfall

1. Open [Nightfall in Audience review](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=audience) with outputs disconnected. The unedited score has eight laser clips. Each has a possible overlap with both the modeled seating and the mix area. Performer occupancy is missing from this example.
2. Choose **Uphill example**. A simulated level line passes above the mix area and intersects rows 26–29 under the example assumptions. This illustration stays out of the score and both exports. Return to a clip to inspect the actual design.
3. Select one source or the whole clip. The side elevation collapses the left and right positions. Row flags come from three-dimensional volume checks. Select a row on the chart or with the slider. **Row view** and **Mix view** show the middle of the clip, which may differ from the moment of overlap.
4. In **Occupied areas**, edit the assumed height and add rectangular volumes for people and platforms. Use stage-relative metres, with X and distance at the plan centre and base at the bottom. The initial 2.4 m occupancy is an editable assumption with no regulatory meaning. Check the location of every volume. Laser design zones are also included. On stages without the estimated bowl, only explicitly defined volumes are checked.
5. In **Specialist handoff**, record the event, site, date, owners and references. **Link revision** associates a reference with the current show and occupancy assumptions. A change to the show, event, site, date or geometry marks previous links as earlier revisions. Editing a reference or owner unlinks that entry. Notes do not change the revision. The digest is a change detector and cannot authenticate a document or signature.
6. **Save review** stores the records in the show. **Save brief** creates a readable text report. **Export JSON** includes per-source results, missing occupancy, clip states, preview limits and unresolved geometry. Both include personal names, references and notes. Share accordingly. The FX and Laser design editors open read-only draft reviews that leave the original editor intact.

The check includes full motion cycles across all authored paths, independent of a camera, blackout, preview clipping and the apparent length of a beam. Muted and zero-level clips are listed separately. A procedural envelope can include positions outside a short clip. A source without a reliable forward projection is marked unresolved. External control, physical masks and real-world faults are outside the calculation.

## Read the venue from the stage uphill

At Red Rocks the [venue reports a 100 ft rise](https://www.redrocksonline.com/our-story/history/) from stage to top row. A beam passing above the mix position can still meet the audience farther uphill. The [70-row study](venue-studies.md#walk-the-red-rocks-bowl) estimates the row curves, spacing, deck position and mix area. Obtain current elevations, accessible platforms, temporary structures and occupancy limits from the venue.

1. Start with the exact show revision, date, stage layout, projector positions and proposed effects. Record where each dimension came from. A changed stage height can invalidate the entire comparison.
2. Compare the mix position with the upper rows and the full bowl. Inspect both sides, the rear promenade, standing areas, aisles, platforms, performer routes and crew positions. Treat the mix opening as occupied workspace. A person or camera may be above a modeled seat.
3. Review every flagged source, clip and affected area. Include transitions, holds and alternate cue orders. Call out any effect or area the model could not evaluate. A visible endpoint on an artwork plane, screen or stage model cannot establish physical termination.
4. Give the specialist the show version, plans, occupancy assumptions, unresolved findings and any variance or venue conditions. Keep the original evidence with the production records. After a rig, content, audience or site change, identify the affected reviews and repeat them before considering the effect again.

An overlap means the modeled path could enter an occupied volume. Conservative bounds can overstate the overlap. Missing geometry, reflections, alignment error, optical behavior and equipment faults can hide other hazards. **An empty result gives no clearance.** The camera, preview brightness, haze, mute state and a successful network test provide no exposure measurement.

## Keep the protections independent

Assign each item an owner and retain a dated reference to the external assessment or test. The [FDA show reporting guide](https://www.fda.gov/media/72658/download#page=14) addresses beam paths, monitoring, failures and termination. [ILDA’s safety principles](https://www.ilda.com/safety-basics.htm) discuss masking, possible access and reflections. Confirm the protections required for this installation with the specialist.

| Review item | Evidence for the production file |
| --- | --- |
| Physical masking and termination | Reviewed site drawing and inspection of the installed barriers, beam stops and potential reflections. Include accessible locations beyond the target. |
| Interlocks and emission cutoffs | Equipment identification and the responsible technician’s verification for the actual configuration. |
| Scan-failure protection | Specialist assessment and test record for the relevant projectors and effects, including abnormal motion or loss of scanning. |
| Dedicated emergency stops | Named person with stop authority, coverage of all sources, communication plan and independent verification of the physical emergency controls. A desk blackout or closing Studio cannot provide this function. |
| People and exposure | Qualified laser safety lead, operator and observer assignments, plus the site-specific exposure assessment and measurement records for people who could be exposed. |

Plan for effects that keep hazardous beams away from people. If an effect could expose people, refer it for specific specialist assessment and confirmation that the applicable permissions cover that use. [ILDA’s audience guidance](https://www.ilda.com/audiencescanningsafety.htm) describes why measurements matter. The applicable approval conditions govern the actual show.

## United States approval records

- **FDA.** For applicable Class IIIb and IV shows, confirm that the responsible producer has received the variance approval letter and that its conditions cover the proposed production. Verify the show report and projector product report with the responsible parties. A submitted application or a reported projector alone does not establish show authorization. See [FDA Laser Light Shows](https://www.fda.gov/radiation-emitting-products/home-business-and-entertainment-products/laser-light-shows) and [Laser Notice 55 on amendments and renewals](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/procedures-renewal-and-amendment-certain-laser-light-show-variances-laser-notice-55).
- **FAA.** For outdoor operations, have the specialist evaluate the airspace criteria in [AC 70-1B with Change 1, pages 2–3](https://www.faa.gov/documentLibrary/media/Advisory_Circular/AC70-1B_with_chg1.pdf#page=4). Contact the applicable FAA service center if uncertain. Where notice applies, the FAA requests [Form 7140-1](https://www.faa.gov/forms/index.cfm/go/document.information/documentID/186172) at least 30 days in advance. Retain the determination and conditions. Resolve any objection before proceeding. A finding of no objection concerns aviation only.
- **Venue and local authorities.** Confirm current event-specific restrictions, permissions and responsible contacts with the venue and relevant state and local authorities. The [Red Rocks venue guide](https://www.redrocksonline.com/venue-guide/) requires access. No venue permission is implied by the public seating map, a previous artist’s production or the Studio template.

Studio’s simulated laser clips have no projector output. [ILDA artwork](ilda.md) and [IDN-Hello identity](idn-monitor.md) are separate file and inventory tools. Keep specialist equipment isolated from ordinary DMX routes, which send every slot of an occupied universe. See [control coverage](control-coverage.md#lighting-protocol-audit) for exactly what each path carries.
