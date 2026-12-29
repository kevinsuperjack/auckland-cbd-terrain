# Auckland CBD Terrain Explorer

An interactive 3D map for comparing central Auckland apartments by how hard the walk home is. It combines 1 m LiDAR terrain, a step-free walking network, and public data on schools, childcare, flooding, rent, bike lanes and nearby places.

The app runs entirely in the browser. It needs no API keys and has no backend.

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Data sources](#data-sources)
- [Project structure](#project-structure)
- [Rebuilding the map data](#rebuilding-the-map-data)
- [Deployment](#deployment)
- [Privacy](#privacy)
- [Known limits](#known-limits)
- [Documentation](#documentation)
- [Licence and attribution](#licence-and-attribution)

## Features

| Area | What it does |
| --- | --- |
| 3D terrain | LiDAR ground surface with adjustable vertical exaggeration and 3D buildings |
| Street slopes | Colours every mapped street: under 3% flat, 3–6% gentle, 6–10% moderate, over 10% steep |
| Step-free routes | Finds walking routes that avoid mapped steps, from shortest to flattest |
| Elevation profile | Shows the climb in each direction, linked to the map, with a walk-through view |
| Effort score | Grades each apartment A to F for walking with a stroller ([method](docs/METHODOLOGY.md)) |
| Buildings | Maps and scores 194 apartment buildings in the city centre |
| Campuses | Measures every score and walk from a chosen university or college campus |
| Places | Finds restaurants, cafés, groceries, parks, health services and more by step-free walking distance |
| Schools | Lists nearby schools and whether an apartment is inside each enrolment zone |
| Childcare | Lists licensed centres with places, rolls and walking distance |
| Flood maps | Shows flood plains, ponding areas, stormwater paths and coastal storm tide areas |
| Area rent | Compares a rent with recent bonds for the same bedroom count and area |
| Bike lanes | Shows separate cycleways and shared paths |
| Volcanoes | Explains the volcanoes under and around the city centre, including the buried ones |
| Everyday route | Grades a whole day as one loop: home, childcare, campus, childcare, supermarket, home ([method](docs/METHODOLOGY.md#everyday-route)) |
| Viewings | Records a checklist, ratings and photos for each viewing, stored on the user's device |
| Viewing-day planner | Orders up to eight viewings around booked times, with step-free walks, a map and a calendar file ([method](docs/METHODOLOGY.md#viewing-day-planner)) |
| Phone layout | Shows lists, routes and details as sheets that swipe away, so the map stays in view |
| Import and export | Reads and writes CSV and JSON, and shares a view by link |

## Quick start

Requirements: Node.js 22 (the version used for deployment) and npm.

```bash
npm install
npm run dev
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm test` | Run the unit tests |
| `npm run build` | Type-check and build to `dist/` |
| `npm run build:personal` | Build to `dist-personal/` with your private listings. Don't publish it |
| `npm run preview` | Serve the production build locally |
| `npm run build-data` | Rebuild terrain, streets, places and bike lanes (needs Python) |

### Your own listings

The app opens with the building list. To add your own listings, import a CSV or JSON file in the app. To load them every time, save them as `src/data/private/apartments.json`. Git ignores that folder, and `npm run build` leaves it out. See [Private data](docs/ARCHITECTURE.md#private-data).

## Data sources

This is a summary. [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md) has the exact endpoints, dates, licences, processing steps and limits.

| On the map | Source | Loaded |
| --- | --- | --- |
| Terrain and slopes | [LINZ Auckland Part 1 LiDAR 1 m DEM (2024)](https://catalogue.data.govt.nz/dataset/auckland-part-1-lidar-1m-dem-20241) | Bundled |
| Terrain outside the LiDAR area | [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) | Live |
| Base map and 3D buildings | [OpenFreeMap](https://openfreemap.org/), from [OpenStreetMap](https://www.openstreetmap.org/copyright) | Live |
| Walking network, bike lanes, places | [Overture Maps](https://overturemaps.org/) release 2026-12-16.0 | Bundled |
| Schools and enrolment zones | Ministry of Education data, [published by Eagle Technology](https://services.arcgis.com/XTtANUDT8Va4DLwI/ArcGIS/rest/services/Schools_Directory_New_Zealand/FeatureServer) | Live |
| Childcare centres | [Education Counts early childhood directory](https://www.educationcounts.govt.nz/directories/early-childhood-services) | Bundled |
| Flood and coastal areas | [Auckland Council open data](https://www.aucklandcouncil.govt.nz/en/geospatial/council-open-data.html) | Live |
| Area rent | [Tenancy Services rental bond data](https://www.tenancy.govt.nz/about-tenancy-services/data-and-statistics/rental-bond-data/) and [Stats NZ](https://datafinder.stats.govt.nz/) area boundaries | Bundled |
| Apartment buildings | [LINZ addresses](https://data.linz.govt.nz/) through [OpenAddresses](https://openaddresses.io/), OpenStreetMap and Overture Maps | Bundled |
| Campuses | [Official campus pages](docs/DATA_SOURCES.md#campuses) | Bundled |
| Volcanoes | Published references listed on each volcano card | Bundled |
| Address search | [Nominatim](https://nominatim.org/) | Live |

## Project structure

```text
├── docs/                     Project documentation
├── public/
│   ├── data/                 Street network, places, bike lanes, childcare
│   └── terrain/              LiDAR terrain tiles, zoom 12 to 16
├── scripts/
│   ├── sync-gsheet.mjs       Optional import from a spreadsheet
│   └── terrain/build.py      Terrain and map data pipeline
└── src/
    ├── components/           Map, panels and dialogs
    ├── data/                 Buildings, campuses, destinations, area rents, volcanoes
    │   └── private/          Your listings and settings, ignored by Git
    ├── lib/                  Routing, scoring, data loading and import logic
    │   └── __tests__/        Unit tests
    └── types/                Shared TypeScript types
```

Built with React 18, TypeScript, Vite 6, Tailwind CSS 3 and MapLibre GL JS 4. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Rebuilding the map data

You only need this to change the map area or to move to newer source data. The built files are already in the repository.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r scripts/terrain/requirements.txt
npm run build-data
```

The script downloads the sources, writes the results to `public/`, and saves a quality report to `data/qa_report.md`. To rebuild one part, run `python3 scripts/terrain/build.py --only network` (or `places`, or `bikes`).

Childcare and area rents have no build script yet. [Refresh them by hand](docs/DATA_SOURCES.md#refreshing-the-data).

## Deployment

`npm run build` creates a static site in `dist/` that any static host can serve. `netlify.toml` contains the Netlify settings.

**Before you publish, read [docs/PRIVACY.md](docs/PRIVACY.md).** `npm run build` leaves out `src/data/private/`. Everything else in `src/data/` becomes part of the public site.

## Privacy

Viewing notes, ratings and photos stay in the user's browser. The app has no accounts, analytics or server. Some features contact public map services, and address search sends the text the user types. [docs/PRIVACY.md](docs/PRIVACY.md) lists what is stored and sent.

## Known limits

- Slopes describe the ground surface. Kerbs, lifts, building entrances and temporary works are not mapped.
- "Step-free" means no steps are mapped on the route. Check it in person before relying on it.
- School zone shapes are simplified. Confirm an address with the school.
- Flood maps describe areas, not individual buildings or floors. They are not a property report.
- Bike lanes marked only with paint are not included.
- Place listings can be out of date.
- The building list shows where apartments are, not what is for rent. Buildings with fewer than six numbered units are missing.

## Documentation

| Document | Contents |
| --- | --- |
| [Data sources](docs/DATA_SOURCES.md) | Every dataset, endpoint, licence, processing step and refresh method |
| [Methodology](docs/METHODOLOGY.md) | How slopes, routes and effort scores are calculated |
| [Architecture](docs/ARCHITECTURE.md) | How the code is organised and how data moves through it |
| [Privacy](docs/PRIVACY.md) | What is stored, what is sent, and how to publish safely |

## Licence and attribution

This repository does not have a software licence yet, so no permission to reuse the code is given.

The data belongs to its providers and keeps its own licence. Any published version must keep the credits in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md#required-credits).
