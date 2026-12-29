# Privacy

What the app stores, what it sends, and how to publish it safely.

## Stored on the user's device

| Data | Where |
| --- | --- |
| Viewing status, ratings and notes | Browser local storage |
| Viewing photos | Browser IndexedDB |
| Viewing-day plan | Browser local storage |
| Everyday route choices, including the childcare centre | Browser local storage |
| Chosen campus | Browser local storage |
| Side panel setting | Browser local storage |

The app has no accounts, analytics or server. Clearing the browser's data deletes these records. **Save backup** and **Load backup** move them between devices.

A copied link includes the chosen campus, apartment and destination. It never includes a viewing-day plan or the everyday route choices. The planner's calendar file holds apartment addresses and times, and is saved only to the user's downloads.

## Sent to other services

| Action | What is sent | To |
| --- | --- | --- |
| Viewing the map | The map area on screen | OpenFreeMap, AWS Terrain Tiles |
| Showing schools or flood maps | A request for the whole central area | ArcGIS Online |
| Searching for an address | The text the user typed | Nominatim |
| Routing outside the mapped network | Start and end coordinates | OSRM by FOSSGIS |
| Backup height lookup | Coordinates along the route | Open-Meteo |
| Opening Street View or a place link | The location or place name | Google Maps |

Each service also receives the user's IP address, as any website does.

## What must not be committed or published

Personal listings and settings belong in `src/data/private/`. Git ignores that folder, and `npm run build` leaves it out. Everything else in `src/data/` is bundled into the public site.

`npm run dev` and `npm run build:personal` do include the private folder. Don't publish `dist-personal/` or share a development server. Hiding a field on screen doesn't remove it from the site's code, and `mode=public` only hides fields on screen.

Keep these out of a public repository and a public site:

- personal notes, budgets, move-in dates and application status
- names, phone numbers and email addresses of agents or other contacts
- spreadsheet IDs, access tokens and private links
- viewing records, photos and backup files
- local listing exports

## Publishing checklist

1. Check that `git status` and `git ls-files` don't list anything in `src/data/private/`.
2. Review `src/data/destinations.json` for places that reveal someone's routine.
3. Keep spreadsheet IDs and budget settings in `src/data/private/settings.json`.
4. Run `npm run build`, not `npm run build:personal`, and search `dist/` for names, phone numbers, email addresses and notes.
5. Check the Git history. Deleting a file in a new commit doesn't remove it from earlier commits. For a public release, start a new repository from the cleaned files.
6. Keep the credits in [Data sources](DATA_SOURCES.md#required-credits).
