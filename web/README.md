# OpenStrap Local — Web

Private, local-first biometric command center for WHOOP exports and native Gen5 band telemetry.
React 19 + TypeScript + Vite 6, Tailwind CSS v4, uPlot, TanStack Query.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
```

The dev server proxies `/api` to the Go server at `http://localhost:8080` (see `vite.config.ts`).

## Build

```bash
npm run typecheck  # tsc --noEmit
npm run build      # typecheck + production build to dist/
```

`dist/` is served by the Go server at `/`; API calls stay on the same origin under `/api/v1`.

## Structure

- `src/pages/` — Overview, Trends, Raw Telemetry, Sleep & Workouts, Insights Studio, SQL Workbench, Data & Uploads.
- `src/components/UPlotChart.tsx` — responsive uPlot wrapper: synchronized crosshair, floating tooltip, min/max bands, provenance seams, drag-to-zoom, double-click reset.
- `src/components/DayDetailDrawer.tsx` — full day detail with hypnogram and intraday curves.
- `src/lib/api.ts` / `types.ts` — typed client mirroring `docs/API_CONTRACT.md`.
- `src/lib/hooks.ts` — TanStack Query hooks; every read path is invalidated after an upload.
- `src/index.css` — design tokens (`#07090E` canvas, matte surfaces, hairline borders, biometric palette) and custom primitives.

## Honesty rules

- `null` metrics render as `—` everywhere; never coerced to zero.
- Provenance badges distinguish **WHOOP Import** from **Native Gen5**; trend charts draw dashed seams at source/algo transitions.
- AI is off by default and BYOK only; deterministic insights are computed entirely locally.
