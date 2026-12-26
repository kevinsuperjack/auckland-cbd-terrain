export interface Volcano {
  id: string;
  name: string;
  /** hidden = built over, buried or quarried away */
  hidden: boolean;
  lng: number;
  lat: number;
  age: string;
  summary: string;
  erupted: string;
  today: string;
  caveat?: string;
  /** Circles drawn on the map. Diameters are published figures; the circular shape is a simplification. */
  rings: { diameterM: number; label: string }[];
  sources: { label: string; url: string }[];
}

const FIELD = { label: 'Auckland volcanic field (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Auckland_volcanic_field' };
const FORGOTTEN = {
  label: "Auckland's forgotten volcano (Science Learning Hub)",
  url: 'https://www.sciencelearn.org.nz/resources/1425-auckland-s-forgotten-volcano',
};

export const VOLCANOES: Volcano[] = [
  {
    id: 'albert-park',
    name: 'Albert Park Volcano',
    hidden: true,
    lng: 174.767263,
    lat: -36.848585,
    age: 'About 145,000 years',
    summary: 'A small volcano beside the Queen Street valley. Its cone was almost entirely quarried away by 1869.',
    erupted:
      'Wet explosions laid down up to 8 m of ash, then a small scoria cone grew. Lava ran down the Queen Street valley and dammed the Waihorotiu Stream. The swamp behind it became the flat ground between Victoria and Wellesley Streets.',
    today: 'City streets and buildings. The hill of Albert Park itself is an older sandstone ridge, not the cone.',
    caveat: 'No published diameter was found, so only the location is shown.',
    rings: [],
    sources: [{ label: 'Albert Park Volcano (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Albert_Park_Volcano' }, FIELD],
  },
  {
    id: 'grafton',
    name: 'Grafton Volcano',
    hidden: true,
    lng: 174.7715,
    lat: -36.862,
    age: 'About 106,500 years',
    summary: 'A crater under Auckland Hospital and Grafton, first recognised as a separate volcano in 2010.',
    erupted:
      'An explosion crater filled with a lava lake at least 50 m thick, with scoria cones at two vents inside it.',
    today:
      'Mostly buried under 2 to 10 m of ash from the neighbouring Domain volcano, then built over. Outhwaite Park, on one of the vents, is the open part.',
    caveat:
      'Position estimated from the two published vent sites, Outhwaite Park and the east end of the hospital. Sources give the crater as 600 m or about 1 km wide; 600 m is drawn.',
    rings: [{ diameterM: 600, label: 'Crater' }],
    sources: [{ label: 'Grafton Volcano (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Grafton_Volcano' }, FORGOTTEN, FIELD],
  },
  {
    id: 'pukekawa',
    name: 'Pukekawa / Auckland Domain',
    hidden: true,
    lng: 174.775808,
    lat: -36.859158,
    age: 'About 106,000 years',
    summary: 'The Domain is a volcano. The playing fields are the crater floor, and the Museum stands on the rim.',
    erupted:
      'Explosions through the edge of the slightly older Grafton volcano built a ring of ash about 1 km across. A small scoria cone, Pukekaroro, then formed in the crater.',
    today: 'Easy to walk on without noticing. Layers of ash show beside the Lovers Lane track, and the duck ponds are fed by springs.',
    caveat: 'One source says this volcano has not been directly dated.',
    rings: [{ diameterM: 1000, label: 'Ash ring' }],
    sources: [{ label: 'Pukekawa/Auckland Domain Volcano (GeoTrips)', url: 'https://www.geotrips.org.nz/trip.html?id=295' }, FORGOTTEN, FIELD],
  },
  {
    id: 'te-pou-hawaiki',
    name: 'Te Pou Hawaiki',
    hidden: true,
    lng: 174.766726,
    lat: -36.88247,
    age: 'At least 28,000 years',
    summary: 'A small scoria cone near Maungawhau / Mount Eden that has been quarried away.',
    erupted: 'A low scoria cone only 100 to 150 m across.',
    today: 'A three-storey car park on Epsom Avenue.',
    caveat: 'The age is uncertain. Some estimates put it at 153,000 years or older.',
    rings: [{ diameterM: 150, label: 'Cone' }],
    sources: [{ label: 'Te Pou Hawaiki (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Te_Pou_Hawaiki' }, FIELD],
  },
  {
    id: 'maungawhau',
    name: 'Maungawhau / Mount Eden',
    hidden: false,
    lng: 174.764,
    lat: -36.877,
    age: 'About 28,000 years',
    summary: 'The highest natural point in Auckland at 196 m, and still clearly a volcano.',
    erupted: 'Two overlapping scoria cones, with lava flows later quarried for building stone.',
    today: 'The cone and crater are still standing.',
    rings: [],
    sources: [{ label: 'Auckland volcanic field map (Science Learning Hub)', url: 'https://www.sciencelearn.org.nz/image_maps/auckland-volcanic-field' }, FIELD],
  },
  {
    id: 'te-kopuke',
    name: 'Te Kōpuke / Mount St John',
    hidden: false,
    lng: 174.780196,
    lat: -36.883431,
    age: 'About 75,300 years',
    summary: 'A 126 m cone in Epsom whose crater can still be seen.',
    erupted: 'No eruption details were found in the sources used here.',
    today: 'The cone is still standing.',
    rings: [],
    sources: [FIELD],
  },
  {
    id: 'ohinerau',
    name: 'Ōhinerau / Mount Hobson',
    hidden: false,
    lng: 174.786156,
    lat: -36.877814,
    age: 'About 34,200 years',
    summary: 'A 143 m cone in Remuera.',
    erupted: "Lava from here was used to build St Andrew's Church in the city in 1847.",
    today: 'The cone is still standing.',
    rings: [],
    sources: [
      { label: 'Foote, Handley & Németh 2023 (Geoheritage)', url: 'https://link.springer.com/article/10.1007/s12371-023-00897-8' },
      FIELD,
    ],
  },
];

export const FIELD_NOTE =
  'Auckland sits on a field of about 53 volcanoes. Each one is considered unlikely to erupt again, but the field as a whole is still potentially active. The latest eruption, Rangitoto, was about 600 years ago.';
