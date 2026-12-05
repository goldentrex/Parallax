# Parallax Submission Video Generator

Renders a **1080p30 H.264 MP4** combining coded motion-graphics explainers (52s total) with your real recorded live demo on Cloud Run — using **zero Gemini/GCP API credits**.

## Quick Start

1. **Render the coded scenes + preview MP4:**
   ```bash
   npx tsx video/build-video.ts
   ```
   Output: `video/output/parallax-submission.mp4`

2. **Add your live demo recording (up to 2m 08s to stay under the 3:00 cap):**
   Drop your screen/phone recording into `video/input/live-demo.mov` (or `.mp4` / `.webm`), then re-stitch in ~5 seconds without re-rendering the coded scenes:
   ```bash
   npx tsx video/build-video.ts --skip-coded
   ```
   Or pass any path directly:
   ```bash
   npx tsx video/build-video.ts --skip-coded --demo ~/Desktop/parallax-demo.mov
   ```
