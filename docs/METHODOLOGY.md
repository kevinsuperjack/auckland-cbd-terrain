# Methodology

How the app calculates slopes, routes and effort scores.

## Street slopes

1. The build script samples LiDAR heights along each mapped street.
2. Slope is measured over a 10 m window, which smooths out kerbs and small surface changes.
3. Heights on bridges and in tunnels are interpolated between the two ends.
4. Sections steeper than 25% are flagged for checking and left out of the nearby-street score.

| Band | Slope |
| --- | --- |
| Flat | Under 3% |
| Gentle | 3% to under 6% |
| Moderate | 6% to 10% |
| Steep | Over 10% |

The vertical exaggeration control changes only the picture. All calculations use true heights.

## Routes

Routes use Dijkstra's algorithm on the bundled walking network. Mapped steps are removed before the search starts.

Each section costs its length multiplied by a slope penalty. The route preference runs from 0 (shortest) to 1 (flattest):

```text
penalty = 0                       when slope is 2% or less
penalty = (slope - 2)^1.5 / 4     when slope is above 2%, capped at 30%
cost    = length × traffic factor × (1 + preference × penalty)
```

The traffic factor favours footpaths over the centre line of a main road. A flatter route is only offered if it doesn't climb more than the shortest route or contain more slope above 10%.

Walks start on the street named in the address when that street is within 60 m of the pin. Otherwise they start at the nearest step-free path. Walking time assumes 1.25 m/s.

If a place is outside the bundled network, the app uses a public routing service. If that also fails, it draws a straight line. Neither backup guarantees a step-free route.

## Effort score

Each apartment starts at 100 points and loses points in three groups. The score uses the route between the apartment and the chosen campus, with the preference fixed at 0.5, so moving the route slider never changes a grade.

| Group | Points lost | Maximum |
| --- | --- | --- |
| Nearby streets | 2 for each 1% that the 90th-percentile slope within 150 m exceeds 4% | 20 |
| Climb home | 0.75 for each metre climbed on the way back | 30 |
| Steepness of the walk | 1 for each 1% that the steepest climb home exceeds 8%, plus 4 for each 100 m above 6%, plus 8 for each 100 m above 10% | 50 |

| Grade | Score |
| --- | --- |
| A | 85 to 100 |
| B | 70 to 84 |
| C | 55 to 69 |
| D | 40 to 54 |
| F | Below 40 |

The score measures slope and climb, not distance. A long flat walk can score higher than a short steep one, so check the walk time too.

The weights are the project's own judgement. They are not an official accessibility standard.

## Everyday route

The everyday route joins the walks of an ordinary day: home, childcare, campus, childcare, supermarket, home. Childcare counts twice, for drop-off and pick-up. Either stop can be fixed to one place for every apartment, or left out.

When a stop is set to "easiest", the app compares every combination by distance plus 15 m for each metre climbed between stops. It then works out full routes for the best six and keeps the one with the highest score. A slightly better combination can be missed. Vacancies, fees and opening hours are not considered.

The score uses the same points as the effort score above, with these inputs:

- half of the climb and half of the steep metres in the whole loop, because the campus score counts one direction of a there-and-back walk
- the steepest uphill section anywhere in the loop
- the same nearby streets

## Viewing-day planner

The planner tries every order of up to eight viewings. Being on time for booked viewings comes first. After that, it picks the lowest total of walking minutes, waiting minutes, and 0.15 minutes for each metre climbed.

Each walk is rounded up to a full minute, plus five spare minutes. Viewings without a booked time start on the next five minutes. Times are Auckland time, and the calendar file is correct in any time zone.

## Other checks

- **School zones:** tests whether the pin is inside the published zone shape. Within 75 m of the edge, the result is shown as uncertain.
- **Flood areas:** measures the distance from the pin to each mapped area. See [Data sources](DATA_SOURCES.md#flood-and-coastal-areas).
- **Area rent:** compares the weekly rent with the lower and upper quartiles for the same area and bedroom count.
- **Walking distances:** nearby places and childcare are ordered by step-free distance on the network.

## Accuracy

A pin marks one point on a building, not its entrance. A route can differ from the real walk because of the entrance position, closed paths, lifts or missing map data. Check important routes in person.
