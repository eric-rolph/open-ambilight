# Unified production qualification log

**Open.** The [production goal](unified-production-goal.md) at `1e37dc9` sets the minimum scope. All 21 checklist items remain open. A test below establishes only the stated behavior. Closing the goal requires the seven-step rehearsal, all checklist evidence, every native project case, regression checks and independent final review. Keep the original criteria and record gaps even when a test passes.

## Next rehearsal

Start in the Studio editor with a protected focus, a protected cell, a fade and a wall edit. Keep a single draft through the incoming drawing, explicit replacement assignment and a second rescore. The APIs support combining parts of this today. The **CAD revision** and **Transfer rig** dialogs still commit separately. Let the operator inspect the combined changes and approve them once. Prove cancellation, stale approval rejection and one undo using the actual UI. Keep output disarmed. Continue with nested truss moves, changed modes, deletions and unpaired units.

## Cycle 1 · CAD revisions and protected programming

Tested on Windows with Node 22.23.5, Vitest 4.1.12 and muted Chrome 159.0.8154.58. The rehearsal used synthetic MVR edits and the bundled Nightfall touring show. No live output, external AI service or venue was involved.

| Rehearsal | Observed result | Evidence still required |
| --- | --- | --- |
| 1. Identify | A 400-fixture return with intact Studio data opens in CAD revision when the rig matches. The fixture inspection test checks seven GDTFs and 192 modeled heads. | Ambiguous identity, changed modes, split fixtures, provenance and measured capability coverage. |
| 2. Reconcile | A stripped archive with reordered fixtures raised one conflicting XYZ change. Explicit resolution applied it once. Reapplying the same revision made zero changes. A mismatched original blocked approval. | Prove ancestry beyond matching IDs and modes. Exercise hierarchy edits, deleted fixtures and collaborative exchange. |
| 3. Substitute | A manual replacement retained a protected emitter. A destination missing the cell failed. A protected zero, restore or unassigned lane blocks transfer and identifies the conflict. | Rank feasible alternatives across the whole rig and explain optical, motion, accessory and patch limitations before accepting. |
| 4. Predict | Three adjustable focuses were retargeted and one protected focus retained in the small rehearsal. A 1 s fade to an unrelated head changed bytes at 2.5 s. The successor is listed. A cut in the same example excludes it. | Resolve all owners, gestures, presets, dependent cues, wall edits and effects. Bound errors in travel, timing and photometry. |
| 5. Compare | Paired main cues share a 25 ms simulation clock. A split strip showed four changed slots out of six, including 128 to 255 at 3.510. Nightfall matched a separate player instance for time, aim and RGB at seven consecutive ticks. | Both players share code. Seeking initializes a pose without motion history. Independent steps use isolated recall. Add continuous loops, seek recovery, seat views, occlusion, individual slot inspection and measured optics. |
| 6. Refine | Pinning and releasing focus survived repeated returns. Rapid cue changes discarded the earlier preview. Changing retarget options kept the selected +0.025 s frame. | Combine conflict editing, substitution and human review of AI changes on one draft. Prove stale decisions cannot commit. |
| 7. Commit | The combined API rehearsal preserved protected values through serialization and exact undo/redo. Each of two browser revisions restored the immediately preceding show with one undo. | Complete a combined editor transaction. Verify failure, permission loss, reopen, reimport and recovery without output activation. |

### Reproducible checks

- `f21c1fe`, `5d66257`, `7bd5fb6` and `355d11c` cover the browser cases. Before the repair, an automatic correction acquired operator protection and the second revision failed. For 250 mm and 125 mm mount changes, successive revisions now keep deck intersection error below 0.000001 m per axis in the geometric model. The requested mounting displacement is checked to 0.0001 mm. These are software tolerances. The browser test compares complete saved shows, including Assistant attribution in the fixture inspector.
- `fcec832` exercises deterministic rescoring before and after a three-way return and replacement. The stale proposal failed. The worker and portable player preserved the programmed cell colors at 0, 4625, 6000, 10000 and 14000 ms. In the 400-fixture mode transfer, 101 occupied universes became 93. The Rivale wheel remained byte 24 and GLP cell 20 remained RGBW 255/0/0/0. See [unifiedProduction.test.ts](../src/studio/__tests__/unifiedProduction.test.ts).
- `8a4b13f` blocks loss of protected tracking during [rig transfer](rig-transfer.md). `355d11c` adds [synchronized comparison](mvr-comparison.md). [cadTimeline.test.ts](../src/studio/__tests__/cadTimeline.test.ts) covers timing, fades, readdressing, recorded playbacks and rejection of mismatched timelines.

Run from the repository root with dependencies installed. Run the browser commands in a second terminal while preview is serving the built app.

```sh
npm test -- --maxWorkers=5
npm run build
npm run preview -- --host 127.0.0.1 --port 5302 --strictPort
```

```sh
python scripts/smoke_mvr_reconcile.py http://127.0.0.1:5302/
python scripts/smoke_fixture_models.py http://127.0.0.1:5302/
python scripts/smoke_file_exchange.py http://127.0.0.1:5302/
python scripts/smoke_mvr_import.py http://127.0.0.1:5302/
python scripts/smoke_offline_studio.py dist
```

At `355d11c`, all 4,178 tests across 390 files passed. The build and five browser checks passed, including offline integrity checks on 115 files and 4,800 simulated lab frames. The bundler still warns about chunks larger than 500 kB.

### Outstanding qualification

- **Programming and equipment.** Cover all four programming and four fixture requirements, including every lane's losing claims, playback arbitration, dependency errors, unsupported functions and measured mode behavior. Repeat the workflow on a 120-pixel strip, theatre and touring rigs with actual operators.
- **AI direction.** Deterministic plans do not qualify model responses. All four music and design requirements remain open, including stem ablations, unseen live material, editable shared decisions, artist isolation, rights-cleared references and blind evaluation.
- **Devices and consoles.** All four device requirements remain open. Obtain inventory and reconnect traces, control-surface feedback, supported MA-Net3 and Eos session evidence and independent host and gateway measurements. Test permission loss and single output ownership without automatic rearming.
- **Native projects.** Retain the [baseline per application](unified-production-goal.md#native-project-qualification). Populated grandMA3 reloads, full Eos/Augment3d programming, native VWX edits, TouchDesigner cooking and broader REAPER playback remain unqualified here. Keep Resolume and Max regression checks. Record versions, directions and what survived each round trip. MVR exchange alone cannot establish a native reload.
- **Completion checks.** Keep all five definition-of-done items open. Maintain evidence for every revision, review with first-time and experienced operators, and separate local simulation, independent reading, native applications, loopback, bench and venue results. Physical laser and pyrotechnic emission remains disabled. Specialist handoff and geometric warnings require separate review. Run the [touring laboratory](touring-lab.md) and [readiness review](production-readiness.md) before final signoff.
