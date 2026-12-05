# Parallax

**Match the spot, not just the zoom.**  
A real-time perspective & rephotography coach built with **Gemini 4 Vision**, **Gemini 3.8 TTS Audio**, and **Google Cloud Run** for **JustBuildLah with Gemini 4 (Technical Developers Track, Singapore 2026)**.

* **Live App (Google Cloud Run):** https://parallax-153264101156.asia-southeast1.run.app
* **Demo Video (YouTube):** https://youtu.be/Kp0AQYVPH7Y
* **License:** [MIT](./LICENSE)

---

## The Problem

When photographers or travelers try to recreate a reference photo at a real-world landmark, zooming in from the wrong standing spot never reproduces the shot: zooming scales foreground and background together, whereas **moving your feet** changes the relative scale between near and far objects (parallax).

Grounded in projective geometry and computational rephotography, Parallax separates **camera distance** from **focal length (zoom)** using two rigid landmarks at different depths:

$$\ln\!\left(\frac{S_{\text{near}}}{S_{\text{far}}}\right) = \ln\!\left(\frac{Z_f + \Delta Z}{Z_f}\right) - \ln\!\left(\frac{Z_n + \Delta Z}{Z_n}\right)$$

Because the focal-length ratio $f'/f$ cancels out completely in $S_{\text{near}} / S_{\text{far}}$, Parallax can tell you deterministically whether to **step closer**, **step back**, **zoom in/out**, or **reframe** — and speak the cue hands-free while you keep your eyes on the viewfinder.

---

## How Gemini & Google Cloud Power Parallax

| Component | Service / Model | Role |
| :--- | :--- | :--- |
| **Multimodal Landmark Matching** | **Gemini 4** (`gemini-4-hydrogen`, automatic quota failover to `gemini-3.8-flash`) | Compares the reference photo and your trial/live camera frame in a single multimodal call to locate rigid **Near** and **Far** static anchors while explicitly ignoring moving people or transient objects. |
| **Hands-Free Voice Coaching** | **Gemini 3.8 Flash-Lite TTS** (`gemini-3.8-flash-lite-tts`, fallback `gemini-3.8-flash-tts`) | Synthesizes crisp, low-latency spoken cues across supported languages with non-interrupting natural sentence queuing and in-memory WAV caching (`VoiceCueService`). |
| **Grounded Live Voice Talkback** | **Gemini 3.8 Live** (`gemini-3.8-live` via Live API) | Optional push-to-talk Q&A (*"Repeat that"* / *"Why am I moving?"*) strictly grounded in the latest deterministic scale measurements, with zero authority to invent movement or distance. |
| **Continuous Local Tracking & Pose** | Browser KLT Optical Flow + **MediaPipe Pose Landmarker** | 6 Hz local Shi-Tomasi + pyramidal Lucas-Kanade region tracking between stills (`src/shared/localOpticalFlow.ts`) plus opt-in on-device reference pose guidance (`src/shared/poseComparison.ts`). |
| **Deterministic Geometry** | TypeScript (`src/shared/geometry.ts`, `src/shared/calibration.ts`) | Computes isotropic scale ratios, parallax divergence, calibrated pinhole axial distance/zoom ($d$, $1/q$), aspect/clipping guards, and reframing vectors. |
| **Hosting & Auth** | **Google Cloud Run** (`asia-southeast1`) + Vertex AI Service Identity | Stateless HTTPS container (`PORT=8080`, non-root Node 22 multi-stage Docker build) with zero committed API keys. |

---

## Technical Merit & Verification

* **EXIF Orientation Normalization (`sharp`):** Automatically normalizes rotated mobile uploads (e.g., EXIF `Orientation=6`) into upright pixels before anchor matching so bounding boxes align cleanly across iOS, Android, and desktop cameras.
* **Rigid Static-Anchor Guards:** Rejects moving people, clipped edges, aspect-ratio mismatches, and weak depth separation before issuing coaching cues.
* **Deterministic Test Suite:** 75 unit and route tests across 10 suites (`Vitest` + `Supertest`) covering projective geometry, calibration, optical flow, pose comparison, box normalization, image EXIF handling, voice cue queuing/caching, Gemini Live talkback grounding, and Express routes.
* **Live Cloud Run Smoke Test:** `scripts/smoke-cloudrun.ts` verifies `/api/health`, an EXIF-rotated two-depth plaza comparison on `/api/compare`, and RIFF/WAVE synthesis on `/api/smoke/tts` against the live HTTPS deployment.

---

## API Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service health, active backend (`enterprise` / `developer`), and configured Gemini models |
| `GET` | `/api/sample` & `/api/sample/:slot` | Built-in two-depth reference/trial sample pair for instant testing |
| `POST` | `/api/compare` | Accepts `reference` + `trial` images, normalizes EXIF, runs Gemini 4 anchor matching, and returns geometry + guidance cue |
| `POST` | `/api/voice/cue` | Returns cached RIFF/WAVE Gemini 3.8 TTS audio for an approved deterministic `cueId` |
| `POST` | `/api/live/talkback` | Grounded push-to-talk Gemini 3.8 Live Q&A (*"Repeat that"* / *"Why am I moving?"*) |
| `POST` | `/api/smoke/tts` & `/api/smoke/live` | End-to-end Gemini 3.8 TTS and Gemini 3.8 Live audio verification endpoints |

---

## Quick Start (Local Development)

```bash
npm install
cp .env.example .env
# Configure Vertex AI ADC (enterprise mode) or GEMINI_API_KEY (developer mode)

# Run backend & frontend
npm run dev:server
npm run dev:client
```

### Typecheck, Unit Tests & Live Smoke Test

```bash
npm run typecheck
npm test
npm run smoke:cloudrun -- https://parallax-153264101156.asia-southeast1.run.app
```

---

## Deploy to Google Cloud Run

```bash
gcloud run deploy parallax \
  --source . \
  --project <YOUR_GCP_PROJECT> \
  --region asia-southeast1 \
  --allow-unauthenticated
```

*No secrets are stored in this repository. Use Cloud Run Service Identity (Vertex AI `enterprise` mode) or inject `GEMINI_API_KEY` via Google Cloud Secret Manager.*

---

## Repository Layout

* `src/client/` — React 19 + Vite web app, viewfinder canvas, live camera capture, and voice player
* `src/server/` — Express 5 API, `sharp` EXIF normalizer, Gemini 4 & Gemini 3.8 TTS client, and in-memory voice cue cache
* `src/shared/` — Projective geometry solver, calibration math, bounding-box utilities, and deterministic cue phrases
* `tests/` — Vitest unit and HTTP route test suite
* `scripts/smoke-cloudrun.ts` — End-to-end live Cloud Run verification script
* `ios/Parallax/` — Native SwiftUI + ARKit iPhone companion app connected to the Cloud Run backend
* `video/` — Coded 1080p30 submission explainer generator (`sharp` + `ffmpeg`, zero API credits)
