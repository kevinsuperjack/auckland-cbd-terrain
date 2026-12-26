# Auckland CBD 3D Terrain & Walking Gradient Explorer

An interactive, zero-API-key 3D WebGIS tool for evaluating **Auckland CBD apartment locations by real street gradient, uphill return-home climb, and family/stroller walking effort**.

Built with **Vite + React + TypeScript + Tailwind CSS + MapLibre GL JS**, using **OpenFreeMap** 3D buildings and **AWS Terrarium DEM** elevation data.

## Features

- **3D Exaggerated Terrain & Buildings:** Interactive MapLibre GL 3D terrain (`1.0×` – `4.0×` exaggeration) with toggleable 3D CBD buildings.
- **Street Slope Heatmap:** Color-coded walkable street network (`<3%` flat, `3–6%` gentle, `6–10%` moderate, `>10%` steep).
- **Walking Route Elevation Profiles:** Outbound and Return-Home elevation charts synced to the 3D map for daily destinations (campus, supermarkets, parks, Britomart, or any custom clicked pin).
- **Family / Stroller Effort Score (`0–100`, Grade `A–F`):** Ranks buildings by immediate 150m surroundings, return-home climb, and sustained steep segments.
- **Public & Property Agency Ready:** Search any Auckland CBD address, drop custom pins, import/export CSV & JSON, and toggle **Share / Agency Mode** (`?mode=public`) to hide personal budget/notes.

## Local Development

```bash
npm install
npm run dev
```

## Testing & Production Build

```bash
npm test
npm run build
```
