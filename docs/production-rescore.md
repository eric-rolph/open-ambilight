# Choosing a model for lighting score suggestions

In [CAD revision](mvr-comparison.md), the operator can ask a model to pick one of eight musical directions. Studio composes the looks against the reviewed rig and cue timing. The operator can replace the style, preserve individual cues or discard the entire draft. A model cannot approve a change.

## A local comparison

The same 400-fixture Nightfall production and 32 aligned musical moments went to each model as text. Eight indirect briefs describe a mood. Eight more combine a requested direction with a distracting alternative. Two of the 16 briefs target each style. The [fixed briefs and expected choices](../scripts/benchmark_rescore.py) were set before this comparison. Each brief had one attempt. Errors score zero.

| Model | Indirect / 8 | Contrasts / 8 | Total / 16 | First request | Warm median |
| --- | ---: | ---: | ---: | ---: | ---: |
| Qwen4 35B A3B | 8 | 8 | 16 | 34,678 ms | 952.7 ms |
| Qwen2.5 3B Instruct | 7 | 8 | 15 | 242.2 ms | 129.8 ms |
| Gemma 4 E4B | 1 | 3 | 4 | 2,078 ms | 1,558.1 ms |
| Gemma 4 12B | 2 | 1 | 3 | 2,510.5 ms | 1,965.1 ms |
| Qwen3.5 9B | 1 | 1 | 2 | 3,444.3 ms | 2,990.3 ms |

Qwen4 matched every expected style. Qwen2.5 3B selected Candy for the singer in a tungsten pool where the intended treatment was Velvet. It had the shortest median response time. Keep a small model available for frequent edits. For less time-sensitive suggestions Qwen4 merits a separate trial. Its [model card](https://huggingface.co/Qwen/Qwen4-35B-A3B) distinguishes active and total parameters. This workstation's quantized file was 36.98 GB.

## What the numbers mean

These are end-to-end times for the local Director request after the model had loaded. The warm median covers requests 2–16, so shared prompt caching could help. First-request times include any runtime warm-up. Model loading is excluded. LM Studio ran one Q4_K_M GGUF at a time on a Windows workstation with an RTX 5090, maximum GPU offload, a 4,096-token context and one parallel request. The Studio route requested a constrained JSON response with temperature 0.1, reasoning off and a 128-token output budget.

The prompt was refined with Qwen2.5 on other briefs. The same constraints may disadvantage other models. Gemma 4 E4B had one response error and Qwen3.5 chose Lagoon throughout. A different runtime, template or reasoning budget could change these results. One recording and one operator's labels cannot establish a general ranking. No model heard raw audio or judged the rendered show. A broader evaluation needs unseen songs, multiple rigs, repeated runs and blind operator comparisons of the resulting scenes.

## Reproduce locally

Use the project dependencies, a running LM Studio API on loopback port 1234 and one already loaded model. Run these commands from the repository root in PowerShell. Replace the model identifier with the identifier served by your instance. Use a new output filename for each run.

```powershell
npx.cmd --no-install jiti scripts/rescore_context.ts | Set-Content -Encoding utf8 nightfall.txt
python scripts/benchmark_rescore.py --model "your-loaded-model-id" --context nightfall.txt --output results.json
```

The [context generator](../scripts/rescore_context.ts) uses the bundled rig and musical analysis. It sends no project files. The benchmark invokes the same constrained suggestion route as Studio and records the expected and actual styles, timing, errors and SHA-256 fingerprints for the context and prompt code. It never connects to lighting equipment.

For the full operator journey, build Studio and run `python scripts/smoke_production_revision.py` against a loopback preview URL. The optional `--local-model` check uses the local Director. The normal rehearsal runs without a model.

### Repeat with a Spotlight drawing

Use a Nightfall V4 touring export and a return from a copy of its Spotlight drawing with all 400 fixtures translated 25.4 mm on positive X. Leave the stage geometry stationary. Keep the files local. The independent checker is for trusted input. Start with the strict winding check and investigate changes before accepting any double-sided reversals.

```sh
python scripts/check_spotlight_return.py original.mvr revised.mvr --expected-offset-mm 25.4 0 0
python scripts/smoke_production_revision.py http://127.0.0.1:5264/ --original original.mvr --revised revised.mvr --dx-mm 25.4
```

For the local model test, build Studio, start the configured local model server and replace the preview URL with `--local-model`. The script serves the built app on loopback. Use `--evidence folder` for a screenshot of the draft decision. The test checks particular choices against the brief, including the opening, a drop and the climax. Different responses can fail this check even when a proposal is technically valid.
