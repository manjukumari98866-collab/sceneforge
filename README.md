# SceneForge Prompt to Video Studio

## Run locally

1. Copy `.env.example` to `.env` in the project root.
2. Set `GEMINI_API_KEY=your_key` in `.env`.
3. Run `npm start` with Node.js 22.9 or newer.
4. Open `http://127.0.0.1:4189`.

The server listens on `127.0.0.1:4189` by default; when a hosting platform supplies `PORT`, it binds to `0.0.0.0` so external health checks and requests can reach it. Set `HOST` explicitly to override the bind address. The Gemini key is read by the local Node server and is not sent to the browser. The app and API use the same origin. Each story makes at most two Gemini model requests (`gemini-2.5-flash`, then `gemini-2.0-flash`); the response includes `apiCallCount`, and if both fail, the app uses a local story fallback. Visual matching and `/api/scene-image` use local files only, so scene visuals make no external image-provider requests. Preset directory listings, normalized prompt/tag/story match results, and image bytes use bounded in-memory caches. Unknown or unavailable local assets resolve to an available safe preset.

## Deploy to Render

The included `render.yaml` defines a free Node web service and uses `/api/health` for health checks. When deploying this repository as a regular Render web service, its injected `PORT` also makes the server bind to `0.0.0.0`. Connect the repository in Render, create the Blueprint (or set `HOST` to `0.0.0.0` in an existing service), and enter `GEMINI_API_KEY` as a secret in the Render dashboard; do not commit it. The free instance may sleep when idle and uses ephemeral storage. Local counters reset when the service restarts.

Optional analytics are disabled by default. Set a valid `GA_MEASUREMENT_ID` in `.env` to load GA4; consent defaults to denied and ads/personalization signals are disabled. Product events contain only allowlisted event names and basic scene/duration/motion metadata—never story prompts, IPs, or user identifiers. First-party counters are available at `GET /api/metrics` and stay in memory only, so they reset when the server restarts.

`GET /api/visual-tags` returns all 65 planned tags and filenames, plus an `available` flag and URL only when the corresponding file exists. To add an image, put the PNG/JPEG/WebP/SVG in `public/presets/` and add or update its entry in `public/presets/kathaai-65-asset-plan.json`. The directory index refreshes every 15 seconds and invalidates match/file caches when its contents change; missing planned files are never returned as usable image URLs.

Choose 10 seconds, 30 seconds, 1 minute, 2 minutes, or 5 minutes. The scene count scales from four to twenty scenes and each normalized blueprint's scene durations sum to the selected duration. Each scene includes the same locked character, background and visual tag, motion, narration, duration, and a matched visual.

Playback uses per-scene motion, captions, browser speech when available, and timed progression when speech synthesis is unavailable. A failed image URL falls back to a local cinematic visual without a yellow placeholder. MP4 export is implemented with `ffmpeg-static`; local SVG presets are rasterized by the browser for export.

You can attach up to three JPG, PNG, or WebP reference images with a story prompt. The browser resizes them to at most 1024 px before upload, and the Gemini story request uses them as visual references. If Gemini is unavailable, the local text fallback cannot inspect attached images.

The app's **Download SceneForge 65-image prompt plan** link exports `public/presets/kathaai-65-asset-plan.json`. It contains the 65 filenames and visual tags, per-image prompts, a shared style and character bible, batch settings, and quality checks. It is a prompt/production plan: image files must still be generated and reviewed before they are added to the live preset catalogue.

Run `npm test` to verify scene durations, visual matching, image validation, and image-download fallback behavior. Gemini and browser speech support depend on network and browser availability; the local visuals and player remain usable without either.