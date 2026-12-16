# Rehearse AI tracking with a selected model

Use this check to evaluate a model for **drafting** before an operator reviews its changes. It makes eight model requests using a synthetic Rivale Profile in 42-channel mode, an eight-cell RGB strip and one tracked playback. All show edits and output bytes stay in memory. It does not read your show, connect to lighting devices or change your Studio settings.

## Run it

The default check requires a local inference server. A loopback proxy can still forward requests elsewhere. The selected model must appear in the provider catalog. Fallback is disabled. To test a configured hosted chat provider, supply its ID, the model ID and `--allow-cloud`. Only synthetic programming briefs and rig summaries are used. Provider charges can apply. The Cloudflare Cue Worker serves section scores and is excluded from this editing check.

From a source checkout with Python, Node and the project dependencies installed (`npm ci`), start your local server and use the exact ID shown under [AI connections](ai-connections.md). For example, with LM Studio on port 1234 and a loaded model named `qwen2.5-3b-instruct`, run

```sh
python scripts/check_ai_tracking.py --provider lmstudio --model qwen2.5-3b-instruct
```

For an installed Ollama model use `--provider ollama`. An OpenAI-compatible local server can use `--provider custom` with `OPEN_AMBILIGHT_CUSTOM_BASE_URL` set to its numeric loopback API base, such as `http://127.0.0.1:8080/v1`. Configure any required key through the environment as described in AI connections. The Studio launcher and a browser are unnecessary for this check.

## Read the result

Success prints a JSON report with the route, elapsed seconds per request, thirteen validated commands, the chosen blue, decoded values, playback positions and rejected edits. A failure exits nonzero. Check the named request or assertion stage before using that model for a rehearsal.

The programming check reuses the provider's zoom command twice. It must reject a carried override of a later operator setting at 23°, preserve that zoom through a rescore, and accept the command after an explicit release. A second rescore checks that the provider's fixture instructions survive. All cues and fixtures in the check are synthetic.

| Check | Expected behavior |
| --- | --- |
| Head and beam | Cue 2 pans to −15° for that cue only. Cue 3 restores the operator’s 27°. Tilt tracks at 12° and zoom at 18°. |
| Optics | The receiver decodes slot 2 in reverse at 33%, blade 4 end B at 23% and module rotation at −25% within the mode’s quantization. |
| Pattern | The simulated dots overlay releases on cue 4 independently of the indexed wheel. |
| Emitter | The model chooses a blue-dominant color for cell 3. Only that cell gets a stored level of 40%. Pure blue decodes to RGB [0, 0, 102] at unity master. |
| Output | Studio reloads the serialized draft, renders cue 2, encodes a DMX frame and decodes it through its console receiver. Pan, tilt and zoom must be within 0.005° of their targets. |
| Ownership | Executor 1 takes pan to 38° while the main cue retains tilt, zoom, gobo and the emitter look. Off returns pan to −15°. |
| Fan and Assert | Executor 1 sets cells 4–6 to 20%, 50% and 80%. A competing playback takes the strip to full. Step 2 reclaims cell 5 alone. The three resulting peaks are 255, 128 and 255. |
| Stale drafts | Studio rejects the proposed edits after an operator protects pan, the strip shrinks to two cells, or a replacement head lacks zoom. |

The director limits the allowed targets, values and operations before generation. The model selects a color within that contract. Passing measures compatibility with these specific briefs. It does not measure free-form design skill, reliable live timing, browser interaction, networking, physical movement or actual optical output. Use measured request durations for planning time, and rehearse approved cues independently of model availability.

For automated regression checks without a model, run `python -m unittest discover -s tests -p test_ai_tracking_check.py`. Those tests substitute replies at the provider boundary. The end-to-end fixture test requires the Node dependencies.

## Let the model design a performance

From a full checkout with Node dependencies installed and LM Studio serving the selected model, choose an unused output path.

```powershell
python scripts/check_direction.py --model qwen2.5-3b-instruct --output directed.show.json
node node_modules/jiti/lib/jiti-cli.mjs scripts/rehearse_rig.ts directed.show.json rig-report.json
```

The first command asks for an original concept against the measured Nightfall arrangement and available equipment. Set `--variation` to a fresh positive integer for a new interpretation, including on caching workers. Studio distributes the section choices across 32 cues and fits them to the patch. This exercise replaces the cue stack and leaves out the example’s stored tracking, playbacks, effects and take. The original project stays intact. Open the new file from the project menu. Compare the lead group, movement and palette across the first hook, break and return. A high count of unique frames can still mask a repetitive design.

The score check samples one encoded frame 70% into each cue. The second command checks the entire generated timeline in memory at 40 Hz, including programmed blackout and simulated packet loss. Neither command opens live output.

Look at the section swatches under **Show Director → Harmony**. The lead hue count uses the middle swatch of each three-color palette. It ignores nearly neutral or very dark swatches and requires a 35° separation around the color wheel. This rehearsal flags fewer than three distinct lead hues. A limited palette can still suit a specific brief. These are palette diagnostics, independent of measured light or the final image.

For more contrast, choose **Color arc** or add `--color-arc` to the score check. The first chromatic lead supplies the opening motif. The first drop uses its opposite and the finale spreads it across three hues. Neutral swatches keep their original values. Select **Original** before keeping the cues to undo the grade. The checker reports both counts and the colors used for each section.

Selected hosted routes require `--provider` and `--allow-cloud`. Review the CLI disclosure first. The optional Cloudflare Cue Worker offers section cues only. Its adapter constructs missing sections locally. Other tasks, including [stored playback ownership edits](live-playbacks.md#propose-a-change-with-the-assistant), need a compatible connection. Interactive Studio can use a separately selected fallback. The score check insists on the requested model alone. The full local launcher provides these services. The static Operator viewer has no AI server.
