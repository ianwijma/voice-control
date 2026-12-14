# V3 local models: settings picker screenshots

Made by `pnpm task settings-shots` (`apps/desktop/src/main/dev/settings-shots.ts`), real renderer, real clicks.

| File | State | How |
| --- | --- | --- |
| `before-{stt,tts}-local.png` | before V3 UI | provider sherpa, old picker |
| `after-{stt,tts}-get.png` | nothing installed: dim rows + Get | empty `VC_MODELS_DIR`, real state |
| `after-{stt,tts}-downloading.png` | one row downloading 42 % + Cancel | **synthetic**: a `models:progress` event pushed to the window (no real download); everything else real |
| `after-{stt,tts}-installed.png` | installed: normal row, check on current | `VC_MODELS_DIR` with the real Parakeet v2, Piper lessac and Kokoro archives |
| `compare-{stt,tts}-local.png` | design wireframe (left) vs built installed state (right) | `VC_SHOTS_COMPARE` mode of the same task |

The real download path (progress, cancel, failure, restart) is covered by `apps/desktop/src/main/services/downloads.test.ts` (local HTTP server, no network).
