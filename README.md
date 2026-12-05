# Parallax

**Photo handoff for friends, partners, and travelers.** Line up your shot, lock the framing, hand over your phone, and let Parallax guide the other person back to your viewpoint so you can be in the photo. Product sellers can reuse the same workflow to recreate a consistent product shot from a reference.

## How It Works

1. **Frame & Lock Reference:** Set up the shot and lock the reference framing (or upload an existing reference).
2. **Hand Off & Capture Trial:** Hand your phone to someone else to take a trial shot.
3. **Static Two-Depth Grounding (Gemini 4 Hydrogen):** Both upright-normalized stills are sent in a single structured request to `gemini-4-hydrogen`, which locates one rigid **foreground (near)** landmark and one rigid **background (far)** landmark across both photos while ignoring people, pose changes, reflections, and clipped edges.
4. **Deterministic Geometry & Calibration:**
   - **Qualitative Handoff Mode:** Compares apparent scale ratios $S_{\text{near}}$ and $S_{\text{far}}$ on an aspect-consistent isotropic basis (plus position/overlay agreement) to issue clear cues (e.g. *Move closer, then recheck zoom*, *Zoom out a little*, *Hold there*).
   - **Optional Calibrated Mode:** Uses user-measured reference depths $Z_{\text{near}}, Z_{\text{far}}$ with a pinhole axial solver ($d = \frac{S_{\text{near}} - S_{\text{far}}}{S_{\text{near}}/Z_{\text{near}} - S_{\text{far}}/Z_{\text{far}}}$, $q = S_i(1 - d/Z_i)$), perturbation sensitivity checks, and multi-landmark held-out consistency checks, falling back to qualitative guidance when unstable.
5. **Opt-In Gemini Voice Cues (`gemini-3.8-flash-lite-tts`):** Maps deterministic cue IDs to exact approved short phrases on the server, synthesizes single-speaker WAV audio via Gemini TTS, and caches fixed phrases for instant replay without sending photos or arbitrary text to the speech model.

## Privacy & Runtime Bounds

- **Zero server-side photo storage:** Uploads use `multer.memoryStorage()` only; images are normalized in memory with `sharp` (auto-oriented once and EXIF/GPS stripped) and never written to disk or request logs.
- **Bounded APIs:** 10 MB per-file upload limit, strict MIME validation, request timeouts, rate-limited TTS endpoints, and `Cache-Control: no-store` on `/api/*`.
- **Server-side auth only:** Uses Cloud Run Service Identity (Vertex AI IAM) or server-side secrets; no credentials are exposed to the browser.

## Architecture & Key Endpoints

- `GET /api/health` — Service status, configured vision/TTS models, and capabilities.
- `GET /api/sample` & `GET /api/sample/:slot` — Real venue sample pair (from `public/sample/{reference,trial}.jpg` when present, with built-in parallax fallback).
- `POST /api/compare` — Multipart upload (`reference`, `trial`) → EXIF normalization → single two-image Gemini request → box validation → deterministic `guidance` (`QualitativeGeometryResult`).
- `POST /api/voice/cue` — Accepts `{ cueId }` from the approved cue allowlist → returns cached `audio/wav` from `gemini-3.8-flash-lite-tts`.
- `POST /api/smoke/tts` — Bounded fixed-phrase TTS health check.

## Local Development & Tests

```bash
npm install
npm run typecheck
npm test
npm run build
```

Run locally (requires ADC / Vertex AI permissions or `GEMINI_API_KEY`):

```bash
npm run dev:server
# in a second terminal:
npm run dev:client
```

## Cloud Run Deployment

```bash
gcloud run deploy parallax \
  --source . \
  --project=<PROJECT_ID> \
  --region=asia-southeast1 \
  --service-account=<RUN_SERVICE_ACCOUNT> \
  --allow-unauthenticated \
  --set-env-vars=GEMINI_BACKEND=enterprise,GOOGLE_CLOUD_PROJECT=<PROJECT_ID>,GOOGLE_CLOUD_LOCATION=global,GEMINI_VISION_MODEL=gemini-4-hydrogen,GEMINI_TTS_MODEL=gemini-3.8-flash-lite-tts,GEMINI_TTS_FALLBACK_MODEL=gemini-3.8-flash-tts
```

Run the end-to-end Cloud Run smoke suite:

```bash
npm run smoke:cloudrun -- https://<YOUR_CLOUD_RUN_URL>
```

## License

MIT — see [LICENSE](./LICENSE).
