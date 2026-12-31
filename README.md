# VocaFlow

Practice spoken English with a conversation partner and a separate, optional coach.
Run the server on your own computer with Python 3.10+ and a modern browser.
There are no required Python packages, frontend build steps, accounts or API keys.

## Start

| Platform | Launch from the project directory |
| --- | --- |
| Windows | Double-click **start.bat** |
| macOS or Linux | Run `./start.sh` or `sh start.sh` |
| Any platform | Run `python server.py --open` using Python 3.10+ |

Open [the local app](http://127.0.0.1:8765) if the browser does not start automatically.
Use `python server.py --port 8766 --open` if the default port is busy.
Stop the server with Ctrl+C.

**Try it first.** Type “I go there yesterday” and switch to Studio. Open the Polish card,
try the native upgrade aloud, then save it to the expression book. The built-in offline
demo uses scripted replies, a small glossary, sample suggestions and a few grammar rules.
Connect a model for open-ended conversations, Chinese translation and personalized reviews.

## Connect a model

1. Open **Model Studio → Add provider**. Choose a preset or Custom endpoint.
2. Enter your API base URL and model ID. Use **Fetch models** for providers that list
   models, or enter an arbitrary ID directly. A local server can use a blank key.
3. Use **Test connection** for a short non-streaming response and elapsed time.
   **Save and use for conversation** switches the active provider immediately.
4. Choose a separate coach if desired. The default uses your conversation model.
   The coach must be able to return JSON. Turn off automatic micro-feedback to
   reduce requests. Save settings after changing assignments.

| Protocol | Appended request path | Model list |
| --- | --- | --- |
| OpenAI Chat | `/chat/completions` | `/models` |
| OpenAI Responses | `/responses` | `/models` |
| Anthropic | `/v1/messages` | `/v1/models` |
| Gemini | `/v1beta/models/{id}:streamGenerateContent?alt=sse` or `:generateContent` | `/v1beta/models` |

The OpenAI presets include the version prefix in the base URL. Anthropic and Gemini
use the service root. OpenAI, DeepSeek, OpenRouter, SiliconFlow, DashScope, Groq,
Anthropic, Gemini, Ollama and LM Studio have preset URLs. Preset model names are
examples. Availability and supported request parameters depend on the endpoint.

For local use, start your model server first. Choose the Ollama preset
(`http://127.0.0.1:11434/v1`) or LM Studio (`http://127.0.0.1:1234/v1`),
then select a model installed on that server. For a gateway, custom headers accept
a JSON object such as `{"X-Client":"VocaFlow"}`. Enter secrets only in the app.
Blank credential fields preserve stored values. To change an endpoint, explicitly
replace or remove credentials and clear custom headers with `{}` as needed.

## Speak and review

- **Call** shows an animated microphone level and live captions. **Studio** keeps
  the same session and adds replay, Chinese translation, transcript-based shadowing,
  feedback and phrase lookup. Select part of a bubble before choosing Look up & save.
- **Manual** lets you tap the mic to start and finish dictation, or hold Space with
  focus outside the controls. Edit the transcript and press Enter to send.
  Shift+Enter inserts a line break.
- **Hands-free** sends after 1.2, 2 or 3 seconds of silence. Replies stream into
  the conversation and speech starts at sentence boundaries. Tap the orb or mic to
  interrupt playback. Louder speech can also trigger interruption while the hands-free
  microphone is active. Wear headphones to reduce accidental interruption. Stop ends
  the call. Use Call settings to change subtitles or disable automatic playback.
- **Free talk** supports personas, speaking styles and CEFR levels. **Role-play**
  includes ten scenes and a custom scene editor. **IELTS** includes three parts,
  a one-minute prep timer and a two-minute speaking timer in Part 2. **Topic spark**
  includes daily prompts, vocabulary and a five-minute timer.
- **Review** counts learner turns and words and offers upgrades and Markdown export.
  The model sees recent dialogue for feedback. Word matching compares transcripts.
  It cannot measure articulation or provide a certified IELTS score.

## Speech and privacy

The server binds to IPv4 loopback. It has no login or multi-user isolation.
Use it on a trusted computer and keep it off public networks.
SQLite stores settings, API keys, headers, sessions, feedback and expressions
**unencrypted** in `data/vocaflow.db`. Protect this folder and your backups.
The UI receives credential presence flags after saving. The database, caches and
local configuration are ignored by Git. Exported reviews may contain your words.

The app does not persist audio recordings. Selected providers receive the content
needed for each request, potentially including recent dialogue, scene details,
speech recordings or playback text. Bilingual subtitles and feedback may issue
additional paid requests. Only use providers and gateways you trust.

- Browser recognition requires microphone permission and browser support.
  Try Chrome or Edge. Browser speech services and some voices may use the network,
  even with the demo tutor. Text input works without microphone access.
- For API transcription, select an OpenAI-compatible provider and model.
  The browser records a clip and the server forwards multipart audio to
  `/audio/transcriptions`. Match the browser recording format to your endpoint.
- Browser playback prioritizes natural English voices for the chosen accent.
  API playback uses `/audio/speech` with a model, voice ID and speed.
  Optionally install `python -m pip install edge-tts` into the server environment
  and restart to enable Edge Neural TTS. This third-party engine uses an online
  service and its own networking stack.
- Automatic proxy mode reads environment proxy settings and Windows Internet
  Settings. Direct and custom HTTP proxy modes are available. Loopback,
  private IP literals and local hostnames ending in `.local` bypass the proxy.
  Use Direct for a private server behind another DNS name.

## Development

The backend uses the Python standard library. The browser loads ES modules
and local CSS directly. No JavaScript package manager is needed.

| Location | Responsibility |
| --- | --- |
| `server.py`, `vocaflow/app.py` | Launching, local HTTP routes and event streaming |
| `vocaflow/storage.py` | SQLite documents, history and credential masking |
| `vocaflow/llm.py`, `proxy.py`, `speech.py` | Model protocols, networking and audio adapters |
| `vocaflow/prompts.py`, `scenarios.py` | Conversation instructions, demo tutor and practice library |
| `static/` | Interface, voice state, Web Audio and playback |
| `tests/` | Storage, local HTTP integration, mock providers and privacy checks |

Install pytest for development only, then run `python -m pytest -v`.
Tests use ephemeral loopback servers and temporary SQLite databases.
The streaming tests hold the second upstream chunk until the client receives the first.
The privacy audit checks project source and Git index contents when available.

MIT licensed. VocaFlow is an independent project.
