# Qualifying a Director draft

## Frozen protocol · revision 1

This is an offline test of a generated lighting score from a brief and a measured musical map. It exercises Studio's score route, equipment adaptation, choreography, editable show, serialized reload, timeline player and in-memory channel encoder. It does not infer autonomous live tempo prediction or safe hardware output. The score route creates eight named section looks. Studio orchestrates those into cues. The separate production task can additionally request optics, video and simulated effects.

**Cases.** Nightfall on the 400-unit touring patch uses the bundled analysis and separated instrument summary. Run the same recording without that summary and study to compare mix-only decisions. Use the same concert brief for both. Tidal Switch on a 36-unit theatre with a restrained brief and Solar Relay on a single 120-pixel strip with an energetic brief exercise the PCM file scanner. The two local rehearsal recordings are out-of-sample for this test. Their rights and unseen status outside this test are not established. Keep recordings local and record input hashes. Compare Studio's music-derived baseline with one saved response per configured model and case, variation 1. The production route can ask for one correction. Preserve errors and every candidate. Freeze the input and report model, latency and application revision. A new run is a new trial.

**Non-negotiable checks.** Reject malformed or duplicated chapters, unsupported target roles, an invalid patch, changed cue times, an empty cue, a failed reload, a missing frame or a missing enabled target. Do not send device output. A failed candidate stays in the denominator. Corrections made by the application must remain visible separately from the original answer.

**Artistic diagnostics.** Sample the timeline at 4 Hz, every boundary and 25 ms into each cue. Capture fixture RGB means and peak values, active coverage, change between samples, motor positions where available and a digest of encoded levels. Measure the first quarter-second of a release against the preceding suspension, score each pair separately and flag an unlit release or any missing lift. Compare largest and smallest mean cue brightness, fraction of dark fixture samples (peak below 5%), effect, palette and lead repetition, and identical rendered frames. Flag fewer than four distinct gestures, fewer than five section palettes, fewer than three body hues on a colorful brief, repeated drop and finale effects or palettes, a single lead when alternatives exist, and repeated drop and finale leads when three groups exist. A single strip has no second bank. Distinguish absent musical events from successful tests. These are design review signals. They cannot measure taste.

**Human review.** Randomize model and baseline identities for each pair. Use the same rig, timing and sampling for both. Show the brief, restrict playback to operator action, and collect an independent preference, tie or abstention with notes. Keep the answer key separate until voting ends. A fixture map omits optics, the camera and sound. Require a separate synchronized venue preview and review by experienced and first-time operators before reporting creative superiority. Do not count any simulated vote.

**Professional references.** Score the four bundled concert studies and one theatre study separately in Reference Studio. Compare before, draft and fitted errors on both individual frames and transitions. Exclude incoming transitions at camera cuts. Report regressions and excluded samples. These studies already inform design and fitting. They cannot serve as held-out proof. For an independent evaluation freeze rights-cleared, previously unused recordings, mark camera and exposure changes, and reserve separate passages for testing before tuning. Do not publish source footage or identify a winner from an in-sample fit.

### Review a weaker transition

Open [Reference studio](https://eric-rolph.github.io/open-ambilight/?show=reference&study=halo), choose **Fit draft**, then **Score**. When an incoming transition scores worse than the original, **Next transition to review** locates the destination look. Compare Original and Draft and check both endpoints. The metric skips camera cuts. Use Fades to inspect intervening samples. Changing the score or camera requires a fresh measurement.

In a Windows WebGL 2 rehearsal of the five bundled studies, all 42 fitted frames scored closer to their source than the original. Three of 20 continuous pairs remained farther from the source than the original, entering Ember center, Violet crown and Lower strip. Fitting reduced or maintained every measured transition error relative to its starting draft. A better still can coexist with a weaker change of color, distribution or brightness. These are in-sample comparisons. The number of flagged pairs can vary with the renderer.

## Rehearse locally

Use Node 22 with `npm ci`, Python 3.11 or newer, a Git checkout and a new private output folder per trial. The default baseline needs neither LM Studio nor a recording folder. The test uses the bundled MP3 analysis for Nightfall. Use stereo PCM16 files named `Tidal Switch.wav` and `Solar Relay.wav` in a separate private folder to add the two smaller rigs. The rehearsal labels are fixed. If using substitute files, keep them separate from the original study. File and map hashes prevent comparing different recordings. Raw PCM is temporary.

```sh
python scripts/qualify_direction.py --output ../baseline
python scripts/qualify_direction.py --model qwen2.5-3b-instruct --recordings ../music --output ../small
python scripts/qualify_direction.py --model qwen/qwen4-35b-a3b --recordings ../music --output ../large
python scripts/compare_direction.py ../comparison.json ../small/report.json ../large/report.json
```

Substitute the actual loaded LM Studio identifiers. Each model trial uses only loopback port 1234. Warm a large model before the timed comparison and log cold starts separately. The same 60-second timeout applies to each generation attempt. Keep `report.json` private. It includes prompts, original answers, failures, selected scores, frame samples and equipment warnings. A failed attempt has no vote. Mismatched inputs, baseline frames or sample times prevent merging. Keep repetitions in separate comparisons.

For the optional venue view, run `npm run build` and `npm run preview -- --host 127.0.0.1 --port 5297 --strictPort`. With Chrome and Python Playwright available, run the next two commands in a second terminal. List the trial directories in the same order as the merged reports. To compare fixture maps without a GPU, omit the capture step and the entire `--venue` option.

```sh
python scripts/capture_direction.py ../comparison.json ../captures ../small ../large
python scripts/direction_ballot.py ../comparison.json ../review --venue ../captures
```

The browser verifies each supplied Studio export by opening, saving and comparing the complete parsed JSON. For the touring rig it also captures front views at ten positions. The paired timestamps must match. Only the WebGL stage is captured. Each image and the report are checked against the capture manifest. Review the stills for identifying details before sharing. They show a paused 3D preview. The fixture maps animate independently.

Generate a fresh folder for each person. Give reviewers only `ballot.html`. The score sheet works offline. It can attach a matching WAV or MP3 locally and never embeds the audio. Use `src/studio/nightfall-extended.mp3` for both touring comparisons. The other cases use the two rehearsal WAVs. Smooth playback averages one second of samples. Use **Inspect nearest frame** to step through the underlying data. For strip shows all 120 cells appear in wiring order. Selecting a stage still pauses and seeks the maps. Reviewers can record a tie or abstention, enter notes, and export a partial ballot before closing.

Keep the original ballot and key together. After voting, decode each exported response with its own key. The integrity checks detect accidental file changes. They cannot establish reviewer identity.

```sh
python scripts/direction_ballot.py --decode ../review/key.json ../response.json ../ratings.csv
```

## 16 December 2026 · Observations

The method was published at `4472b56`. Director changes through `e81b0c9` were in both final trials at `832262a`. Both used LM Studio on one Windows host with 8,192-token contexts, one generation at a time and variation 1. Times below include corrective generation when required. They exclude loading and the separate player rehearsal. The first Qwen4 run timed out at 60 seconds on the stem-assisted case and completed three others. The warm run was a new trial. Across those two runs Qwen4 completed seven of eight cases. Earlier small-model development runs exposed a repeated vortex, a near-monochrome vivid score, then a tied score that favored more distinct names over a change of lead. The revised Director keeps the first release gesture fixed during correction, offers contrasting middle swatches when a colorful draft lacks hue variation, and favors distinct stage choices on tied penalties.

| Case | Cues | Sampled frames per score | Qwen2.5 3B seconds | Qwen4 35B A3B warm seconds | Baseline lifts | Qwen2.5 lifts | Qwen4 lifts |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| Nightfall with stems | 32 | 794 | 5.16 | 13.11 | .176 / .206 | .226 / .251 | .248 / .244 |
| Nightfall mix | 32 | 794 | 4.29 | 9.40 | .175 / .204 | .111 / .157 | .239 / .254 |
| Theatre | 20 | 249 | 4.46 | 9.89 | .422 / .448 | .488 / .485 | .500 / .480 |
| Strip | 21 | 236 | 2.03 | 9.30 | .567 / .651 | .603 / .680 | .617 / .689 |

Lift is the highest sampled mean of per-fixture RGB peaks in the first 250 ms of a release minus the preceding suspension's sample mean. Each fixture has equal weight. This is a normalized digital signal. It cannot measure illuminance, pinpoint an onset between samples or prove a better creative choice. The two smaller rigs use the scanner's section bands and decaying transient envelopes for playback. Nightfall uses the bundled measured stream. Both Nightfall variants share authored boundaries and tempo. This tests orchestration with and without the stem study, leaving independent beat prediction untested.

All three alternatives across four cases survived Studio reopen and export. These trials predated the per-show hash field. The comparison checked the loaded JSON against the draft, the report against the capture manifest, and individual JPEG hashes. Subsequent trials also bind each source file to its report by SHA-256. Each had two positive lifts, totaling 24. No final draft triggered the preset review warnings. The smaller model used three second attempts. Qwen4 used none in its warm run. There is one repeated encoded frame per theatre draft. On the 400-unit rig the shared layers still report missing zoom on 160 receivers and missing iris and frost on 24 of 48 receivers in one group. These are mixed-capability layers. Do not interpret a valid 101-universe software patch as evidence of physical compatibility.

### Reading the results

Only Nightfall cues 7 and 23 follow a suspension. Cue 12 and finale 28 follow builds and receive no lift score under revision 1. All six strip releases had the same brightest-cell peak of .83137. The differences in strip lift came entirely from the preceding suspensions.

As a separate follow-up, average the 120 individual cell peaks at each sample, then take the highest of those means in each release window. For the two releases the baseline reached .698 and .704, Qwen2.5 reached .555 and .556, and Qwen4 reached .565 and .567. All 120 cells exceeded the 5% threshold at each of those maxima. The distinction matters because one bright cell can set the peak of a strip. These extra measurements do not change the scoring method or rank the designs.

The Nightfall stem-assisted drafts left 30.1% of fixture samples dark on the baseline, 37.3% for the small model and 50.7% for Qwen4. Darkness can create contrast or hide the act. No human votes were collected. The small model's mix-only changes were weaker than the baseline on both releases. Qwen4's two lifts did not consistently improve with stems. No model or analysis method has established artistic superiority.
