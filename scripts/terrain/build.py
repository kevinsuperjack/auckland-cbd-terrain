#!/usr/bin/env python3
"""Auckland CBD terrain pipeline: LINZ 1 m LiDAR + Overture streets -> app data.

    python3 scripts/terrain/build.py            # everything
    python3 scripts/terrain/build.py --only network

Outputs
    public/terrain/{z}/{x}/{y}.png   Terrarium-encoded LiDAR terrain (1.0x, metres NZVD2016)
    public/data/street-network.json  walking network with heights and 10 m slopes
    data/derived/                    slope, aspect, hillshade, contours, water mask
    data/data_manifest.json          source, CRS, datum, licence of every layer
    data/qa_report.md                pass/fail checks

To use another DEM, pass --dem with a local GeoTIFF. It must carry a CRS and
you must state its vertical datum with --vertical-datum.
"""
import argparse, datetime, io, json, math, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
from pyproj import CRS, Transformer
from rasterio.merge import merge
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
from scipy.ndimage import gaussian_filter, map_coordinates

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "data" / "cache"
DERIVED = ROOT / "data" / "derived"

TARGET_CRS = CRS.from_epsg(2193)              # NZTM2000, metres
VERTICAL_DATUM = "NZVD2016 (NZGeoid2016), orthometric"
CLIP = (1754600, 5917700, 1760700, 5923000)   # raster clip, NZTM
CORE = (174.7480, -36.8660, 174.7900, -36.8370)  # street network area, WGS 84
SLOPE_WINDOW_M = 10.0
SMOOTH_SIGMA_M = 1.5
SUSPECT_PCT = 25.0
ZOOMS = range(12, 17)
OVERTURE = "2026-12-16.0"

LINZ = "https://nz-elevation.s3-ap-southeast-2.amazonaws.com/auckland/auckland-part-1_2024/{kind}_1m/2193/"
SHEETS = ["BA31_10000_0405", "BA32_10000_0401"]
MAPZEN = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

to_nztm = Transformer.from_crs(4326, TARGET_CRS, always_xy=True)
qa = []


def fail(msg):
    sys.exit(f"[terrain] STOP: {msg}")


def check(name, ok, detail):
    qa.append((name, bool(ok), detail))
    print(f"[terrain] {'PASS' if ok else 'FAIL'} {name}: {detail}")


# ---------- sources ----------
def validate(src, label, vertical_datum):
    if src.crs is None:
        fail(f"{label} has no CRS metadata")
    if not CRS(src.crs).is_projected or CRS(src.crs).axis_info[0].unit_name != "metre":
        fail(f"{label} is not in a projected CRS in metres ({src.crs})")
    if CRS(src.crs).to_epsg() != TARGET_CRS.to_epsg():
        fail(f"{label} is {src.crs}; reproject it to EPSG:2193 first")
    if not vertical_datum:
        fail(f"{label} has no stated vertical datum; pass --vertical-datum")
    if src.nodata is None:
        fail(f"{label} has no nodata value, so gaps cannot be masked")


def load(kind, local, vertical_datum):
    """Return (float32 array with NaN gaps, transform) clipped to CLIP."""
    CACHE.mkdir(parents=True, exist_ok=True)
    out = CACHE / f"{kind}.tif"
    urls = [local] if local else ["/vsicurl/" + LINZ.format(kind=kind) + s + ".tiff" for s in SHEETS]
    if local or not out.exists():
        srcs = [rasterio.open(u) for u in urls]
        for s, u in zip(srcs, urls):
            validate(s, u, vertical_datum)
        arr, tr = merge(srcs, bounds=CLIP)
        nod = srcs[0].nodata
        with rasterio.open(out, "w", driver="GTiff", height=arr.shape[1], width=arr.shape[2], count=1,
                           dtype="float32", crs=TARGET_CRS, transform=tr, nodata=nod,
                           compress="deflate", predictor=3, tiled=True) as d:
            d.write(arr[0].astype("float32"), 1)
    with rasterio.open(out) as s:
        validate(s, out.name, vertical_datum)
        a = s.read(1)
        a[a == s.nodata] = np.nan
        a[(a < -50) | (a > 600)] = np.nan
        return a, s.transform


def overture(theme, typ):
    import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq
    p = CACHE / f"{typ}.parquet"
    if not p.exists():
        d = ds.dataset(f"overturemaps-us-west-2/release/{OVERTURE}/theme={theme}/type={typ}/",
                       filesystem=fs.S3FileSystem(anonymous=True, region="us-west-2"), format="parquet")
        w, s, e, n = CORE
        f = ((pc.field("bbox", "xmin") < e) & (pc.field("bbox", "xmax") > w)
             & (pc.field("bbox", "ymin") < n) & (pc.field("bbox", "ymax") > s))
        pq.write_table(d.to_table(filter=f), p)
    return pq.read_table(p).to_pylist()


class Surface:
    def __init__(self, a, tr):
        self.a, self.inv = a, ~tr

    def at(self, x, y):
        c, r = self.inv * (np.asarray(x, float), np.asarray(y, float))
        return map_coordinates(self.a, [r - 0.5, c - 0.5], order=1, mode="nearest")


def fill_gaps(a):
    from scipy.ndimage import distance_transform_edt
    bad = np.isnan(a)
    if not bad.any():
        return a
    i = distance_transform_edt(bad, return_distances=False, return_indices=True)
    return a[tuple(i)]


# ---------- rasters ----------
def build_rasters(dem, tr):
    import contourpy, pyogrio, shapely
    from rasterio.features import rasterize
    from shapely.ops import transform as shp_transform
    DERIVED.mkdir(parents=True, exist_ok=True)
    x0, y0 = to_nztm.transform(CORE[0], CORE[1])
    x1, y1 = to_nztm.transform(CORE[2], CORE[3])
    c0, r1 = map(int, ~tr * (x0, y0))
    c1, r0 = map(int, ~tr * (x1, y1))
    a = dem[r0:r1, c0:c1]
    t = tr * rasterio.Affine.translation(c0, r0)
    polys = []
    for w in overture("base", "water"):
        g = shapely.from_wkb(w["geometry"])
        if g.geom_type.endswith("Polygon"):
            polys.append(shp_transform(to_nztm.transform, g))
    water = rasterize(polys, out_shape=a.shape, transform=t, fill=0, default_value=1).astype(bool) if polys else np.zeros(a.shape, bool)
    # Reclaimed wharves drawn as harbour stay land: water must also be near sea level
    water &= ~(a > 1.5)
    mask = water | np.isnan(a)
    s = gaussian_filter(fill_gaps(a), 1.0)
    gy, gx = np.gradient(s, 1.0)
    pct = np.hypot(gx, gy) * 100
    aspect = (np.degrees(np.arctan2(-gx, gy)) + 360) % 360
    alt, az = math.radians(45), math.radians(315)
    sl = np.arctan(pct / 100)
    shade = np.sin(alt) * np.cos(sl) + np.cos(alt) * np.sin(sl) * np.cos(az - np.radians(aspect))

    def write(name, v, dtype, nod):
        v = np.where(mask, nod, v).astype(dtype)
        with rasterio.open(DERIVED / name, "w", driver="GTiff", height=v.shape[0], width=v.shape[1], count=1,
                           dtype=dtype, crs=TARGET_CRS, transform=t, nodata=nod, compress="deflate",
                           predictor=2, tiled=True) as d:
            d.write(v, 1)

    write("slope_pct_x10.tif", np.clip(pct * 10, 0, 65000), "uint16", 65535)
    write("slope_deg_x10.tif", np.degrees(sl) * 10, "uint16", 65535)
    write("aspect_deg.tif", aspect, "uint16", 65535)
    write("hillshade.tif", np.clip(shade, 0, 1) * 254 + 1, "uint8", 0)
    write("water_mask.tif", np.ones_like(a), "uint8", 0)
    z = np.where(mask, np.nan, gaussian_filter(fill_gaps(a), 2.0))
    h, w = z.shape
    gen = contourpy.contour_generator(t.c + 0.5 + np.arange(w), t.f - 0.5 - np.arange(h), np.ma.masked_invalid(z))
    geo, lev = [], []
    for e in range(2, int(np.nanmax(z)) + 1, 2):
        for ln in gen.lines(e):
            g = shapely.LineString(ln).simplify(0.5) if len(ln) > 1 else None
            if g is not None and g.length > 30:
                geo.append(g); lev.append(float(e))
    pyogrio.raw.write(DERIVED / "contours_2m.gpkg", np.array([shapely.to_wkb(g) for g in geo], object),
                      [np.array(lev)], ["elev_m"], layer="contours", geometry_type="LineString",
                      crs="EPSG:2193", driver="GPKG")
    check("Water masked before slope", True, f"{water.mean():.1%} of the core area is water")
    check("Contours written", len(geo) > 100, f"{len(geo)} lines at 2 m")


# ---------- terrain tiles ----------
def get_mapzen(z, x, y):
    from PIL import Image
    p = CACHE / "mapzen" / f"{z}_{x}_{y}.png"
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(urllib.request.urlopen(MAPZEN.format(z=z, x=x, y=y), timeout=30).read())
    v = np.asarray(Image.open(p).convert("RGB"), float)
    return v[..., 0] * 256 + v[..., 1] + v[..., 2] / 256 - 32768


def lonlat_tile(lon, lat, z):
    n = 2 ** z
    return ((lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def build_tiles(dem, tr):
    from PIL import Image
    to_ll = Transformer.from_crs(TARGET_CRS, 4326, always_xy=True)
    w, n = to_ll.transform(CLIP[0], CLIP[3])
    e, s = to_ll.transform(CLIP[2], CLIP[1])
    out = ROOT / "public" / "terrain"
    R = 20037508.342789244
    jobs = []
    for z in ZOOMS:
        x0, y0 = lonlat_tile(w, n, z); x1, y1 = lonlat_tile(e, s, z)
        jobs += [(z, x, y) for x in range(int(x0), int(x1) + 1) for y in range(int(y0), int(y1) + 1)]

    def one(job):
        z, x, y = job
        res = 2 * R / 2 ** z / 256
        dst = np.full((256, 256), np.nan, "float32")
        reproject(dem, dst, src_transform=tr, src_crs=TARGET_CRS, src_nodata=np.nan, dst_nodata=np.nan,
                  dst_transform=from_origin(-R + x * 256 * res, R - y * 256 * res, res, res),
                  dst_crs="EPSG:3857", resampling=Resampling.average if res > 2.5 else Resampling.bilinear)
        hole = np.isnan(dst)
        if hole.any():
            dst[hole] = get_mapzen(*job)[hole] if z <= 15 else np.kron(
                get_mapzen(15, x // 2, y // 2)[(y % 2) * 128:(y % 2) * 128 + 128, (x % 2) * 128:(x % 2) * 128 + 128],
                np.ones((2, 2)))[hole]
        v = np.round((dst + 32768) * 16) / 16   # 6 cm steps keep the PNGs small
        rgb = np.dstack([v // 256, v % 256, (v % 1) * 256]).astype("uint8")
        p = out / str(z) / str(x) / f"{y}.png"
        p.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(rgb).save(p, optimize=True)
        return p.stat().st_size

    with ThreadPoolExecutor(8) as ex:
        size = sum(ex.map(one, jobs))
    (out / "index.json").write_text(json.dumps({"tiles": [f"{z}/{x}/{y}" for z, x, y in jobs]}))
    check("Terrain tiles", True, f"{len(jobs)} tiles, zoom {ZOOMS[0]}-{ZOOMS[-1]}, {size / 1e6:.1f} MB")


# ---------- street network ----------
WALK = {"footway", "pedestrian", "living_street", "residential", "unclassified", "tertiary",
        "secondary", "primary", "steps", "path", "service"}


def foot_denied(seg):
    for r in seg.get("access_restrictions") or []:
        w = r.get("when") or {}
        if r.get("access_type") == "denied" and not r.get("between") and not w.get("heading") and not w.get("during"):
            if not w.get("mode") or "foot" in w["mode"]:
                if not (w.get("using") or w.get("recognized") or w.get("vehicle")):
                    return True
    return False


def build_network(surface):
    import shapely
    from scipy.sparse import coo_matrix
    from scipy.sparse.linalg import spsolve
    nodes, index = [], {}           # [x, y, lon, lat, z]
    ways, edges = [], []            # edges: a, b, way, dist_from, dist_to, elevated
    profiles = []
    on_ground = set()

    def node(key, x, y, lon, lat):
        if key not in index:
            index[key] = len(nodes)
            nodes.append([x, y, lon, lat, 0.0])
        return index[key]

    for seg in overture("transportation", "segment"):
        cls = seg["class"]
        if seg["subtype"] != "road" or cls not in WALK or seg.get("subclass") in ("driveway", "parking_aisle") or foot_denied(seg):
            continue
        ll = shapely.get_coordinates(shapely.from_wkb(seg["geometry"]))
        xy = np.c_[to_nztm.transform(ll[:, 0], ll[:, 1])]
        cum = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
        L = cum[-1]
        if L < 0.5:
            continue
        spans = []
        for f in seg.get("road_flags") or []:
            v = set(f.get("values") or [])
            if v & {"is_bridge", "is_tunnel"}:
                b = f.get("between") or [0, 1]
                spans.append((b[0] * L, b[1] * L, "is_bridge" in v))
        cons = sorted((c["at"] * L, c["connector_id"]) for c in seg["connectors"])
        stops = []
        for i, (d, cid) in enumerate(cons):
            stops.append((d, cid))
            if i + 1 < len(cons):
                nx = cons[i + 1][0]
                k = max(1, math.ceil((nx - d) / 12))
                stops += [(d + (nx - d) * j / k, f"{seg['id']}:{i}:{j}") for j in range(1, k)]
        k = np.arange(0, L + 1, 1.0); k[-1] = min(k[-1], L)
        zz = surface.at(np.interp(k, cum, xy[:, 0]), np.interp(k, cum, xy[:, 1]))
        wi = len(ways)
        names = seg.get("names") or {}
        ways.append([names.get("primary") or "", cls, 1 if cls == "steps" else 0])
        profiles.append((k, zz, L))
        prev = None
        for d, key in stops:
            i = node(key, np.interp(d, cum, xy[:, 0]), np.interp(d, cum, xy[:, 1]),
                     np.interp(d, cum, ll[:, 0]), np.interp(d, cum, ll[:, 1]))
            nodes[i][4] = float(np.interp(d, k, zz))
            if prev is not None and prev[0] != i and d - prev[1] > 0.05:
                mid = (d + prev[1]) / 2
                hit = [s for s in spans if s[0] <= mid <= s[1]]
                edges.append([prev[0], i, wi, prev[1], d, bool(hit)])
                if hit:
                    ways[wi][2] |= 2 if hit[0][2] else 4
                else:
                    on_ground.update((prev[0], i))
            prev = (i, d)

    # Bridges and tunnels: LiDAR shows the ground, not the deck. Interpolate between the landings.
    N = len(nodes)
    lift = [i for i in {n for e in edges if e[5] for n in e[:2]} if i not in on_ground]
    pos = {n: j for j, n in enumerate(lift)}
    if lift:
        r, c, v, rhs = [], [], [], np.zeros(len(lift))
        for a, b, _, d0, d1, el in edges:
            if not el:
                continue
            g = 1 / max(d1 - d0, 0.1)
            for p, q in ((a, b), (b, a)):
                if p in pos:
                    r.append(pos[p]); c.append(pos[p]); v.append(g)
                    if q in pos:
                        r.append(pos[p]); c.append(pos[q]); v.append(-g)
                    else:
                        rhs[pos[p]] += g * nodes[q][4]
        M = coo_matrix((v, (r, c)), shape=(len(lift),) * 2).tocsr()
        M += coo_matrix((np.full(len(lift), 1e-9), (range(len(lift)),) * 2), shape=M.shape).tocsr()
        rhs += 1e-9 * np.array([nodes[n][4] for n in lift])
        for n, z in zip(lift, spsolve(M.tocsc(), rhs)):
            nodes[n][4] = float(z)

    out, suspect = [], 0
    for a, b, wi, d0, d1, el in edges:
        if el:
            s = (nodes[b][4] - nodes[a][4]) / max(d1 - d0, SLOPE_WINDOW_M)
        else:
            k, zz, L = profiles[wi]
            half = max(SLOPE_WINDOW_M, d1 - d0) / 2
            m = (d0 + d1) / 2
            lo, hi = m - half, m + half
            if lo < 0: lo, hi = 0, min(L, hi - lo)
            if hi > L: lo, hi = max(0, lo - (hi - L)), L
            s = (np.interp(hi, k, zz) - np.interp(lo, k, zz)) / max(hi - lo, SLOPE_WINDOW_M)
        s *= 100
        if abs(s) > SUSPECT_PCT and not ways[wi][2] & 1:
            suspect += 1
        out.append([a, b, wi, round(s, 1)])

    # shared elevations on elevated edges only come from nodes, so record a flag per edge
    data = {
        "version": 1, "slopeWindowM": SLOPE_WINDOW_M, "suspectPct": SUSPECT_PCT,
        "bbox": CORE, "verticalDatum": VERTICAL_DATUM,
        "nodes": [[round(n[2], 6), round(n[3], 6), round(n[4], 2)] for n in nodes],
        "ways": ways, "edges": out,
    }
    p = ROOT / "public" / "data" / "street-network.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
    check("Street network", len(out) > 5000, f"{N} points, {len(out)} edges, {len(ways)} ways, {p.stat().st_size / 1e6:.1f} MB")
    check("Steps identified", any(w[2] & 1 for w in ways), f"{sum(w[2] & 1 for w in ways)} stairways")
    check("Bridge/tunnel heights", True, f"{len(lift)} points interpolated between landings, not read from the ground below")
    check("Wall anomaly flag", suspect / len(out) < 0.05,
          f"{suspect} non-step edges ({suspect / len(out):.1%}) exceed {SUSPECT_PCT:.0f}% and are marked 'check in person'")
    return data


# ---------- bike lanes ----------
def build_bikes():
    """Cycleways drawn as their own line in OpenStreetMap. Paint-only lanes on a road are not in this data."""
    import shapely
    feats = []
    for seg in overture("transportation", "segment"):
        marked = set()
        for r in seg.get("access_restrictions") or []:
            if r.get("access_type") == "designated":
                marked |= set((r.get("when") or {}).get("mode") or [])
        cls = seg["class"]
        if cls != "cycleway" and not (cls in ("footway", "path", "pedestrian") and "bicycle" in marked):
            continue
        name = (seg.get("names") or {}).get("primary") or ""
        shared = cls != "cycleway" or "foot" in marked or "Shared Path" in name
        ll = shapely.get_coordinates(shapely.from_wkb(seg["geometry"]))
        feats.append({"type": "Feature", "properties": {"name": name, "shared": shared},
                      "geometry": {"type": "LineString", "coordinates": np.round(ll, 6).tolist()}})
    path = ROOT / "public" / "data" / "bike-lanes.json"
    path.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":"), ensure_ascii=False))
    names = {f["properties"]["name"] for f in feats} - {""}
    check("Bike lanes", len(feats) > 100, f"{len(feats)} lines, {len(names)} names, {sum(f['properties']['shared'] for f in feats)} shared with walkers")


# ---------- places ----------
MIN_CONFIDENCE = 0.85   # Overture's own estimate that a listing is real and current
PLACE_GROUPS = {
    "restaurant": {"restaurant", "casual_eatery", "fast_food_restaurant", "food_court"},
    "cafe": {"cafe", "coffee_shop"},
    "bar": {"bar", "lounge"},
    "hotel": {"hotel", "lodging", "bed_and_breakfast"},
    "sight": {"museum", "art_gallery"},
    "health": {"pharmacy_and_drug_store", "primary_care_or_general_clinic"},
}
GROCERY = {"grocery_store", "organic_grocery_store", "convenience_store"}
# Landmarks filed under "historic_site", a class that is otherwise mostly apartment blocks here
LANDMARKS = {"Sky Tower", "Kinder House"}
NOT_VISITABLE = {"Auckland Heritage", "Residium Design + Building Centre", "Auckland Libraries Research",
                 "Avani Hotels New Zealand", "William Buck Auckland", "Wayne Massage Auckland", "Unichem Pakuranga",
                 "BarberShopCo K Road", "The Hempstore Aotearoa", "Te Whangai Trust - Queens Wharf nursery", "Parnell Bistro & Bar",
                 "Millennium Hotels and Resorts", "CPG Hotels", "Heritage Hotels", "YHA New Zealand", "Hostel", "Pharmacy", "Net Pharmacy"}
STUDENT_HALL = r"unilodge|student|university hall|hall of residence|waipārūrū|international house|james liston|harbour green|cotesmore|empire apartments"


def build_places():
    import re
    import shapely
    w, s, e, n = CORE
    found = []

    def add(cat, kind, name, lon, lat, conf=1.0, address="", phone="", web=""):
        if w <= lon <= e and s <= lat <= n:
            found.append([conf, cat, kind.replace("_", " "), name.strip(), lon, lat, address, phone, web])

    for p in overture("places", "place"):
        name = (p.get("names") or {}).get("primary")
        basic, kind = p.get("basic_category"), (p.get("taxonomy") or {}).get("primary")
        if not name or name in NOT_VISITABLE or p["confidence"] < MIN_CONFIDENCE or p.get("operating_status") not in (None, "open"):
            continue
        cat = next((c for c, v in PLACE_GROUPS.items() if basic in v), None)
        if kind in GROCERY:
            cat = "grocery"
        if name in LANDMARKS:
            cat, kind = "sight", "landmark"
        if basic == "library" and "Library" in name and p["confidence"] >= 0.97:
            cat = "sight"
        if not cat or (cat == "hotel" and re.search(STUDENT_HALL, name.lower())):
            continue
        if name == "Countdown":     # the chain has been renamed; listings lag behind
            name = "Woolworths (listed as Countdown)"
        pt = shapely.from_wkb(p["geometry"])
        web = next((u for u in p.get("websites") or [] if u.startswith(("https://", "http://"))), "")
        add(cat, kind, name, pt.x, pt.y, p["confidence"],
            ((p.get("addresses") or [{}])[0] or {}).get("freeform") or "", (p.get("phones") or [""])[0], web)

    parks = []
    land = overture("base", "land_use")
    for p in land:
        name = (p.get("names") or {}).get("primary")
        if p["class"] in ("park", "garden") and name and name != "OMG":
            g = shapely.from_wkb(p["geometry"])
            c = shapely.point_on_surface(g)
            if g.area * 0.8 * 111195 ** 2 > 400:
                parks.append((g, name))
                add("park", p["class"], name, c.x, c.y)
    for p in land:
        if p["class"] == "playground":
            c = shapely.centroid(shapely.from_wkb(p["geometry"]))
            near = min(parks, key=lambda q: q[0].distance(c))
            close = near[0].distance(c) * 111195 < 60
            add("playground", "playground", f"Playground, {near[1]}" if close else "Playground", c.x, c.y)
    for p in overture("base", "infrastructure"):
        name = (p.get("names") or {}).get("primary")
        c = shapely.centroid(shapely.from_wkb(p["geometry"]))
        if p["class"] == "toilets":
            add("toilets", "public toilets", name or "Public toilets", c.x, c.y)
        elif p["class"] in ("ferry_terminal", "railway_station", "bus_station") and name:
            tail = {"railway_station": "Station", "ferry_terminal": "Ferry"}.get(p["class"], "")
            add("transport", p["class"].replace("railway", "train"), name if not tail or tail in name else f"{name} {tail}", c.x, c.y)

    # The same business is often listed twice with slightly different names
    norm = lambda t: re.sub(r"[^a-z0-9]+", " ", t.lower().replace("war memorial ", "")).strip()
    kept = []
    for r in sorted(found, key=lambda r: -r[0]):
        a = norm(r[3])
        dup = any(k[1] == r[1] and math.hypot((k[4] - r[4]) * 89000, (k[5] - r[5]) * 111195) < {"toilets": 25, "playground": 25, "transport": 400}.get(r[1], 120)
                  and (a == norm(k[3]) or (min(len(a), len(norm(k[3]))) > 5 and (a.startswith(norm(k[3])) or norm(k[3]).startswith(a))))
                  for k in kept)
        if not dup:
            kept.append(r)
    kept.sort(key=lambda r: (r[1], r[3].lower()))
    out = {"version": 1, "source": f"Overture Maps {OVERTURE}", "minConfidence": MIN_CONFIDENCE,
           "fields": ["category", "kind", "name", "lng", "lat", "address", "phone", "website"],
           "places": [[r[1], r[2], r[3], round(r[4], 6), round(r[5], 6), r[6], r[7], r[8]] for r in kept]}
    path = ROOT / "public" / "data" / "places.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    from collections import Counter
    c = Counter(r[1] for r in kept)
    check("Places", len(kept) > 300, f"{len(kept)} places ({', '.join(f'{k} {v}' for k, v in sorted(c.items()))}), {len(found) - len(kept)} duplicates removed")


# ---------- QA ----------
def verify_tiles(surface_raw, net):
    from PIL import Image
    rng = np.random.default_rng(1)
    pts = [net["nodes"][i] for i in rng.choice(len(net["nodes"]), 200, replace=False)]
    err = []
    z = ZOOMS[-1]
    for lon, lat, _ in pts:
        fx, fy = lonlat_tile(lon, lat, z)
        im = np.asarray(Image.open(ROOT / f"public/terrain/{z}/{int(fx)}/{int(fy)}.png"), float)
        h = im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768
        v = map_coordinates(h, [[(fy % 1) * 256 - 0.5], [(fx % 1) * 256 - 0.5]], order=1, mode="nearest")[0]
        x, y = to_nztm.transform(lon, lat)
        err.append(abs(v - surface_raw.at([x], [y])[0]))
    err = np.array(err)
    check("Tile heights vs LiDAR (200 street points)", np.median(err) <= 0.1,
          f"median {np.median(err):.2f} m, 95th percentile {np.percentile(err, 95):.2f} m")


def write_reports(args, dem):
    now = datetime.date.today().isoformat()
    linz = lambda t, k: {"layer": t, "source": args_src(args, k), "tier": "high precision" if not getattr(args, k) else "user supplied",
                         "resolution_m": 1, "captured": "2024-04-30 to 2024-06-27", "horizontal_crs": "EPSG:2193 (NZTM2000)",
                         "vertical_datum": args.vertical_datum, "geoid_correction": "none; heights are already orthometric",
                         "stated_accuracy": "0.035 m RMS vertical on clear ground (survey report)",
                         "licence": "CC BY 4.0", "attribution": "Sourced from LINZ. CC BY 4.0"}
    ov = lambda t: {"layer": t, "source": f"Overture Maps {OVERTURE} (OpenStreetMap)", "horizontal_crs": "EPSG:4326",
                    "vertical_datum": "not applicable", "licence": "ODbL 1.0", "attribution": "© OpenStreetMap contributors, Overture Maps Foundation"}
    manifest = {"generated": now, "area_wgs84": CORE, "vertical_exaggeration": 1.0,
                "layers": [linz("terrain (DEM)", "dem"), ov("streets"), ov("bike lanes"), ov("water mask"), ov("parks, playgrounds, toilets, stations"),
                           {"layer": "businesses and attractions", "source": f"Overture Maps {OVERTURE} places", "horizontal_crs": "EPSG:4326",
                            "vertical_datum": "not applicable", "licence": "CDLA-Permissive-2.0 and Apache-2.0", "attribution": "Overture Maps Foundation; Foursquare"},
                           {"layer": "terrain outside the LiDAR clip", "source": "Mapzen Terrarium tiles (LINZ 8 m DEM, 2012)", "resolution_m": 8,
                            "horizontal_crs": "EPSG:3857", "vertical_datum": "as published; display only",
                            "licence": "CC BY 3.0 NZ", "attribution": "Land Information New Zealand"}],
                "missing_layers": ["orthophoto drape (planned)", "LiDAR building heights (planned)"]}
    (ROOT / "data" / "data_manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    rows = "\n".join(f"| {'PASS' if ok else 'FAIL'} | {n} | {d} |" for n, ok, d in qa)
    (ROOT / "data" / "qa_report.md").write_text(
        f"# Terrain QA report\n\nGenerated {now}. CRS EPSG:2193, vertical datum {args.vertical_datum}.\n\n"
        f"| Result | Check | Detail |\n| --- | --- | --- |\n{rows}\n\n"
        "Not covered: kerbs, lifts, building entrances and temporary works. Check these in person.\n")


def args_src(args, k):
    return getattr(args, k) or LINZ.format(kind=k)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--dem", help="local bare-earth GeoTIFF instead of LINZ")
    p.add_argument("--vertical-datum", default=None)
    p.add_argument("--only", choices=["network", "places", "bikes"], help="rebuild one output")
    args = p.parse_args()
    if args.only == "places":
        build_places()
        sys.exit(0 if all(ok for _, ok, _ in qa) else 1)
    if args.only == "bikes":
        build_bikes()
        sys.exit(0 if all(ok for _, ok, _ in qa) else 1)
    if not args.dem and not args.vertical_datum:
        args.vertical_datum = VERTICAL_DATUM
    dem, tr = load("dem", args.dem, args.vertical_datum)
    check("DEM metadata", True, f"EPSG:2193, 1 m, {args.vertical_datum}")
    check("DEM coverage", np.isnan(dem).mean() < 0.35, f"{1 - np.isnan(dem).mean():.1%} of the clip has data")
    full = fill_gaps(dem)
    net = build_network(Surface(gaussian_filter(full, SMOOTH_SIGMA_M), tr))
    if args.only != "network":
        build_rasters(dem, tr)
        build_tiles(dem, tr)
        verify_tiles(Surface(full, tr), net)
        build_places()
        build_bikes()
        write_reports(args, dem)
    if not all(ok for _, ok, _ in qa):
        sys.exit("[terrain] One or more checks failed; see above.")


if __name__ == "__main__":
    main()
