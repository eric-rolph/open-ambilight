# What reaches a fixture?

[Review Nightfall laser cues](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage) · [Check its patch](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage&tab=patch) · [Compare protocols](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage&tab=protocols)

Open the project menu and select **Live prep → Control coverage**. **Save report** writes a human-readable brief for the lighting designer, programmer and laser specialist. It describes the open project and software capabilities. It cannot verify wiring, measure exposure, approve a design or trigger a device.

In the supplied Red Rocks Nightfall score, 8 laser clips request up to 5 simultaneous virtual sources. The separate [touring patch](nightfall-touring.md) has 192 moving heads, 48 RGBW bars and 160 logical decoder segments. It occupies 40,440 slots across 101 universes in Extended mode. The [generic reference](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=generic) uses 29,184 slots across 58 universes. Changing a projected fan on screen adds no laser addresses. Changing an ordinary lighting layer in the same edit can still change fixture output.

## Specialist FX

[Open the Nightfall review](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage&tab=specialists). **Specialist FX** sorts simulated effects by timecode and links each row to its editable clip. Filter for lasers, pyro previews (flame, sparks and fireworks) or other FX. An overlap counts other visible simulations during the same time window. It gives no physical safety information.

Assign an owner and capture creative alternatives. **Discussed** requires both fields and has no approval or playback effect. **Omit from brief** suppresses the clip detail only in the human-readable discussion export. Change or mute a preview in the effects editor. Use **Audience review** for occupied areas and evidence references.

**Save notes** keeps the notes separately from the player. Share them with the exact saved Studio project. Loading the notes checks the project and audience review revision first. Any design change, including site, patch or timing edits, can require a new review. The notes contain names and comments, so inspect them before sharing. A browser refresh clears the temporary notes. The briefing has no automatic import or output path.

For parallel review, select **Laser**, **Pyro** or **Other FX** and save that team's notes. **Merge notes** previews an incoming file against the active filter across all pages. **All** considers every team. Empty, unchanged and out-of-scope entries leave existing notes alone. Choose **Keep local** or **Use incoming** for every conflict. Each choice preserves a complete owner, status and note together. **Apply merge** adds the new notes and selected changes in one operation. **Cancel** leaves the draft unchanged. Use **Save notes** for the combined file. **Load notes** still replaces the entire review after confirmation.

## What designers actually bring

| Production | Documented arrangement | Design lesson |
| --- | --- | --- |
| [Cloonee at Red Rocks, 2026](https://www.laserlightcompany.com/red-rocks-comes-alive-with-cloonee-lasers-and-the-hellbent-showcase/) | The laser supplier reports eight KVANT Atom 42 W projectors. | Contrast tight looks near the performers with wide aerial compositions. The account does not identify a control platform. |
| [Martin Garrix at Red Rocks, 2025](https://brownnote.com/martin-garrix-at-red-rocks/) | The production team credits Laser Image and describes live cue stacks without timecode. | Rehearse hand cues and alternate endings as well as fixed timelines. |
| [Opiuo at Red Rocks, 2023](https://iedm.com/blogs/onblast-edm-blog/interview-opiuo-takes-us-behind-the-curtain-of-his-red-rocks-performance-and-live-album-opiuo-the-opulent-orchestra) | The artist describes musical MIDI events reaching a separate laser computer at front of house. | A musical event can be a better cue than predicting the next beat from mixed audio. |
| [Coachella, 2025](https://pangolin.com/blogs/news/coachella-2025-quasar-sahara-and-yuma-stages) | Polar Productions used BEYOND and FB4 on the systems described by Pangolin. Six Atoms formed a circle at Quasar. Other stages used BeamBrush and Clubmax units, some equipped with PASS. | A horizontal row cannot describe a complete circular rig. Stored projector positions and independent groups matter. |
| [St. Pauls High School community event](https://www.laserlightcompany.com/halloween-gets-a-laser-powered-twist-at-st-pauls-high-school/) | The supplier identifies a laser technician performing live. | A smaller venue can still need a separate operator and review. |

These are event reports. A [local supplier's equipment inventory](https://brownnote.com/pangolin-kvant-laser-investment) does not establish permanent Red Rocks equipment. Confirm the current house plot and specialist responsibilities during the advance.

## Creative control and projection

**Studio rehearsal.** Open a row in Laser cues to edit that clip. The [FX editor](effects-timeline.md) supports eight procedural shapes, four beat phrases, 1–32 virtual sources per clip, 3–24 stylized rays per source, color, spread, opening, incline, speed, spectrum, volume, intensity, fades and row placement. The [WebGL allocator](../src/studio/gpu/fx.ts) redistributes banks above 48 simultaneous sources. The report flags those intervals before master or blackout, including fades and excluding muted or zero-level clips. Counts measure drawing demand. They cannot tell you how many physical projectors to rent.

**Commercial playback.** A lighting desk can request stored content or playback parameters from a specialist server. A laser operator can also play live or follow timecode. [BEYOND server mode](https://wiki.pangolin.com/doku.php?id=beyond%3Admx_server), [FB4 modes](https://wiki.pangolin.com/doku.php?id=hardware%3Afb4%3Aquickstart) and [BEYOND projection zones](https://wiki.pangolin.com/doku.php?id=beyond%3Aprojection_zones-new) separate the desk, content, routing, geometric correction and projector. Hardware and firmware determine which interfaces exist. [MadLaser](https://madmapper.com/extensions/madlaser) also supports vector paths, SVG and image-derived graphics.

**Different interfaces serve different jobs.** Art-Net and sACN transport channel levels. They do not define a vendor's cue library. The [ILDA standards](https://www.ilda.com/technical.htm) distinguish image files, an analog projector interface and [IDN digital networks](https://www.ilda.com/idn.htm). A DAC translates digital data into signals for a projector. Studio can exchange [ILDA frames and schematic artwork](ilda.md) and read [IDN-Hello identity and service maps](idn-monitor.md). It cannot stream a show to a projector. It has no native BEYOND, FB4 or Lasergraph DSP session, scanner dynamics, beam-width calibration or projector-specific zone data. The [visual clock](effects-timeline.md#edit-the-performance) keeps advancing during a manual cue hold if show time continues. A laser specialist must build and review the real performance separately.

## Audience safety in the United States

Open [Audience review](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=audience) to inspect uphill seating, the mix area and additional occupied volumes per clip. The [specialist handoff](audience-review.md) records evidence references and identifies changes to the production.

**Never use the crowd view, beam opacity, model recommendations or a successful address check to decide that a laser effect is safe.** The Red Rocks audience rises above the deck. A sightline from the mix position says little about an upper row. Standing spectators, crew platforms, cameras, reflective surfaces and changed scenery can alter exposure. Reassess changes with the responsible laser safety specialist.

- **Responsibility and permissions.** For Class IIIb and IV shows the [FDA describes the required reports, variance and approval letter](https://www.fda.gov/radiation-emitting-products/home-business-and-entertainment-products/laser-light-shows). Verify that the producer's actual approval covers the proposed effects. A certified projector alone is insufficient.
- **Keep hazardous beams away from people.** Plan non-audience effects as the default. A beam visible through haze does not imply audience scanning. Direct and reflected exposure both matter. Audience scanning requires specific review under the applicable approval, qualified assessment of exposure limits and actual measurements. See the [FDA clarification](https://www.fda.gov/media/76011/download#page=62) and [ILDA guidance](https://www.ilda.com/audiencescanningsafety.htm).
- **Independent protections.** Physical masking and termination, controlled access, projector interlocks, emission cutoffs, scan-failure protection, a dedicated emergency stop and an attentive trained operator address different hazards. Exact requirements depend on the installation and approvals. Even the [PASS manufacturer](https://wiki.pangolin.com/doku.php?id=safety%3Apass) describes the limits of relying on a single component. An ordinary lighting blackout, a lost network connection or a software mask cannot substitute for these protections.
- **Outdoor airspace.** The [archived Red Rocks guide, p. 18](https://d36mrdjqgt2aup.cloudfront.net/wp-content/uploads/2019/11/Red-Rocks-Venue-Guide-2019.pdf#page=18) called for prior FAA review. Confirm the [current venue terms](https://www.redrocksonline.com/venue-guide/), local requirements and [FAA process for operations that may affect aircraft](https://www.faa.gov/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentID/1040741). Airspace review and FDA authorization are separate.

**Output boundary.** Laser FX generate no hardware stream. The [ordinary encoder](../src/studio/patch.ts) still sends every slot of each occupied universe, including zeros. A generic profile can be mislabeled or reach the wrong equipment. Use dedicated lighting destinations and keep hazardous effects physically and logically separate. [Manual atmosphere](manual-atmosphere.md) is a distinct operator-controlled path.

## Lighting protocol audit

| Function | Available | Material gaps |
| --- | --- | --- |
| [Addressed lighting](dmx-transport.md) | ArtDmx unicast and directed ArtSync, sACN IPv4 unicast and multicast with source priority, universe announcements, sync, [paired timeline takeover](automatic-standby.md) and [manual standby](independent-player.md#manual-standby-on-a-second-computer). [Preview](console-input.md) accepts merged levels, including per-address priority. [DMX USB Pro 70304](dmx-usb-pro.md) supports a single universe in either direction on a dedicated adapter. | Other USB drivers, per-address priority output, IPv6, automatic gateway failover and physical cross-host qualification. |
| [Inventory](rig-discovery.md) | ArtPoll, cached ArtTod replies, ArtRdm GETs, RDMnet broker, RPT client, endpoint and responder discovery, advertised service counters, [sensor watch](rig-discovery.md#sensor-watch) and [equipment worksheet comparison](equipment-qualification.md). [Single-fixture commissioning](rdm-management.md) supports label or address changes over ArtRdm and RDMnet. RDMnet address moves require an idle, unpatched physical output and a complete supported inventory. | Direct serial RDM, remote personality changes, indefinite multi-device telemetry and persistent broker management. |
| Fixture files | [Catalog modes](../src/studio/touring.ts), generic profiles, custom roles, [planning GDTF and OFL export, source downloads and MVR focus references](profile-exchange.md), [independent GDTF breaks](gdtf-breaks.md), [MVR exchange](production-exchange.md), [scenic transform revisions](mvr-interoperability.md) and multi-break revision on one mount. | Linked breaks, shared 3D housings, fresh multi-break assembly, arbitrary wheels, macros and complete optical models. |
| Show control | [MIDI notes, CC, directed MSC fades and MTC](midi-input.md), timed GO export, [LTC WAV and MTC track export, bidirectional chase and isolated clock tests](timecode-studio.md), [ArtTimeCode input](independent-player.md), [local console observer](console-session.md), [OSC feedback, read-only sequence comparison and PSN monitor](show-control.md) and [Follow OSC](follow-osc.md). | No tracking-to-motion automation in the monitor, physical clock guarantee, native MA-Net3 or Eos sessions or shared programming authority. |
| [Specialist review](#specialist-fx) | Laser and pyro rehearsal notes, [ILDA sequence review and range export](ilda.md), [IDN-Hello identification and service map](idn-monitor.md) and [read-only IDN-RT graphic preview with frame reassembly](idn-preview.md). | No outbound IDN-RT streaming, DAC, vendor session or physical projector control. |
| Strips and home lighting | [Strip conversion](../src/studio/strip.ts), WLED, DDP, Adalight, TPM2 and selected HID or home devices. | Strip output loses moving-head attributes. The bundled microcontroller firmware accepts RGB. Large WLED UDP frames above 367 RGBW pixels fold white into RGB. |

### Rehearse without equipment

Open [Nightfall → Protocols](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage&tab=protocols). **RDM practice** opens a fictional mixed rig. Use **Timecode Studio**, **Fixture profiles** and **Laser artwork** for file handoff. **Test clocks & cues** decodes the show's numbered GO events and two seconds of generated LTC, MTC and ArtTimeCode. At 23.976 or 29.97 non-drop, only LTC has a matching label among these implementations. Set the MSC device and optional list under **Show control**. The MIDI download contains executable cue messages. Keep it offline during review.

Use **Inspect inventory** for a discovery JSON report, an IDN-Hello report or an MVR archive. Choose **Universe routing** first and apply a reviewed plan to compare RDM start addresses, footprint lengths and product names to the current Art-Net patch. Review mode numbers separately. A matching start or name does not establish channel compatibility. MVR checks include absolute and dotted addresses and repeated starts. The inspection does not expand symbols, infer fixture footprints or alter the patch. **Save review** includes all records even when the display is filtered.

Run the following after installing project dependencies. The tests use simulated inputs and on-computer peers only.

```powershell
python scripts/check_transport.py --full --output nightfall-full.json
python scripts/show_control.py --check
python scripts/idn_monitor.py --check
python scripts/rig_discovery.py demo --output inventory.json
```

The [full synchronized rehearsal](rig-discovery.md#rehearse-synchronized-output-offline) checks each of 7,309 simulated player frames across both routes. The [browser exercise](../scripts/smoke_protocols.py) checks the UI and file handoffs in Chrome with Playwright. Synthetic traffic cannot establish venue timing, physical delivery or fixture response.

Check the [Art-Net packet definitions](https://art-net.org.uk/downloads/art-net.pdf#page=19), [ESTA control standards](https://tsp.esta.org/tsp/documents/published_docs.php), [grandMA3 network roles](https://help.malighting.com/grandMA3/2.5/HTML/network_design_protocols.html) and [Eos priority handling](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/03_Eos_System_Requirements_and_Setup/Eos_Networking_Overview/Network_Protocols/Control_Protocols.htm) when specifying a venue interface. File readers, gateways and native console sessions have different acceptance tests.

## Next verification priorities

1. Compare the supplied venue patch and exact fixture revisions against each active control. Flag unsupported attributes per cue, missing endpoints and changes to the show since the last review.
2. Give virtual projectors persistent identities, independent positions and groups, including rings and side towers. Compare rehearsal images and alternate manual GO sequences with the specialist's reference render. Preserve human edits when regenerating sections.
3. Prove lighting interoperability with recorded traffic and isolated test receivers. Exercise conflicts, dropped data, loss of clock and failover before requiring equipment tests. Keep AI changes in a reviewable draft.

The [laser isolation test](../src/studio/__tests__/laserIsolation.test.ts) compares pixel and addressed lighting bytes before and after assistant edits through blackout and recovery. The [browser exercise](../scripts/smoke_control_coverage.py) checks exports, clip selection and an overloaded rehearsal. Neither tests real projectors or establishes physical safety.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
