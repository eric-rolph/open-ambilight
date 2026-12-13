# AI connections

Open [AI Director on this computer](http://127.0.0.1:5191/#director) after starting the Windows launcher. The local companion accepts requests only from Studio at `http://127.0.0.1:5191`. If you built from source, run `npm ci`, `npm run build` and `python scripts/launch_studio.py --director` from the repository folder. Restart the companion after an update.

[Studio on GitHub Pages](https://eric-rolph.github.io/open-ambilight/) supports local audio analysis, browser scoring, editing, rehearsal and file exchange. Its AI connections panel links to these instructions. Enter keys only in the local launcher.

## Choose a model

1. Open **AI Director → AI connections**, or click the show name and search for **AI connections**.
2. Select **LM Studio** or **Ollama** for a loopback service. For a remote endpoint, first enable **Allow cloud providers in this tab**.
3. Select an account. For a hosted account, enter a session key or supply the environment variable below before starting the launcher. **Refresh** requests the account’s current model catalog. Browse the list or type the exact chat model ID.
4. Optionally choose a different **Fallback**. For a cloud primary and a local backup, select a loaded LM Studio model in the second column. **Use models** activates this choice in the current Studio tab. Close or reload the tab to return to defaults. **Use defaults** clears the active route immediately and asks the launcher to forget its session keys.
5. In **Song arc → AI**, select one cue. Ask “Set this cue to glacier strike, level 94, motion 85 and width 70.” Compare the result before applying. Reopen **AI connections** to see the last responding provider and whether Studio used the fallback.

The default **Quick** and **Detailed** routes use the two LM Studio models in the [launcher guide](../STUDIO.md#local-model-setup). Selecting a model replaces both defaults for this tab. Quick and Detailed still use different design prompts and token budgets. **Browser · no model** disables model scoring in Director. Other explicit AI actions can still call the configured models.

### What discovery covers

Studio reads the account catalog at selection time, on reopening the panel and on manual refresh. A provider may list models that cannot generate the requested JSON, are unavailable to your account, or need a larger context window. Discovery does not purchase access, install a model, or test it with a billable generation. New model IDs can appear as soon as a configured service lists them. [OpenRouter's model catalog](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties) can expose models from many vendors. New API protocols require an adapter.

| Service | Launcher environment variable |
| --- | --- |
| [LM Studio](https://lmstudio.ai/docs/developer/openai-compat) | `LM_STUDIO_API_KEY` if required for a selected connection |
| [Ollama](https://docs.ollama.com/api/tags) | Locally installed models on port 11434 |
| OpenRouter | `OPENROUTER_API_KEY` |
| [OpenAI](https://developers.openai.com/api/reference/resources/models/methods/list) | `OPENAI_API_KEY` |
| [Anthropic](https://platform.claude.com/docs/en/api/models/list) | `ANTHROPIC_API_KEY` |
| [Google Gemini](https://ai.google.dev/api/models) | `GEMINI_API_KEY` |
| [Mistral](https://docs.mistral.ai/api/endpoint/models) | `MISTRAL_API_KEY` |
| [Groq](https://console.groq.com/docs/models) | `GROQ_API_KEY` |
| [xAI](https://docs.x.ai/developers/rest-api-reference/inference/models) | `XAI_API_KEY` |
| [DeepSeek](https://api-docs.deepseek.com/guides/json_mode/) | `DEEPSEEK_API_KEY` |
| [Together AI](https://docs.together.ai/docs/inference/openai-compatibility.md) | `TOGETHER_API_KEY` |

### Add a compatible service

An operator can set `OPEN_AMBILIGHT_CUSTOM_BASE_URL` and `OPEN_AMBILIGHT_CUSTOM_API_KEY` in the launch environment. Provide an API base such as `https://models.example.org/v1`. The service must accept OpenAI-compatible `/chat/completions` and can expose `/models`. Enter the ID manually if listing is unavailable.

For multiple endpoints, set `OPEN_AMBILIGHT_PROVIDERS_JSON` to an array of up to 32 entries. Use unique, lowercase identifiers. Example for a second local server and a company gateway

```json
[
  {"id":"house","name":"House model","base":"http://127.0.0.1:8100/v1"},
  {"id":"tour","name":"Tour gateway","base":"https://models.example.org/v1"}
]
```

The gateway uses `OPEN_AMBILIGHT_TOUR_API_KEY`. Restart the launcher after environment changes. Only numeric loopback addresses can use HTTP. A custom URL cannot contain credentials or a query string. Keep keys out of shows, scripts, version control and the Studio build.

## Privacy and rehearsal

- The browser sends the session key to the launcher. The launcher holds it in memory and supplies it to the chosen provider. It never returns that key in the model list or saved show. Per-tab handles expire after 12 hours idle or on launcher shutdown. Closing a tab requests cleanup. A crash can leave a handle in memory until expiry. Environment keys remain configured separately.
- Opting into a cloud primary or fallback permits Studio to send briefs, track labels, musical measurements and relevant show context. Depending on the tool this can include cue and fixture names, settings, prior commands, group or patch summaries. Audio samples stay on the computer. The provider's account policies apply to the text. Automatic Director scoring, multi-pass sections and set scoring may make several requests and incur charges. A timed-out generation may still be billed.
- Failure of a generation or a rejected model reply can trigger the selected fallback. Invalid project requests fail locally. Studio validates the second response through the same command and score parsers. No successful response means no replacement score from that request. The model never receives device access or output control.
- A loopback endpoint can forward data on its own. Review the downstream service. For offline Ollama operation, see [disable cloud features](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features). Rehearse with the network disconnected and keep a locally exported copy of every show, the original music and any required media. Prepare and approve the show before relying on a live cue stack.
