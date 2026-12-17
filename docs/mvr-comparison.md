# Review a returned MVR

Open the Studio show you sent. Press **/**, type **Compare MVR** and press Enter. Choose the returned file. The comparison runs locally against the current rig. It ignores the returned file’s private show data and does not replace the patch, enable hardware or send any output. No GDTF library or network connection is required.

1. When identities are unresolved, **Needs review** opens first. It lists possible matches, ambiguous, missing and unexpected fixtures, plus any rows with issues. A row with multiple issues appears once. Counts of rig changes cover confirmed UUID matches only. Switch to **All rows** for the entire inventory. A missing or unreadable profile still leaves names, identifiers, mode labels, DMX starts and usable positions available. A blank slot count means the footprint could not be established.
2. **Rig changes** excludes differences limited to numeric IDs, fixture ID labels, unit numbers and filenames of GDTFs with identical contents. See those under **IDs or filenames only**. Keep a copy of those identifiers for console programming. Use **DMX or footprint** and **Position or axes** to distinguish operational changes from renaming. Use **Mode or profile** for renamed links and changed planning profiles. Open **Identity & profile** on either side for identifiers and links.
3. Check **Manual candidates**, **Ambiguous**, **Missing** and **Unexpected** against the designer’s paperwork. The search box narrows the selected filter. Select **All rows** to search both inventories.
4. Export **CSV** for a spreadsheet or **JSON** for the complete record including world matrices, warnings and unrounded deltas. Each download contains all rows regardless of pagination or filtering. JSON preserves labels as read. CSV quotes fields and prefixes formula-like text with an apostrophe.

## Interpreting the report

- A unique fixture UUID is primary. Case differences are ignored. For independent DMX breaks the first keeps the fixture UUID and subsequent rows use the same derived identifiers as Studio’s importer. One physical mount can produce several rows.
- Fixture ID and numeric ID candidates require unique reciprocal evidence. Positive numeric labels ignore leading zeros. Exact names with surrounding whitespace removed are a last resort. A reused unit number, similar position or matching DMX address never establishes identity. Conflicts, duplicate UUIDs and candidates claiming an already matched fixture are withheld from pairing. An ambiguous item on each side counts as two separate rows.
- The **changed** count concerns UUID matches only. Loss of Numeric ID or a renamed profile link counts even when the measured placement and DMX starts agree. Issues are counted independently of changes.
- Coordinates use the [MVR world frame](https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md) in millimetres. Deltas are returned minus Studio. The comparison composes layer and group transforms, including the Studio floor datum. It flags displacement over 0.001 mm, the largest change in direction of any corresponding mount axis over 0.001 degrees, and axis length changes over 0.000001. Axis direction is a mount measurement, separate from programmed pan and tilt. Unknown attachment transforms remain unknown. Check the two coordinate origins if a whole rig appears to move together.
- Profile comparisons use current or recognized legacy Studio planning profiles. **Repacked** identifies a different ZIP with the same member names and byte-identical decompressed contents. The check verifies member lengths and CRCs and rejects duplicates. It has a separate 64 MiB expansion budget. A renamed profile can still have a different link. Studio does not retain arbitrary vendor GDTF binaries for this test. For recognized external models the report compares model, mode and footprint and keeps the vendor filename on the returned side.
- Duplicate starts are checked even without GDTFs. Overlap and universe-end checks require known slot widths. The comparison does not assess cues, scenery, power, network routes, individual channel semantics or real device behavior. Use the separate strict MVR import checks before deciding whether the returned file is suitable for the project.

The bounded scene reader accepts MVR version 1 archives up to 128 MiB, with up to 32 MiB of scene XML, 64 hierarchy levels and 8,192 patch rows per side. Malformed hierarchies are rejected. The embedded profile reader retains the importer's file and size limits. If the profile collection fails, the comparison continues with a warning. The browser worker stops after 60 seconds.

## Verify the returned scene against the sent MVR

In **File exchange → Native projects → Check a returned export**, choose the exact MVR sent for editing and select **Compare return**. Choose the MVR exported from the reopened drawing. This comparison uses the two archives directly. The separate **Compare** workflow above checks fixture rows against the current Studio show.

The headline counts refer to patch rows when the original has fixtures. For a scenery-only original they refer to supported scenic objects. Inspect **both differences and notes** before accepting a return.

- **Scene identity** uses the UUIDs of scene objects, trusses, supports and video screens. The check follows nested symbol definitions and compares their UUID chains, layer and parent groups, class, object type and name. Missing models, invalid transforms, broken references and cyclic symbols require review.
- **Geometry** uses the same GLB and 3DS readers as the import preview, before simplification. Studio composes transforms and matches world vertices within 0.001 mm. The triangle comparison permits reordering, welding identical vertices and cyclic index rotations. It counts repeated faces and catches changed connectivity even when the object bounds and vertex positions match. Ambiguous vertex matches require review. The comparison allows 12 MiB per embedded model, 24,000 triangles per decoded model and 240,000 expanded faces per archive.
- **Fixture settings** include the parent hierarchy, class, position reference, function label, pan and tilt inversion, shadow setting, mappings, protocols, connections and stored custom commands. No command is executed. Some native exports add default fields. The verifier reports recognized additions and dropped labels in the notes. Review commands and grouping in the drawing.
- **Vectorworks groups** can preserve a scenic object's UUID on an unnamed parent containing a single new scene object called `Geometry`. Studio checks the retained parent ID and transformed triangles. It reports the observed combination of a full winding reversal and double-sided rendering separately. Reversing single-sided faces or changing only some triangles is a difference.

Keep the original Studio show. Renamed or rewritten models still need a material and texture review. This check covers placed geometry and selected settings. It does not qualify native VWX editability, unused symbol libraries, embedded fixture body models outside the linked profile, projection rendering, photometry or physical rigging.

## Three-way CAD revision

1. Keep the exact **Export MVR** file you delivered. Save the current Studio show. In Preview, choose **Review CAD revision** at the bottom of the comparison to continue with the same file. Or press **/**, type **CAD revision** and open the returned MVR directly. This route only offers a programming-preserving merge. If no verified match is possible, the show stays unchanged. Use **Open file** separately for scenery or a different rig. The deck datum must agree.
2. Select **Compare original MVR** and open the delivered file. This is required for partial matches. A complete return can also be compared directly against Studio. A rejected original blocks approval until replaced or removed.
3. Review position, mount orientation, name, DMX address, plot focus and support independently. Each position is an XYZ vector. Identical results need no decision. Studio retains local-only edits and takes CAD-only edits in the selected fields. If both designers changed a field differently, use **Find unresolved edit** and choose **Keep Studio** or **Take CAD**. Excluding a row keeps its local drawing fields and declines its incoming mode.
4. Open **Preview impact** to compare the same main cue or independent playback step at the same time and camera angle. The list includes possible changes from masks, groups, tracked values, saved focuses, movement order and incoming fades from directly affected cues. A match indicates potential impact. For a main cue, choose **Cue start**, then **Play cue** or step forward by **25 ms**. Two isolated players use the same analysis and clock. Check the signal label to see which music source was available. The comparison includes fades, recorded takes and movement. Inspect the count of changed, added, released and reassigned DMX slots and the largest byte difference among shared addresses. The review sends no hardware output.

   Seeking initializes motion at the requested pose. To inspect travel, play forward from an earlier point. Large rigs can slow both timelines together. An independent playback step uses isolated recall over silence without a fade. Both plots show the brightest emitter and clip beam axes at venue bounds. They omit scenery occlusion, measured optics and real-world mounting corrections.
5. By default, saved programming stays intact. **Preserve deck hits** optionally recalculates saved pan and tilt anchors for ordinary overhead movers whose old beam intersects the deck in bounds. It skips locked or operator-protected focuses, tracked pan or tilt, marks, changed orientations, unsupported mounts and unreachable targets. Inspect the skipped count and review moving paths separately. The option leaves movement curves, masks, targets and tracking instructions untouched. An automatically corrected focus retains its prior protection policy. A focus explicitly released for adjustment remains eligible on the next revision.
6. Apply the reviewed revision once. A partial DMX swap that creates an overlap blocks approval. Readdressed fixtures remain disabled. One undo restores the prior show. The source drawing remains unchanged. Use the [MVR exchange workflow](mvr-interoperability.md) to send back an updated copy. A native VWX drawing still requires its originating editor.

### See the same moment from both rigs

[Try the Nightfall exercise](https://eric-rolph.github.io/open-ambilight/?show=strip&panel=cadPractice) or use **Tools → Stage comparison practice** from your own show. It runs a separate 400-fixture example. The checkbox moves 24 lights down 3 m on the right, leaving their truss in place. Uncheck it to restore their positions at the current cue time. **Practice files** saves the Studio example, both MVR files and instructions for repeating the comparison in the editor. The drawings are synthetic. The ZIP omits audio.

1. With a resolved return, choose **Preview in 3D** above the list of edits. You can also open **Preview impact** or **Check support transfer** and switch from **Plot** to **3D stage**. If the two GPU views cannot start, keep working on the plots. Select **3D stage** again to retry.
2. Choose a cue and **Cue start**. **Design aim** shows the creative simulation, including audience sweeps. **DMX aim** shows the simulated motor targets before rounding to channel values. The choice follows the saved preview setting on entry. Switching views changes both images without seeking, moving the motors, rewriting cues or changing the DMX comparison. The PNG identifies the selected aim. Try **Side by side** or **Split view**. Drag across the picture or focus the slider and use the arrow keys. Both sides share one clock, camera, haze setting and brightness reference. On the amphitheatre plot try **Choose a seat**, change eye height or use **Full bowl**. The audience model is approximate.
3. Open **Inspect mounts**. The gold and aqua rings locate the selected fixture in each image. The values are millimetres along the support’s local X, Y and Z axes from its centre. For an unrotated support those axes run right, up and upstage. If the support changes, read each set of coordinates in its own frame. A fixture can stay in the same world position with identical DMX bytes and follow a different truss on the next move. To check another mount, clear any selected channel or change the highlighted fixture.
4. Pause and select **Save pair**. The PNG includes both stages even in Split view, along with cue time, camera, source and any selected channel or mount. For raw output, use **Inspect DMX channels** and its CSV. Return to the edit list to include or exclude a change. Only **Apply revision** or **Apply production** commits to the current show.

The WebGL 2 comparison fixes both images at 640 × 400. A 25 ms step advances the simulated clock. Playback speed depends on the computer. The preview uses Studio’s fixture and scenery models with approximate occlusion and shadows. It excludes external video, live inputs and the live mixer. **Demo wall** is an optional preview of the built-in wall on compatible demo rigs. Matrix programming and differences in the fixtures’ pixel data take priority. Changing the preview leaves the DMX comparison intact. Check actual mounting, loads, lighting, audience clearance and equipment separately.

### Trace a channel through the revision

1. Open **Preview impact**. Pick a main cue. **Loop** repeats the whole cue. For a passage, move to the first frame and select **Set in**, then go to the first frame to exclude and select **Set out**. Either mark enables looping. Allow at least 25 ms between marks. Start early enough to see the approach to a move. Each return to the in point seeks both players and resets their movement history. Changing cues clears the marks.
2. Expand **Inspect DMX channels** to pause both players. **All differences** includes added and released addresses, changes of ownership, local slot or declared mapping and changed bytes. **Value changed** compares shared addresses only. Choose **All patched channels** to inspect a value that stayed the same. **Unassigned** means that side had no channel at the address. A muted fixture still owns its slots.
3. Search by universe (`U26`), exact address (`U26.086`), fixture row (`#321`), name, ID or function. In Nightfall, `U1.035` is a fixed gobo and `U26.086` is the red emitter on cell 20. Press Down Arrow and Enter or select a row. Each plot highlights its own fixture. Verified coarse and fine pairs show a combined 16-bit value. **+25 ms** updates the selected address if it still matches the filter.
4. Read the stored source on each side. A preset, tracked move, release, layer or patch setting can explain the programming. A live override may still change the output. The displayed values are virtual encoder bytes. An isolated playback step has no music, fade or competing playback. A multiply step displays its filter color over the empty stage. The comparison cannot qualify a physical device.
5. **Export CSV** includes every matching row at the paused frame, across all pages. It identifies cue or step, time, proposed simulation state, fixture IDs, slots, modes and bytes. Missing sides are blank. Narrow filters for exports above 100,000 rows. The channel selection, filters and loop marks stay out of the show and saved review.

Run `python scripts/smoke_cad_channels.py http://127.0.0.1:5264/` against a local preview to rehearse with a generated venue return and verify cancellation.

### Follow a fixture between supports

**Compare a returned MVR** lists a public support change even if the fixture did not move. Filter by **Support changes** or search for a support UUID. The JSON report includes the ownership evidence. Continue to **CAD revision** to make a decision.

- Choose **Trace support** to see the fixture and both support centers. The dashed violet line points to the Studio support and the solid gold line points to the CAD support. These lines show ownership only. They do not represent rigging, cables or beam paths.
- **Support** starts off. Select it to include verified changes. If the original has no support evidence, choose **Keep Studio** or **Take CAD** for each included change. A conflicting local edit also requires a decision. Excluding a fixture keeps its Studio link. Support and position are separate choices. Linking alone keeps world coordinates and makes the fixture follow future moves of that set piece.
- Studio checks the nearest enclosing truss or scene object by persistent ID. It skips grouping folders. A name match, missing parent, duplicate ID or unfamiliar support cannot authorize a change. A flattened external drawing never unlinks a fixture. A fresh Studio delivery with an explicit empty assignment can propose a release.
- This works with supports already in Studio. Review new scenery separately. Keep a Studio show and export a fresh MVR after a support change. Studio's public lighting layer is flat. Studio records its own support links in the delivery metadata and checks the plot, scene, mesh content and fixture assignments before using it. Other apps may strip that data. A revision ID checks consistency and cannot verify the sender.

### Open the complete plot as a new rig

In **Open file → Rig + scenery**, leave **Keep current set pieces** off to load the new rig and its own scenery together. Studio restores ordered links from an intact Studio export. When the file has public nested fixtures instead, **Link fixtures to enclosing supports** is optional. Check the counts for restored and unresolved links before applying. Only selected, uniquely identified supports qualify. Appending scenery keeps the current links. New portable exports retain the public UUIDs of imported scenic meshes.

This option replaces the patch. Use **CAD revision** to protect an existing production and **Export show** to keep cues, local set objects and Studio-specific programming.

### Find a change during rehearsal

In **Preview impact**, **Rig changes** shows the number of cues and playback steps with each kind of dependency. Choose **Layer**, **Movement**, **Stagger** or **Pixels** and use **Next match**. Expand an entry to highlight one fixture. A removed fixture appears only on the Studio side. The ordinary cue selector remains available.

The comparison keeps the original score fixed to isolate the effect of the rig. A muted addition can still affect spacing, automatic zoom, fade order or the boundaries of a pixel surface. Results describe dependencies before final mixing. The paired previews show the chosen score and simulated output. Check the channel differences at several moments. Live console overrides and physical optics require separate verification.

## Verify the original drawing

New Studio exports include a content identifier for the delivered lighting plot. When a modified return retains that identifier, Studio compares it to the original you selected, including fixture UUIDs, world transforms, names, DMX addresses, mode and file references, assigned focus points and deck datum. An older drawing with the same patch can fail this check. Choose the actual delivered file.

If the editor removed the marker, the drawing predates this feature or the return is itself a fresh export, Studio reports unconfirmed file history. Verify the common version with your collaborators. The identifier cannot authenticate a sender or establish scenery ancestry. Studio checks the linked GDTF files independently.

## Match a partial fixture return

- **Same ID and verified profile** keeps the local ID used in groups, tracking, presets and cue references. Nested group and truss transforms are composed before comparison. The listed hierarchy explains a mount's position. The CAD revision applies fixture world poses and retains existing Studio scenery. It does not rebuild the source parent tree.
- **New ID** requires an explicit choice. Match to one available verified Studio fixture to preserve its programming, add a separate fixture or set the incoming row aside. Names, addresses and positions alone never select a row. One local unit cannot accept two incoming units.
- **Add new fixture · muted** requires a verified local profile in the same mode. Choose the template for the group and profile. Studio uses the incoming UUID, pose, address, name and plot target. A Studio set piece can carry the new fixture at its current placement. Check circuit, calibration, mounting and load separately. No cue assignments are copied, but group effects can include the new unit. **Preview impact** can simulate it without enabling it on Apply.
- **Changed mode** offers a compatible factory mode only after validating the embedded profile. Choose the matching fixture and review **From drawing**. If the expanded footprint overlaps another fixture or crosses the universe boundary, check **DMX address** and review the returned address. The final patch must be valid. A replacement stays muted.
- **Unmatched in Studio** lists local fixtures and their stored references. Keep a programmed unit or pair a replacement. Removal is available for a missing unit with no stored dependency other than its hang. **Remove and detach** clears that attachment. If the original reveals local edits, review the listed fields before agreeing to discard them. Confirm which remaining units stay. Skipping an incoming row alone never removes a local unit.
- **Compare MVR** opens a read-only inventory over the editor and pauses the cue preview. **Back to review** or Escape restores the current work, including pending equipment choices. The inventory compares the original Studio patch with the incoming drawing. **Preview impact** compares your actual proposal.
- **Save match report** exports a human-readable inventory of decisions, outstanding choices, local changes and references. Changing a pairing resets the equipment proposal and affected field choices.

### Pause a review and resume later

Choose **Save CAD review** to download a small JSON file. Keep the Studio show, incoming MVR and any original MVR separately. Reopen the same show, choose **CAD revision**, load the return and reselect the original if you used one. Choose **Resume review** and open the JSON. Studio checks the show and resolved drawings before restoring matches, support links, exclusions, removals and drawing choices. A rejected file leaves the draft in place.

When you stage a manual fixture mode or score, **Include equipment and score** appears. Leave it checked to save mode choices, section boundaries, authorship, pins, LED requests and individually held cues. Fixture and cue IDs are included. Keep this file with the matching production. It contains no audio, model brief, output settings or approval. The checksums detect accidental changes and do not authenticate the sender.

Uncheck the option for a drawing-only file. Use this to pause work while a conflict, patch error or removal still needs attention. Existing drawing-only reviews remain supported. If a different draft is open, choose **Keep current draft** or **Replace current draft** after verification. A changed score analysis or incompatible profile can block a production review.

After recovery, choose **Review equipment and score**, check the proposed modes and held looks, then **Prepare revision** again. Approve removals separately. Audition settings reset and the model is not called again. Changing from a custom score to a single style asks before clearing pins and LED requests. Cancel keeps the existing preview.

**Plot focus** is off initially. It controls MVR drawing targets separately from programmed pan, tilt and the fixture's local role. The plot marks original targets in violet and proposed targets in gold. All references to one target UUID must agree. To move just one reference, assign a distinct target in the drawing first. After a partial match, target change or mode replacement, use a fresh **Export MVR**. Keep the source archive for third-party data and hierarchy.

## Will a replacement keep my cues?

In **Match fixtures**, choose **Inspect programming** beside a changed fixture. Studio offers this comparison when the returned UUID identifies a local fixture and the embedded profile matches a known factory planning archive. The comparison uses the Studio start address and shows the drawing address separately. Reading a report leaves the match undecided. If a product cannot reproduce the show, choose **Keep Studio · skip this unit** and confirm the unmatched Studio fixture, or correct the drawing.

To compare other options, use **Adapt equipment and score → Compare modes → Inspect**. Each row describes a stored instruction. Filter by **Protected**, search for a pattern name or control, and follow the span from its first cue through the last cue that uses it. Each playback has its own cue order. **Save report** exports all rows, even when the list is filtered.

- **Blocked** means a required control, value or mapping cannot be carried over. Patch conflicts and incompatible equipment can also block a mode with no lost instructions.
- **Lower precision** flags a control that will have fewer positions. Rehearse slow movements and fades.
- **Review** calls for a visual check, for instance when color mixing changes.
- **Preserved** means a programming mapping exists. Check live overrides, timing, measured travel and optics separately.

On the Nightfall rehearsal, replacing the first profile with a wash leaves no wheel for *Smoke rings*. Inspect the 42-channel mode on the original product instead. **Add replacement** stages the choice. After **Prepare revision**, go to **Preview impact** and enable **Rehearse replacement fixtures virtually**. [Inspect DMX channels](#trace-a-channel-through-the-revision) shows the pattern for cue 1 moving from U1.035 to U1.024 with the same value of 24. The fixture is muted on application even after virtual rehearsal.

## Move an effect to another fixture

When a profile is replaced by a wash, you can use the wash for color and let a nearby profile project the pattern. A new position changes where the beam lands. Check focus and the shape of the look in rehearsal.

1. In **Match fixtures**, select **Keep Studio · skip this unit** for the incompatible head. Confirm keeping the unmatched Studio fixture. After resolving the other rows, **Adapt on Studio mount** tries the incoming factory mode at the retained position and address. To try a mode independently, use **Compare modes → Inspect → Adapt programming**.
2. Assign each affected passage. **Suggest nearest** fills unpinned assignments by mount distance. **Alternate fixtures** trades repeated passages between nearby compatible heads. Choosing a destination yourself pins it. Click **Pin** to keep a suggestion or **Pinned** to let Studio reconsider it. The menu shows the fixture's start address. The line below shows the specific mapped control, such as a gobo selector. A release travels with the pattern. **Edit transfer** lets you change one passage without accepting a new score.
3. Expand the shared settings and review every limitation. Other heads keep their layer programming. The replacement preview omits unsupported controls and limits zoom to its modeled range. Check travel, color, beam, mounting and power separately. Studio retains the existing electrical worksheet values.
4. **Stage replacement**, optionally change the score, then **Prepare revision**. In **Preview impact**, rehearse virtually and inspect the new control's address on both sides of each release. **Apply production** mutes the changed and receiving heads. One undo restores the previous show.
5. **Save CAD review** includes editable assignments with the production choices. To resume, use the same show, returned drawing and original. Studio regenerates the transfer and requires fresh preparation. A review cannot arm output.

This path requires eligible single-cell factory modes. It stops if an unsupported shared layer setting is protected or no free compatible receiver exists. Check scoped timing, playback ownership, marks, recipes, calibration and accessories before changing those relationships.

Run `python scripts/smoke_cad_adapt.py http://127.0.0.1:5264/ --evidence path/to/folder` against a local preview to reproduce the Nightfall test. It saves the practice show, original and modified MVRs, editable review, muted result, channel exports and comparison captures. All output remains virtual.

### Check the beam on the deck

Copying a pattern across the rig can move it off a performer. After **Prepare revision**, select **Compare beam positions**. This turns on virtual replacements and DMX aim at the first transferred optical cue. **Cue start** resets both views to the same instant. Select a fixture pair and use **Zoom to beams** for a closer look. Clear a pinned DMX channel to highlight the pair in the stage views.

The violet ring marks the original axis, the mint diamond marks the receiver and the outlines estimate the cones on the deck. The distance compares axes. The Ø reading measures beam diameter perpendicular to the axis. Oblique projections can be wider on the floor. A match can still have a different spread, pattern, edge, obstruction or brightness.

1. Pause at the moment you want to preserve. Select **Match original**, drag on the plan or enter X and depth in metres from the front left of the full deck.
2. Leave **Beam Ø** empty to keep the programmed optics. **Match width** copies the original diameter at the paused instant. Enter a different diameter to try another look. The dashed gold outline previews a reachable spread. Studio uses the fixture's aperture, throw and zoom steps, and any applicable measured field samples. A lens with gaps in its calibration can leave part of the range unavailable.
3. Check the proposed motor angles. **Hold for this cue** fixes the receiving position for the entire main cue, including after a rescore. Watch the incoming fade and check the next cue, where normal tracking resumes. A single point cannot follow a moving subject.
4. A width hold also fixes zoom and holds the receiver's supported iris and frost at their cue-entry values. **Follow cue** followed by **Update target** removes just the width hold. To change the mark, move it and select **Update target**. **Release target** removes this correction. Moving a spare in **Edit transfer** recalculates its angles from the saved coordinates. To reassign its cues, first release the targets.
5. **Save CAD review** writes version 5 for position targets and version 6 for plans with a diameter. Restore it against the same show and drawings and prepare again. Crew sheets and equipment requests include targets for the extra fixture. **Apply production** commits the revision with changed and receiving heads muted. Undo restores the previous show.

**Direct with AI** previews a suggestion for the selected pair. Try “Move 25 cm upstage from the original center and match its diameter.” The local launcher can call the selected model. On the web, copy the prompt to your preferred model, paste its JSON response and select **Preview reply**. The prompt includes the brief, deck size, width availability and two beam targets. A diameter of zero in a model reply means follow the cue. Verify the numbers before holding. The existing review stays intact until then.

Run `python scripts/smoke_beam_direction.py path/to/folder/tour` using the evidence folder generated below. It starts a loopback server for the built app and simulates a successful suggestion, a late reply, invalid handoffs and a manual adjustment. Add `--local-model` for the first suggestion to use the configured LM Studio model.

A point requires a single lit axis directed at the deck from each fixture, an eligible level overhead receiver and free position controls. Playback steps are read-only here. The preview uses simulated motor angles before DMX rounding. Verify focus and movement on site.

### Find a blocked mark

A red × means the beam center meets authored scenery before reaching the intended floor mark. The coordinates, distance and diameter still refer to the projected deck position. A blocked center prevents a new deck hold, including a suggestion from a model. This applies to the floor-target tool. You can still aim at a set piece in the regular programmer.

1. Read the obstacle name and height. Select **Find nearby mark** to look for a reachable alternative. Studio tests 24 directions at 10 cm intervals out to 2 m and checks the requested diameter if supplied. The result stays editable.
2. Select **Scan whole cue** to rehearse the current transfer from cue entry. A draft is excluded until you choose **Hold for this cue**. The scan runs independently of the paused frame. Stop it at any time.
3. Compare the original and receiver tracks. Red marks blocked centers. Amber means some cone samples hit scenery. Purple flags different lit states. Mint indicates a pair of unblocked deck centers. Gray indicates no comparable pair. Intervals combine frames and prioritize blocks.
4. Click an interval or use the arrow keys to review it. The event button jumps to the first block when present. Each jump reconstructs movement from cue entry. Use **Save report** for a JSON record including event times, object names, missing geometry, center distance, diameter and RGB drive differences. Changing the target invalidates the old scan when you hold it.

The scan checks the segment from the modeled lens to the mark against authored triangles, then tests up to 64 points inside the projected ellipse on the deck. It excludes the segment endpoints and treats the set surfaces as opaque. Outer samples ignore gobo holes, framing and intensity. Gaps between samples, unmodeled obstacles and other times can still matter. The 3D preview has a smaller shadow budget of six axis-aligned solids plus six oriented or stepped solids. Neither view measures light levels or qualifies equipment or audience safety.

Run `python scripts/smoke_scenic_beam.py http://127.0.0.1:5264/ --evidence path/to/folder` against a local build to repeat the riser and camera dolly comparison. It generates both rehearsal rigs and reads the exported channel values independently.

Run `python scripts/smoke_cad_aim.py http://127.0.0.1:5264/ --evidence path/to/folder` against a local build. It reconstructs the opening position and beam diameter from the exported pan, tilt, zoom, iris and frost values, checks a later frame and compares cue 2 against the version without a width hold.

### Follow a moving mark

A replacement can match the opening mark and miss the next beat. Use **Scan whole cue** on a main cue, then **Largest gap** to see the worst separation of two unobstructed centers. The purple graph shows the maximum separation per interval. The amber tracks above it show partial shadowing, which can occur even when the centers match.

1. Choose **Follow original motion** to draft a path on the receiving head. The original needs a single lit center on the deck throughout the cue. The solver checks both drawings for missing scenery, solves the receiving pan and tilt, and tests angle limits, movement rates and sampled obstructions. It fits up to 128 marks to the original 40 Hz samples within a 20 mm target. That figure describes the fit before motor response.
2. Select a gold dot or a numbered mark. Drag on the deck, enter metres, insert a midpoint, change its time or delete a mark. Keep the first at zero. **Show frame** replays up to the nearest motor tick. **Direct mark with AI** previews a proposed position for just the selected mark. With only a position path, the width field sets one opening zoom. The projected diameter can still change as the head moves.
3. **Use single mark** replaces the draft with the selected position. Rewinding and scrubbing retain your draft. Switching a cue, fixture pair or production can discard it. Scans and exports include only held changes.
4. Choose **Hold motion for this cue**, then **Scan whole cue** again. Review the measured maximum, mean, shadows and width separately. **Frame path** brings the gold marks back. **Release target** removes the correction. Apply the production only after reviewing the proposed changes.
5. Save the CAD review to keep editable deck positions and times. Version 7 stores the path in metres and seconds from GO. The crew sheet and version 2 equipment request include these marks. The show stores protected, cue-only pan and tilt keyframes. Tracking resumes in the next cue. Independent playback steps do not accept these timed moves.

This is a virtual focus rehearsal. It cannot establish clearance, predict every intervening ray or replace a physical focus check.

### Follow the width as well as the center

Select **Scan whole cue** in a main-cue motor rehearsal. The teal graph shows absolute differences in beam diameter, measured across the axis. The purple graph shows center separation. Each has its own vertical scale. Click either graph to see the largest difference in that interval, or use **Largest width gap** for the worst comparable frame. Missing pairs leave a gap. A shadow warning can coexist with a good match. In **Zoom to beams**, a pink line marks the deck edge. The area beyond it shows the extrapolated footprint on the same flat plane. Dragging stays within the deck. For an extreme grazing beam the view returns to the full deck.

1. Select **Follow motion + width**. If you already placed position marks, select **Add original widths** to keep them. A fixed lens, a protected zoom or an unreachable width can prevent a width fit while still allowing a position fit. **Refit original widths** replaces draft widths and retains positions.
2. Drag a teal dot vertically or edit its diameter and seconds after GO. Use **Show frame** to seek. The white line marks playback time and the white dot marks the selection. The diagram connects requested diameters. The motor interpolates zoom angles at independently sampled positions, with iris and frost held at their opening values. The gold outline previews the selected width at its own time.
3. **Direct width with AI** defaults to the selected diameter. Choose position only or both in the scope menu. Each lane has its own selection. “Original” refers to the paused frame. Check the proposed numbers, edit or reset the draft, then **Hold motion + width**. A draft alone does not affect scans, the saved review or the crew sheet.
4. Rescan to measure the actual simulated result. The estimate targets 20 mm before motor response on the original fit. Your changes to the path, timing or width can change the result. Inspect the requested peak zoom rate and verify the move on the real fixture. No physical lens rate is certified.
5. **Use opening zoom only** drops the width curve in the draft. To go back to programmed optics, use **Follow cue**. Hold your change before applying. Without a spare speed limit a timed diameter uses CAD review 8 and equipment request 3. Both store separate times and physical targets. The show carries protected zoom keys and resumes tracking at the next cue.

### Rehearse a slower zoom

A 25 ms move from 17° to 20° needs 120°/s. If your lens tops out at 20°/s, it needs 150 ms to travel those three degrees. Use the speed check before promising a match.

1. In **Patch → Motor timing**, enter degrees per second or the time for a complete zoom sweep. Keep the field blank for unknown equipment. The profile’s travel determines the conversion. Check the selected scope before applying to matching heads. A change of mode needs a new measurement.
2. For a proposed spare you can enter a **Zoom limit** in the drawing review. With timed widths active, **Lens speed** shows the fastest requested interval. Enter a rate here to test it across the spare’s held cues. Orange sections exceed the limit. Choose **Fastest** to select the destination, then **Show frame** to seek. Edit the diameter or time, or choose **Fit to limit**.
3. Fitting keeps position, opening width and every time. It works in whole zoom steps, keeps the closing width if reachable, then minimizes the largest adjustment to the interior widths. Compare the teal draft with the dashed previous widths. A changed ending is called out. Use **Restore widths** immediately to go back, or **Reset draft** to discard unheld edits. A non-monotonic lens calibration can make a new diameter ambiguous. The reverse calculation must still pass.
4. Select a width to see the range allowed by the neighboring marks. A width-only suggestion sends the time, rate and estimated range to the assistant. An edit still has to pass the optics and speed checks. **Hold motion + width** rechecks the other held cues on this spare. **Scan whole cue** measures the virtual motor frame by frame. Compare this peak with the requested speed between marks. They can differ when a move falls between samples.
5. A spare with a specified limit uses CAD review 9 and equipment request 4. The crew sheet lists the limit and the peak requested interval. The new fixture stays muted after applying the production. Verify the actual unit, lens behavior and time to settle before use.

Continuous internal playback limits the lens angle before DMX rounding. By default a paused seek goes directly to a mark and a scan starts at GO. Choose **Replay from show start** to carry motor history through earlier cues. The plots, scans, loops and channel inspector then use that history. Seeking or looping late in a large show can take time. A single rate does not model acceleration, backlash, directional differences, latency or a fixture’s own smoothing. External raw channel streams are outside this calculation.

### Check a lens at the hit

1. Enter the travel rate and settling time in **Patch → Motor timing**. Choose **Motor rehearsal → Zoom**. Review the signal shown above the results. A missing rate leaves the physical arrival unknown. The opener establishes the initial pose.
2. Choose **Whole show** or a cue range. Each rehearsal starts at song time zero, even for one selected cue. The chart samples the target and driven angle. The CSV gives start and landing values, peak error, rate, settle, timing and IDs. A simulated landing needs review for a clipped request, error over 0.5° or outstanding settling time. A cue that falls between frames has no arrival measurement.
3. **Locate** parks the stage on the captured motor frame when available. The timestamp is the first 40 Hz song frame at or after the deadline, capped at the last frame owned by that cue. CAD comparison samples every 25 ms relative to the selected GO. A fractional GO can put those two clocks on different instants. Very large motor reports omit stage frames or simplify the chart to limit memory use.
4. Try **Fit this cue** or enter “Fit zoom timing for cues 3 through 4” in the timing direction box. This phrase runs locally. The proposal can start a zoom during a verified dark interval or add a zoom-only cue part. The replay checks later arrivals. Existing timing, protected changes and active take conflicts can prevent a fit.
5. Switch between **Draft** and **Proposal**, check the selected fixture and choose **Add to draft**. Edit the **Zoom lead** in **Parts**. For a dark move, apply the draft and use **Move in black**. Undo and redo restore the edits together. Check the real rig before relying on these estimates.

### Direct a transfer with AI

Select a destination for the opening passage. Open **Direct with AI** and describe the change. On the 400-fixture Nightfall practice rig, pin the first pattern to #2 and try this brief.

> Give only the gobo passage starting at cue 10 to fixture #3. Keep every other passage including the blade on #2.

- In the Windows launcher, **Suggest with AI** uses the displayed connection. The request includes your brief, numbered entrances and controls, relative mount offsets, compatible fixture numbers, pins and section strength. The section comes from aligned analysis where available. Otherwise Studio estimates it from cue information. The app omits names, IDs, raw audio, drawing files and channel data. Keep private details out of your brief when using an external service.
- On the web, **Copy prompt** lets you use a model separately. **Paste reply → Preview choices** checks a JSON object of passage keys and fixture numbers. With only the opening pinned in this example, the recorded choices were `{"r2":3,"r3":2,"r4":2,"r5":2}`. A different pin changes the required keys. Studio rejects incomplete, duplicated or out-of-list replies.
- The model gets up to six nearby candidates plus compatible fixtures requested by number with a # sign, up to twelve choices per group and 48 passages per request. Use the drop-downs for other receivers. Competing playbacks sharing a control must share a destination. **Clear suggestions** keeps the pins. Review the actual assignments before staging. The model can select compatible fixtures and still misunderstand your direction.

### Trace an instruction after the show moves

Select the receiving fixture in **Cue tracking** and open **Transfer history** on a moved control or an inherited value. Each entry records the original author, protection at the time, value, fixture modes and addresses. A later live patch may use the same address for a different fixture. Cue source, channel inspection and the mode impact report use the saved snapshots.

The native show keeps up to 32 steps per instruction. Studio refuses a further transfer at this limit. Earlier CAD reviews can regenerate history from the original show and drawings. A previously applied show saved without the original transfer decisions cannot recover that history on its own.

## Combine equipment changes and a new lighting score

After resolving the drawing fields in **CAD revision**, open **Adapt equipment and score**. This step is optional unless you accepted a new mode from the drawing. In that case, prepare the revision to validate the change against the whole show.

1. Choose a fixture and a compatible factory mode. Add the replacement and repeat for other units. Each replacement keeps the reviewed DMX start. A larger footprint cannot silently push another fixture out of the way. Check the offered modes and the resulting channel count. A compatible mapping alone cannot establish optical equivalence.
   Search the mode comparison to inspect the fixture's footprint, conflicts with other staged replacements and precision losses before adding it. A lower-resolution mode can fit the available slots while changing a fade or movement.
2. Leave **Keep current lighting** selected, choose a single style or choose [Score by section](show-assistant.md#score-by-section). Use **Suggest styles** offline or ask a connected model in the local launcher. Pin handpicked choices before requesting another draft. **Match LEDs** can add tracks where the revised rig has eligible surfaces. Existing tracks and reserved video stay in place. **Use in revision** stages the section choices. Reopen **Edit sections** to adjust them.
3. Choose **Prepare revision**. Studio composes against the revised rig and uses detailed music analysis when the cue boundaries match. Click a cue in the ribbon, inspect the changed fields and select **Keep original lighting for this cue** where needed. Keeping a look retains the reviewed CAD and equipment changes. Studio remembers these choices by cue ID when you change the score. Prepare again after changing the draft. For a section score, generated pickup colors follow the approved destination, including a kept drop. Manual colors stay protected. Review the move warnings after each choice. Keeping the destination alone can still leave fixtures lit in the preceding cue. Use the links to inspect both ends of the move.
4. Use **Preview impact** to compare motion, fades and the changed slots. Virtual replacement playback can show previously active fixtures in the comparison even if CAD changed their addresses. Units already muted in the original stay muted. The comparison cannot enable output.
5. Cancel to discard the draft or apply the revision once. Replacements remain muted in the approved show. A single undo restores the earlier drawing, patch and cue programming. Recheck fixture modes, addresses and optical behavior separately before considering live work.

See the [local model comparison](production-rescore.md) and [combined rehearsal](../scripts/smoke_production_revision.py).

## Verification

With a loopback preview running, use `python scripts/smoke_cad_supports.py http://127.0.0.1:5264/` to exercise both comparison routes, a synthetic truss transfer, explicit approval, cancellation, mobile undo and desktop redo. The 400 fixture records and 32 cues must remain identical. The partial-rig browser rehearsal also exercises **Next match**, movement and layer filtering, individual highlighting and responsive layout.

The Nightfall V4 touring archive and a saved Vectorworks 32.2 return retained all 400 fixture UUIDs and 21 scenic identities. The geometry comparison matched 12,416 world triangles with a largest vertex difference of 0.000769 mm. All 21 models were rewritten with baked transforms, reversed winding and double-sided surfaces. The return also dropped Studio metadata, 400 function labels and 400 redundant numeric IDs. It added fixture custom commands and changed profile filenames while preserving the seven GDTF files byte for byte. These observations apply to this pair of files. The separate 25 mm practice file produced exactly 400 fixture position differences.

Run `npm test -- src/studio/__tests__/mvrReturnScene.test.ts` for synthetic scene comparisons, including identical bounds with different triangles, rewritten native-style meshes, nested references, missing models and changed control settings.

With a local, previously saved Vectorworks return, pass `--original`, `--returned` and `--revised` file paths to the browser check. The Nightfall V4 touring export and its Spotlight return matched all 400 fixture rows without a change. The separate practice revision applied 400 positive X shifts of 25 mm. All other saved fields compared equal and one undo restored the original project. The files stay local. This test reads previously exported MVRs and does not launch Vectorworks.

Run `npm test -- src/studio/__tests__/mvrReconcile.test.ts` for three-way regression tests. With a local preview running, `python scripts/smoke_mvr_reconcile.py http://127.0.0.1:5284/` uses Playwright and Chrome to export a 400-fixture Nightfall plot, synthesize a conflicting CAD return, reject an invalid original, resolve the conflict, scrub the previews, apply the revision and undo it. It blocks external requests and checks that only the intended coordinate changed.

Run `npm test -- src/studio/__tests__/mvrCompare.test.ts`. The regression suite includes a 400-fixture Red Rocks rig, a CAD-style profile collision, reparented fixtures, lost identifiers, ambiguous identities, invalid transforms, missing profiles, overlapping DMX spans and spreadsheet quoting.

Local checks on the [exchange samples](mvr-interoperability.md#vendor-archives) compared 119 MA Demostage and 45 Vectorworks Vision fixture rows against their Studio imports. An edited Demostage copy showed two changed fixtures, including a 500 mm move and 12 degree turn on the first unit. The initial Nightfall Vectorworks return preserved 400 fixture UUIDs, positions and DMX starts, but the returned 8-pixel mode was unresolved on 32 apron fixtures. A second pass using distinct mode-specific planning names resolved all 400 rows. Both returns rewrote profile filenames and omitted numeric IDs. These are results for the tested files only. Third-party samples are not bundled.
