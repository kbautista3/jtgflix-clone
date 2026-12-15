# jtgflix-clone — daily embed-server pipeline

This repository hosts the **daily collect → verify → update** pipeline for the JtgFlix-style
streaming site (the full Next.js app lives in the local `JtgFlix-Clone/` project; this public
repo carries the data contract + automation so GitHub Actions can keep the playback sources fresh).

## What it does
- `tools/collect-embeds.js` — collect TMDB embed playback sources (seed catalog + best-effort
  discovery from public provider lists) → `data/candidates.json`.
- `tools/verify-embeds.js` — HTTP prefilter + **real headless Chromium** test on a movie sample
  (TMDB 550) and a TV sample (TMDB 1399 S1E1); writes `data/servers.json` + `data/verified.json`
  + `data/verify_status.json`. Known-good whitelist forced-kept; if fewer than `MIN_VERIFIED`
  pass, the previous `servers.json` is kept (never overwritten with junk).
- `tools/validate-servers.js` — schema gate (ids unique, movie/tv templates with `{id}/{s}/{e}`).
- `.github/workflows/verify-embeds.yml` — runs twice daily (UTC 08:00 / 20:00) + manual dispatch,
  installs Chromium, runs collect → verify → validate, then commits `data/` back.

## Data contract (`data/servers.json`)
```json
{ "sources": [
  { "id": "vidlink", "name": "VidLink Pro", "enabled": true, "verified": true,
    "movie": "https://vidlink.pro/movie/{id}",
    "tv": "https://vidlink.pro/tv/{id}/{s}/{e}?autoplay=true" }
] }
```
The site's `lib/servers.ts` renders these templates into player URLs; a bot commit + redeploy
makes new/changed sources live automatically.

## Manual run
```bash
npm install
npx playwright install chromium
npm run collect && npm run verify && npm run validate:servers
```

Local test result (2026-12-13): Cinezo Live and VidFast verified playing (movie+tv); whitelist
kept VidLink/VidSrc; `validate-servers` OK; production build (of the app project) green.

Direct-source audit (2026-12-14): headless-Chromium re-check of the `movie=550` / `tv=1399 S1E1`
samples confirmed HLS playlist capture (`mediaHits`) for all 9 previously direct sources
(cinezo, vidnest.pro, vidfast vc/net/pro/in/io/me/xyz). Added **VidRock** (`vidrock.net`, and mirror
`vidrock.to`) as a new, distinct direct upstream: its embed resolves a plain `.m3u8` on
`planetaryodyssey.xyz`, and different TMDB ids / seasons produce different stream hashes. Entries
carry `"direct_stream": true` so the TV app classifies them as 直连 (native ExoPlayer) rather than
WebView page playback. Total: 20 sources, 14 enabled, **11 direct** (goal was 10).

> Embed sources are third-party public services; availability/ads/geo vary — that's why this runs daily.


Direct-source audit (2026-12-15): re-verified all 11 direct sources with headless Chromium on both proxy (xray/SG) and direct (CN Telecom) paths — m3u8 discovery was identical. Added **VidRock** (`vidrock.net` + mirror `vidrock.to`), a distinct upstream resolving a plain `.m3u8` on planetaryodyssey.xyz with per-TMDB-id hashes. The feed now carries `"direct_stream": true` on all 11 direct entries so the TV app uses native ExoPlayer. `push-servers.js` refuses stale local copies to prevent reverting the feed. Total: 20 sources, 14 enabled, 11 direct.
