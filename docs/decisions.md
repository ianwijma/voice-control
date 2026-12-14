# Decisions

Append only. Confirmed by the user.

| # | Date | Decision | Written into |
| --- | --- | --- | --- |
| 1 | 2026-12-14 | Text-to-speech: pressing the shortcut again pauses or resumes. Escape stops. | `docs/wireframes/tts-overlay.*` |
| 2 | 2026-12-14 | Dictation mode is a setting with hold-to-talk and press-to-toggle. Default is press-to-toggle. | `docs/wireframes/settings-1-stt.*` |
| 3 | 2026-12-14 | Overlay accent colours are configurable. Defaults: blue for speech-to-text, amber for text-to-speech. | `docs/wireframes/settings-1-stt.*`, `docs/wireframes/settings-3-tts.*` |
| 4 | 2026-12-14 | Settings is a sidebar with four sections: Speech-to-text, Text clean-up, Text-to-speech, AI model. | `docs/wireframes/settings-*.png` |
| 5 | 2026-12-14 | AI model section has a config folder field for the local CLI, because the user runs two Claude instances with separate config folders. (Lead's reading of a dictated answer.) | `docs/wireframes/settings-4-ai-model.*` |
| 6 | 2026-12-14 | Speech-to-text providers: Deepgram Flux (hosted, `flux-general-en`) and local sherpa-onnx Parakeet v2. Same as `/home/ian/.t3/projects/personal-voice-assistance`. | `docs/wireframes/settings-1-stt.*` |
| 7 | 2026-12-14 | Text-to-speech providers: Cartesia (hosted, `sonic-3.6`), local Piper/Kokoro via sherpa, and ElevenLabs. ElevenLabs is new work, not in the assistant project. | `docs/wireframes/settings-3-tts.*` |
| 9 | 2026-12-14 | The app must work on both macOS and Linux. | `docs/decisions.md` only (no plan or spec doc yet) |
| 10 | 2026-12-14 | On macOS the built-in system voice is offered as a text-to-speech provider (Mac only). Feasible: macOS exposes it to apps (AVSpeechSynthesizer / `say`). | `docs/wireframes/settings-3-tts.*` |
| 8 | 2026-12-14 | AI models for text clean-up: Claude and Codex, both through the local CLI/subscription, both in the first version. Default Claude model is Haiku 5.5. Codex is new work, not in the assistant project. | `docs/wireframes/settings-4-ai-model.*` |
