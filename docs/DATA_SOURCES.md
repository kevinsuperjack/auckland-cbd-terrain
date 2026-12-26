# Data sources

Every dataset the app displays, where it comes from, and how it is processed. Licences were checked on 26 December 2026. "Not stated" means the provider's page or service did not state a licence when checked, so ask the provider before redistributing that data.

## Summary

| Dataset | Provider | Version | Licence | File or endpoint |
| --- | --- | --- | --- | --- |
| Terrain, 1 m | LINZ | Captured 30 Apr to 27 Jun 2024 | CC BY 4.0 | `public/terrain/` |
| Terrain, surrounding area | Terrain Tiles (LINZ 8 m DEM, 2012) | Live | CC BY 3.0 NZ | AWS open data |
| Base map, 3D buildings | OpenFreeMap, OpenMapTiles, OpenStreetMap | Live | ODbL (map data) | `tiles.openfreemap.org` |
| Walking network | Overture Maps, from OpenStreetMap | 2026-12-16.0 | ODbL | `public/data/street-network.json` |
| Bike lanes | Overture Maps, from OpenStreetMap | 2026-12-16.0 | ODbL | `public/data/bike-lanes.json` |
| Places | Overture Maps | 2026-12-16.0 | Varies by contributor | `public/data/places.json` |
| Schools, enrolment zones | Ministry of Education, Eagle Technology | Live | Not stated | ArcGIS Online |
| Childcare centres | Education Counts, Ministry of Education | Retrieved 26 Dec 2026, rolls 1 Jul 2025 | Not stated | `public/data/childcare.json` |
| Flood and coastal areas | Auckland Council | Live | Not stated on the pages checked | ArcGIS Online |
| Area rents | Tenancy Services (MBIE) | Latest quarter Jul to Sep 2026 | CC BY 3.0 NZ | `src/data/area-rents.json` |
| Area boundaries | Stats NZ, Statistical Area 2, 2018 | 2018 | Confirm with Stats NZ | `src/data/area-rents.json` |
| Apartment buildings | LINZ through OpenAddresses, OpenStreetMap, Overture Maps | 2026-12-16.0 | CC BY 4.0 (addresses), ODbL (buildings) | `src/data/buildings.json` |
| Campuses | Each institution's website or NZQA | Checked 26 Dec 2026 | Facts, with links | `src/data/campuses.json` |
| Volcanoes | Published references | Compiled Dec 2026 | Facts, with links | `src/data/volcanoes.ts` |

"Bundled" data is stored in this repository. "Live" data is requested by the browser when the app needs it.

## Terrain

**Source:** [Auckland Part 1 LiDAR 1 m DEM (2024)](https://catalogue.data.govt.nz/dataset/auckland-part-1-lidar-1m-dem-20241), Toitū Te Whenua Land Information New Zealand (LINZ).

| Property | Value |
| --- | --- |
| Download location | `https://nz-elevation.s3-ap-southeast-2.amazonaws.com/auckland/auckland-part-1_2024/dem_1m/2193/` |
| Resolution | 1 m, bare ground |
| Horizontal reference | NZTM2000 (EPSG:2193) |
| Vertical reference | NZVD2016 |
| Stated accuracy | 0.035 m RMS vertical on clear ground |

**Processing:** `scripts/terrain/build.py` clips and checks the elevation model, masks water, and writes 226 Terrarium-encoded tiles at zoom 12 to 16. In the last build, tile heights matched the LiDAR at 200 street points with a median difference of 0.01 m.

**Outside the LiDAR area:** the app loads coarser [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) from `https://s3.amazonaws.com/elevation-tiles-prod/terrarium`. These are for display. See the [provider's attribution list](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

## Base map and buildings

**Source:** [OpenFreeMap](https://openfreemap.org/) "Liberty" style, `https://tiles.openfreemap.org/styles/liberty`. It uses the [OpenMapTiles](https://www.openmaptiles.org/) schema and [OpenStreetMap](https://www.openstreetmap.org/copyright) data.

**Limits:** building heights come from OpenStreetMap and may be missing or approximate.

## Walking network

**Source:** [Overture Maps transportation theme](https://docs.overturemaps.org/guides/transportation/), release 2026-12-16.0, built from OpenStreetMap.

**Processing:** each street is split into short sections, given LiDAR heights, and measured for slope over a 10 m window. Mapped steps are flagged so routes avoid them. Heights on bridges and in tunnels are interpolated between the ends, because LiDAR records the ground below.

**Contents:** 42,255 points, 45,929 sections and 6,507 ways, covering longitude 174.748 to 174.790 and latitude -36.866 to -36.837.

**Limits:** sections steeper than 25% are usually walls or data errors. The app marks them for checking in person.

## Bike lanes

**Source:** the same Overture release as the walking network.

**Contents:** 279 line sections, each marked as a bike lane or a path shared with walkers.

**Limits:** lanes marked only with paint are not included. Compare with the [Auckland Transport cycling maps](https://at.govt.nz/cycling-walking/maps-rides/).

## Places

**Source:** [Overture Maps places theme](https://docs.overturemaps.org/guides/places/), release 2026-12-16.0.

**Processing:** the build script keeps listings with a confidence of 0.85 or higher, sorts them into categories, and removes duplicates. The result has 1,286 places.

**Licence:** contributors use different licences, including CDLA Permissive 2.0 and Apache 2.0. See [Overture attribution](https://docs.overturemaps.org/attribution).

## Schools and enrolment zones

**Source:** Ministry of Education data, published on ArcGIS Online by Eagle Technology.

- [Schools directory service](https://services.arcgis.com/XTtANUDT8Va4DLwI/ArcGIS/rest/services/Schools_Directory_New_Zealand/FeatureServer)
- [School zone boundaries service](https://services.arcgis.com/XTtANUDT8Va4DLwI/ArcGIS/rest/services/NZ_School_Zone_boundaries/FeatureServer)
- [Official enrolment zone information](https://www.educationcounts.govt.nz/data-services/school-enrolment-zones)

**Limits:** the publisher says the zone shapes are generalised and do not fully represent the official boundaries. Within 75 m of a boundary, the app tells the user to ask the school.

## Childcare centres

**Source:** [Education Counts early childhood services directory](https://www.educationcounts.govt.nz/directories/early-childhood-services).

**Contents:** 49 centres in and around the city centre, with licensed places, places for under-twos, rolls and 20 Hours ECE status.

**Limits:** hospital and home-based services are left out. The source has no vacancy information.

## Flood and coastal areas

**Source:** [Auckland Council open data](https://www.aucklandcouncil.govt.nz/en/geospatial/council-open-data.html), requested live because the council revises it.

| Label in the app | Council service |
| --- | --- |
| Flood plain | [Flood_Plains](https://services1.arcgis.com/n4yPwebTjJCmXB6W/ArcGIS/rest/services/Flood_Plains/FeatureServer) |
| Ponding if drains block | [Flood_Prone_Areas](https://services1.arcgis.com/n4yPwebTjJCmXB6W/ArcGIS/rest/services/Flood_Prone_Areas/FeatureServer) |
| Main stormwater path | [Overland_Flow_Paths](https://services1.arcgis.com/n4yPwebTjJCmXB6W/ArcGIS/rest/services/Overland_Flow_Paths/FeatureServer), larger catchments only |
| Storm tide today | [Coastal_Inundation_1_AEP](https://services1.arcgis.com/n4yPwebTjJCmXB6W/ArcGIS/rest/services/Coastal_Inundation_1_AEP/FeatureServer) |
| Storm tide, sea 1 m higher | [Coastal_Inundation_1_AEP_1m_sea_level_rise](https://services1.arcgis.com/n4yPwebTjJCmXB6W/ArcGIS/rest/services/Coastal_Inundation_1_AEP_1m_sea_level_rise/FeatureServer) |

**How results are worded:** "inside" means the apartment's pin is within a mapped area. "Close" means within 50 m, or within 20 m of a main stormwater path.

**Limits:** the maps describe areas, not a building or floor. The council explains [how to check a property's flood risk](https://aucklandcouncil.govt.nz/en/environment/looking-after-aucklands-water/flooding-blockages/check-flood-risks-before-buy-build.html).

## Area rents

**Source:** [Tenancy Services rental bond data](https://www.tenancy.govt.nz/about-tenancy-services/data-and-statistics/rental-bond-data/), Ministry of Business, Innovation and Employment, joined to [Stats NZ](https://datafinder.stats.govt.nz/) Statistical Area 2 (2018) boundaries.

**Contents:** the median, lower quartile and upper quartile weekly rent for apartments with one to three bedrooms, in 20 areas.

**Limits:** the figures cover new bonds, not current advertisements. The app warns the user when a figure rests on fewer than 12 bonds.

## Apartment buildings

**Sources:** LINZ street addresses through [OpenAddresses](https://openaddresses.io/), building shapes and types from [OpenStreetMap](https://www.openstreetmap.org/copyright), and place names, all from [Overture Maps](https://overturemaps.org/) release 2026-12-16.0.

**Area:** the suburbs Auckland Central and Viaduct Basin.

**Processing:**

1. Find street addresses with six or more unit numbers.
2. Merge addresses that belong to the same building.
3. Use the mapped building type, building name, unit count per floor and businesses at the address to separate homes from offices, hotels and student housing.
4. Keep the 194 buildings that are, or are likely to be, apartments people can rent. Buildings marked "probably apartments" in the app are not confirmed by the map data.

**Limits:**

- A building on the list doesn't mean a unit there is for rent.
- Unit counts are approximate. They can include car parks and shops.
- Buildings with fewer than six units, or without unit numbers in the address data, are missing.
- Hotels and serviced apartments are left out, although some of their units are rented long term.
- Names come from OpenStreetMap and Overture Maps, and some can be out of date.

## Campuses

The list covers universities, polytechnics and colleges with a site in or beside the city centre. Each address was checked on the linked page, except where noted below.

| Campus | Address |
| --- | --- |
| [University of Auckland, City Campus](https://www.auckland.ac.nz/en/on-campus/our-campuses/getting-around.html) | 22 Princes Street |
| [University of Auckland, Engineering](https://www.auckland.ac.nz/en/engineering/about-the-faculty/our-faculty/location-and-campuses.html) | 20 Symonds Street |
| [University of Auckland, Business School](https://www.auckland.ac.nz/en/business/about-business-school/our-faculty/maps-and-location.html) | 12 Grafton Road |
| [University of Auckland, Grafton Campus](https://www.auckland.ac.nz/en/on-campus/our-campuses/getting-around.html) | 85 Park Road |
| [AUT, City Campus](https://aut.ac.nz/about/campuses-and-locations/city-campus) | 55 Wellesley Street East |
| [University of Otago, Auckland Centre](https://otago.ac.nz/auckland-centre/contacts) | 385 Queen Street |
| [Victoria University of Wellington, Auckland](https://wgtn.ac.nz/about/campuses-facilities/campuses/auckland) | 50 Kitchener Street |
| [Otago Polytechnic and Future Skills Academy](https://auckland.op.ac.nz/about/our-campus/) | 350 Queen Street |
| [Aspire2 International](http://www.aspire2international.ac.nz/) | 62 Victoria Street West |
| [ATMC New Zealand](https://atmc.ac.nz/) | 161 Hobson Street |
| [EIT Auckland](https://www.eit.ac.nz/campus/auckland/) | 238 Queen Street |
| [ICL Graduate Business School](https://www.nzqa.govt.nz/providers/details.do?providerId=754840001) | 10-14 Lorne Street |
| [Media Design School](https://www.mediadesignschool.com/contact) | 10 Madden Street |
| [New Zealand School of Tourism](https://nzschooloftourism.co.nz/campuses/auckland-city-campus) | 360 Queen Street |
| [NZMA Auckland Central](https://nzma.ac.nz/our-campuses/auckland-central-campus) | 100 Symonds Street |
| [University of Auckland International College](https://www.internationalcollege.ac.nz/contact/) | 345 Queen Street |
| [Whitecliffe](https://whitecliffe.ac.nz/contact) | 67 Symonds Street |
| [Yoobee, City Road Campus](https://www.yoobee.ac.nz/campuses/auckland) | 3 City Road |

**Positions:** map pins come from LINZ addresses and OpenStreetMap buildings, through Overture Maps. The pins for AUT, ATMC and the University of Auckland City Campus are placed at a nearby building or address.

**Limits:**

- The street addresses for the University of Auckland City and Grafton campuses come from Overture Maps listings, not from the linked page.
- Large campuses have several entrances, so the walk to a particular building can differ.
- The University of Otago and Victoria University of Wellington sites are small centres with limited teaching.
- Language schools and private training providers not listed here may also have city sites.

## Volcanoes

The facts, positions and diameters were compiled by hand from the sources below. Each volcano card links to its own sources.

- [Auckland volcanic field, Wikipedia](https://en.wikipedia.org/wiki/Auckland_volcanic_field)
- [Auckland's forgotten volcano, Science Learning Hub](https://www.sciencelearn.org.nz/resources/1425-auckland-s-forgotten-volcano)
- [Auckland volcanic field map, Science Learning Hub](https://www.sciencelearn.org.nz/image_maps/auckland-volcanic-field)
- [Pukekawa / Auckland Domain Volcano, GeoTrips](https://www.geotrips.org.nz/trip.html?id=295)
- [Geoheritage article, Springer](https://link.springer.com/article/10.1007/s12371-023-00897-8)

**Limits:** rings are drawn as circles for simplicity. The Grafton volcano's position is an estimate.

## Supporting services

| Service | Used for | Usage rules |
| --- | --- | --- |
| [Nominatim](https://operations.osmfoundation.org/policies/nominatim/) | Address search | At most 1 request per second, no autocomplete, credit required |
| [OSRM by FOSSGIS](https://routing.openstreetmap.de/about.html) | Backup route when a place is outside the bundled network | At most 1 request per second, no heavy use, credit required |
| [Open-Meteo elevation](https://open-meteo.com/en/docs/elevation-api) | Backup heights when terrain tiles are unavailable | Credit Open-Meteo and the Copernicus programme |
| Google Maps | Street View and place links the user opens | Opens in a new tab, no data is loaded into the app |

These are shared public services. A version with many users should use its own hosting or a paid provider.

## Refreshing the data

| Data | How to refresh |
| --- | --- |
| Terrain | Update `LINZ` and `SHEETS` in `scripts/terrain/build.py`, then run `npm run build-data` |
| Streets, bike lanes, places | Update `OVERTURE` in `scripts/terrain/build.py`, then run it with `--only network`, `bikes` or `places` |
| Childcare | Open the Education Counts directory, choose **Load Data**, and update `public/data/childcare.json` |
| Area rents | Download the detailed quarterly file from Tenancy Services and update `src/data/area-rents.json` |
| Apartment buildings | No script yet. Repeat the steps in [Apartment buildings](#apartment-buildings) with a newer Overture release |
| Campuses | Check each linked page and update `src/data/campuses.json` |
| Schools, floods, base map | No action. They load live |

After a refresh, run `npm test` and `npm run build`, and update the dates in this document.

## Required credits

Keep these credits visible in any published version:

- Elevation: Sourced from LINZ. CC BY 4.0
- © OpenStreetMap contributors, Overture Maps Foundation
- OpenFreeMap © OpenMapTiles, data from OpenStreetMap
- Building addresses: Sourced from LINZ through OpenAddresses. CC BY 4.0
- Rental bond data: The Ministry of Business, Innovation and Employment, CC BY 3.0 NZ
- Area boundaries: Stats NZ
- Schools and zones: Ministry of Education, Eagle Technology
- Childcare: Education Counts, Ministry of Education
- Flood and coastal data: Auckland Council
