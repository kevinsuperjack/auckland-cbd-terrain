# Architecture

The app is a static single-page site. All routing, scoring and filtering happens in the browser.

## Data flow

```mermaid
flowchart LR
  A[LINZ LiDAR] --> B[build.py]
  C[Overture Maps] --> B
  B --> D[Terrain tiles and JSON in public/]
  D --> E[Browser app]
  F[Live services: base map, schools, floods, address search] --> E
  E <--> G[Browser storage: viewings and photos]
```

## Technology

| Layer | Tool |
| --- | --- |
| Interface | React 18, TypeScript, Tailwind CSS 3 |
| Map | MapLibre GL JS 4 |
| Build and tests | Vite 6, Vitest 2 |
| Data pipeline | Python with rasterio, pyproj, shapely and pyarrow |
| Hosting | Any static host, with Netlify settings included |

## Main modules

| File | Responsibility |
| --- | --- |
| `src/App.tsx` | Application state, shared links and layout |
| `src/components/TerrainMap3D.tsx` | Map, layers, routes and walk-through view |
| `src/components/ApartmentSidebar.tsx` | Apartment list, filters and details |
| `src/components/ElevationProfilePanel.tsx` | Elevation chart and route controls |
| `src/components/Sheet.tsx` | One panel in two forms: a draggable bottom sheet on a phone, a side panel on a computer |
| `src/lib/sheet.ts` | Decides where a dragged sheet comes to rest |
| `src/lib/network.ts` | Walking network and step-free routing |
| `src/lib/gradient.ts` | Slope bands, elevation profiles and effort score |
| `src/lib/routing.ts` | Backup routing outside the bundled network |
| `src/lib/terrainProtocol.ts` | Bundled LiDAR tiles, with public tiles elsewhere |
| `src/lib/buildings.ts` | Building list, and matching a listing to its building |
| `src/lib/useBatched.ts` | Scores long lists in short bursts, so the page keeps responding |
| `src/lib/campuses.ts` | Campus list and the user's saved choice |
| `src/lib/places.ts` | Place categories, filters and distances |
| `src/lib/schools.ts` | School and enrolment zone loading |
| `src/lib/childcare.ts` | Childcare parsing and distances |
| `src/lib/flood.ts` | Flood layer loading and distance checks |
| `src/lib/areaRent.ts` | Rent comparison |
| `src/lib/bikeLanes.ts` | Bike lane grouping |
| `src/lib/geocoding.ts` | Address search |
| `src/lib/csv.ts`, `importMerge.ts` | Import, export and merging |
| `src/lib/viewings.ts`, `photoStore.ts` | Viewing records and photos on the device |
| `src/lib/viewingDay.ts` | Order and times for a day of viewings, and the calendar file |
| `src/lib/everyday.ts` | Everyday route: choosing stops, joining walks and scoring the loop |
| `src/components/DayPlanner.tsx` | Viewing-day planner, a tab in the Viewings window |
| `src/components/RouteLegs.tsx` | Walk list and settings for routes with several stops |

## Adding apartments

Import a CSV or JSON file in the app, or save a JSON file as `src/data/private/apartments.json`. The `Apartment` type in `src/types/index.ts` defines the fields.

A CSV can use these column names, among others:

```csv
Name,Address,Weekly Rent (NZD),Layout,Lat,Lng
Example Apartments,1 Example Street,500,"2 Bed, 1 Bath",-36.8500,174.7650
```

## Private data

`src/data/private/` holds personal files and is ignored by Git. Both files are optional.

| File | Contents |
| --- | --- |
| `apartments.json` | An array of `Apartment` objects |
| `settings.json` | `weeklyCapNzd` (weekly budget), `defaultCampusId` and `spreadsheetId` |

A small plugin in `vite.config.ts` loads them as `virtual:private-data`:

| Command | Private data |
| --- | --- |
| `npm run dev`, `npm test` | Included when the files exist |
| `npm run build` | Never included |
| `npm run build:personal` | Included, for use on your own device |

Without private data, the app opens with the building list and hides the budget filter.

## Shared links

| Parameter | Meaning |
| --- | --- |
| `mode=public` | Opens the view with private fields hidden on screen |
| `shared=1` | Opens a shared view, with private fields hidden on screen |
| `apt` | Selected apartment |
| `list` | `buildings` opens the building list |
| `campus` | Campus used for scores and walk times |
| `dest` | Selected destination, or `everyday` for the everyday route |
| `dir` | `return` shows the walk home |
| `pref` | Route preference |

Hidden fields are still in the site's code. See [Privacy](PRIVACY.md).

## Design rules

- Never route over mapped steps.
- Show missing or uncertain data as uncertain, never as good news.
- Request area-wide data from public services, so an apartment address isn't sent.
- The phone layout is used below 768 px wide or 500 px high, so it also covers a phone on its side, where sheets become a column at the left. The rule is in `tailwind.config.js` (`md`), `src/components/Sheet.tsx` and `src/index.css`; change all three together.
- Keep the app usable on a phone:
  - Show one sheet at a time, and open it no taller than about half the screen.
  - Let people close a sheet by its button, a swipe down, a tap on the map or a second tap on its tab.
  - Make touch targets at least 44 px high, and form text at least 16 px so an iPhone doesn't zoom in.
- Keep private information out of public exports.

## Tests

`npm test` runs the unit tests in `src/lib/__tests__/`. They use made-up listings and cover slopes, routing, scoring, terrain decoding, import and export, and the data features. Run `npm test` and `npm run build` before each release.
