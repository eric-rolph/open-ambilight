# Open Ambilight goal · Preserve the show when the rig changes

**Status** Open · **Starting revision** `30c99af` · **Primary rehearsal** Nightfall, 400 fixtures and 101 universes

See the [qualification log](unified-production-progress.md) for completed tests, limits and the next rehearsal.

A designer can take a programmed production to a different venue, reconcile the drawing with the equipment on hand, regenerate selected passages with AI and keep every approved human decision. The same workflow must support a 120-pixel strip, a theatrical cue stack with precise blocking and a headline touring show. The designer can trace any result from musical intent to the value sent on a specific channel, correct it and undo the change.

## Acceptance rehearsal

Start with a common exported drawing and show. In Studio, change a focus, override a cell color, protect an intensity fade and edit a wall transition. In a second copy, reparent a truss, change a fixture mode, remove a unit, move the same focus and introduce an incompatible replacement. Return that drawing while the local show still has unpublished edits. Repeat with an AI rescore before and after reconciliation.

| Step | Operator action | Evidence required |
| --- | --- | --- |
| 1 | Identify the rig | Every object has a persistent identity or a visible unresolved match. Distinguish declared, inferred, independently checked and physically measured capabilities. Show source, revision, mode, breaks, footprint, geometry and confidence. |
| 2 | Reconcile three versions | Compare the last shared base, current local production and incoming revision by field and hierarchy. Separate unilateral edits, identical edits, conflicts, deletions and ambiguous matches. Detect an absent or stale base. Never silently resolve an ambiguity. |
| 3 | Review substitutions | Explain which required attributes, travel, optics, emitters, accessories, timing, geometry and patch capacity each candidate retains or loses. Permit manual pairing or leaving a unit unresolved. Reject an unsafe or unsupported assignment. |
| 4 | Predict consequences | List affected fixtures, cues, tracked successors, groups, presets, recipes, fades, focus paths, playback owners, pixels, video and simulated effects. Quantify world-space aim, motion, timing, brightness and channel differences. Flag impossible moves and unmeasured behavior. |
| 5 | Compare the performances | Synchronize both rigs to the same music sample, cue state, camera and simulation time. Scrub, loop and inspect from stage, audience and selected seats. Include movement through fades, occlusion and seek recovery. Show differences down to individual channels. |
| 6 | Resolve and refine | Accept, reject or edit each pairing and conflict. Preserve protected choices, recalculate downstream impact immediately and offer alternatives where intent cannot be reproduced. Invalidate stale approvals after intervening edits. |
| 7 | Commit once | Apply only the approved changes in one validated transaction. Verify undo, redo, save, reopen and reimport. Cancel, validation failure or permission loss must leave the previous show and recovery point intact. An imported drawing or AI proposal must never arm output. |

Pass only when unchanged programming survives without silent losses, intentional differences match the approved list and undo restores the prior semantic state. Compare binary payloads where byte preservation is promised. Record units, measurement uncertainty and tolerances before testing physical equivalence. Keep unresolved differences visible through handoff.

## Work to qualify

### Critical · One source of truth for programming

- [ ] Trace every attribute at an arbitrary time through the defaults, preset references, recipes, step effects, sequence, tracking origin, cue-only restore, block, release, Assert, fade and delay, programmer, recorded gestures, playback priority and final merge. Expose losing claims and the reason each winner prevailed.
- [ ] Cover position, intensity, color, zoom, focus, beam, framing, gobos, rotating optics, prisms, macros, individual cells, accessories and manufacturer-specific channels. Validate high-level edits and fine controls against the same underlying program.
- [ ] Keep source identity, authorship, scope and explicit keep or release decisions through regeneration, retiming, substitutions, scene transfers, reload and undo. Include a stale AI proposal made before a newer operator edit. No protected value may change without explicit review. Applying the same revision twice must introduce no extra changes.
- [ ] Verify identical resolved intent in editor, worker, independent player, inspector and encoded output. Record intentional differences between simulated effects and physical output. Reproduce failures from a saved snapshot and command history.

Start with [programming sources](programming-sources.md), [cue tracking](cue-tracking.md), [playback arbitration](live-playbacks.md), [AI verification](ai-tracking-check.md) and [wire checks](tracking-wire.md).

### Critical · Fixture fidelity, CAD and exchange

- [ ] Use one shared geometry model for the plot, stage, AI constraints, equipment inventory, patch, channel mapping and exports. Preserve world and local transforms, referenced geometry, repeated instances, symbols, focus targets, emitter definitions and independent cells. Distinguish a physical fixture from multiple DMX breaks.
- [ ] Cover manufacturer mode revisions, coarse and fine ranges, physical units, channel functions, defaults, dependencies, wheel slots, rotation, framing, macros and calibration. Evaluate nested dependencies and mode switches. Detect cycles, missing references and conflicts with actionable diagnostics. Never silently treat an unknown slot as a supported control.
- [ ] Maintain a per-mode matrix of declared, editable, simulated, encoded and physically verified functions. Test boundaries and combinations against authoritative profiles and independent readers. Compare beam shape, photometry, color, travel and timing to measured data where available. Label estimated characteristics.
- [ ] Run the seven-step rehearsal through collaborative MVR exchange, independent GDTF readers and a Spotlight return. Include nested scenery, third-party metadata, renamed objects, mismatched units and revision conflicts. Preserve unsupported opaque data when possible and report any loss.

Use the [Joint MVR/GDTF SDK](https://github.com/mvrdevelopment/libMVRgdtf) and [Vectorworks developer resources](https://github.com/Vectorworks/developer-sdk) under their applicable terms. Start with [MVR comparison](mvr-comparison.md), [exchange](mvr-interoperability.md), [stage geometry](stage-geometry.md), [rig transfer](rig-transfer.md) and [fixture inspection](fixture-inspection.md).

### High · AI music direction and editable design

- [ ] Compare instrument-separated analysis with the existing mix-only baseline. Measure drum, bass, vocal and melodic events, phrase transitions, thematic returns, breakdowns, drops and lead time. Separate offline lookahead from live causal predictions. Test unfamiliar songs, timing drift, missing stems and false drops. Show confidence and an editable fallback.
- [ ] Give lighting, video, motion and simulated effects a shared musical timeline. Explain each proposal in terms of audible events and available equipment. Let a director revise a whole act, a phrase, an individual gesture or one cell. Preserve protected decisions and specialist boundaries in every revision.
- [ ] Learn artistic preferences across projects only with operator control. Separate reusable preferences from show-specific decisions. Support inspection, correction, export, reset and an unpersonalized comparison. Test isolation between artists and verify that repeated regeneration respects corrections.
- [ ] Evaluate on held-out professional concert and theatre references with documented rights. Compare cue timing, transition shape, musical accents, contrast, palette, movement, repetition, negative space, feasibility and blind human preference. Report misses, regressions and uncertainty. Separate camera edits and exposure changes from lighting events. Reuse frozen test material and publish the scoring method before comparing models.

Build on [music and rehearsal](music-and-rehearsal.md), [reference studies](reference-studio.md) and [equipment-aware scoring](equipment-and-score.md). Distinguish local model runs, real hosted responses, deterministic fixtures and unavailable services.

### High · Devices, console control and resilient playback

- [ ] Reconcile persistent equipment identities, continuous RDM/RDMnet inventory, feedback, sensors and connection health against the planned patch. Exercise offline, stale, duplicate, replaced and readdressed devices. Require a reviewed patch change before adopting a discovery result.
- [ ] Implement bidirectional control surfaces with selection feedback, parameter capture, editable gestures and feedback-loop prevention. Use shared OSC decoding and configurable mappings for Eos and grandMA3. Verify executor, sequence and selection state after reconnect.
- [ ] Qualify native MA-Net3 and Eos membership separately. Require supported access and evidence from each console. Record unavailable interfaces and what OSC or exchange files can actually reproduce.
- [ ] **[Independent-host redundancy](unified-production-progress.md#independent-host-redundancy)** — Verify timing, synchronization, single output ownership, standby takeover and recovery across independent hosts and physical gateways. Exercise stale cues, network partitions, shared bridge or clock loss, late packets and revoked network permissions. Record maximum gap, duplicate output, lost frames, recovery time and operator actions. Never auto-rearm after permission loss.

Consult [ETC RDMnet](https://github.com/ETCLabs/RDMnet), [ETC lighthack](https://github.com/ETCLabs/lighthack) and [grandMA3 OSC](https://help.malighting.com/grandMA3/2.5/HTML/remote_inputs_osc.html). Start with [discovery](rig-discovery.md), [equipment qualification](equipment-qualification.md), [console feedback](console-session.md) and [standby](automatic-standby.md).

### Native project qualification

Use working copies. For each application, save a populated native project, close it, reopen it in its originating editor, play or inspect it, change one feature through Studio and another in the editor, return it and compare both edits and all untouched content. Exercise missing media, unavailable dependencies and an incompatible version. Save evidence by application version and direction.

| Application | Recorded evidence | Required qualification |
| --- | --- | --- |
| grandMA3 onPC | Six direct label edits survived a populated sequence reload. A spare-slot import changed 2,945 phaser records, including in an unedited control | Populated backups with fixture values, phasers, presets, tracked sequences, executors, linked timecode and measured playback |
| ETC Eos and Augment3d | Concert mount change survived an offline 3.3.11.29 reload with cue 9 recalled at 37. Database migration detected | Broader native reloads, full cue programming, patch, tracking, palettes, focus, geometry and visual playback |
| Vectorworks Spotlight | Reopened an edited VWX in Spotlight, then independently checked the returned MVR for a uniform 400-fixture move | General VWX editing, hierarchy and symbol preservation, mixed revisions and independent reloads across versions |
| TouchDesigner | Archive rebuild and graph inspection | Editor reload and cooking, graph edits, expressions, paths, media and playback across representative complex projects |
| REAPER | Version 7.86 passed muted Nightfall playback with 183 PCM windows and a three-track arrangement with relinked media, tempo points, sends and regions | Multiple takes, automation, plug-ins, MIDI, unusual media, third-party projects and external synchronization |
| Ableton Live, QLC+ and xLights | Studio revisions and file comparisons with public examples and synthetic failure cases | Native open, save, close and reopen on each supported version. Verify media, device, fixture and effect behavior against unedited controls |

Keep existing Resolume and Max return checks green. Report direct native editing, vendor-assisted workflows, exchange-only paths and read-only preservation separately. Record precise limitations when a vendor interface, license, installed application, private corpus or device is unavailable. See [native projects](native-projects.md) and [REAPER exchange](reaper-exchange.md).

## Definition of done

- [ ] Audit current behavior before changing it. Retain verified functionality. Commit small, independently tested changes and keep this checklist synchronized with evidence.
- [ ] Rehearse all three production sizes with real operator controls. Include a first-time designer and an experienced programmer in usability evaluation. Check low-level corrections, visual comparison, keyboard access, undo and error recovery.
- [ ] Maintain evidence for each requirement with the commit, application or hardware version, sanitized fixture or project identifier, input, expected result, observed result, tolerance, failure cases and reproduction instructions. Separate software simulation, independent file reading, native reload, loopback, physical bench and venue qualification.
- [ ] Preserve simulation, specialist review, geometric warnings and handoff for lasers and pyrotechnics. **Physical emission stays disabled.** Simulated clearance cannot establish audience safety.
- [ ] Run regression tests and the [touring laboratory](touring-lab.md). Review unresolved items against [production readiness](production-readiness.md). A blocked requirement stays open until evidence establishes completion or the owner explicitly revises scope.

Suggested first proof is one protected human edit that survives an AI rescore, a truss revision and a fixture substitution on the same timeline. Follow it from the editor to the output bytes, compare both versions side by side and reverse the change with one undo.
