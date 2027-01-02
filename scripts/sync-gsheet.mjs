#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(PROJECT_ROOT, 'src', 'data', 'private', 'apartments.json');
const SETTINGS_PATH = path.join(PROJECT_ROOT, 'src', 'data', 'private', 'settings.json');
const SETTINGS = fs.existsSync(SETTINGS_PATH) ? JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')) : {};

const SPREADSHEET_ID = process.env.SPREADSHEET_ID || SETTINGS.spreadsheetId;
const USER_AGENT = 'AucklandCBDTerrainExplorer/1.0';
const NOMINATIM_VIEWBOX = '174.745,-36.838,174.782,-36.866';
const NOMINATIM_DELAY_MS = 1100;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugifyApartmentName(name) {
  return name
    .replace(/\s*\([^)]*\)/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeName(name) {
  return String(name ?? '')
    .replace(/\s*\([^)]*\)/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function sanitizePublicFeaturesNotes(rawNotes) {
  const text = String(rawNotes ?? '').trim();
  if (!text) return '';

  const PRIVATE_CLAUSE_RE =
    /(?:\$|nzd\s*|php\s*|₱)\s*\d|\b(?:over|within)\s+(?:nz\$?\s*\d+(?:\/wk)?\s+)?cap\b|\b(?:within|over)\s+budget\b|\bnegotiate\b|\bdiscount\b/i;

  const clauses = text
    .split(/\s*[;.]\s*/)
    .map((clause) =>
      clause
        .replace(/[,;:\s]*\bwithin\s+budget\b\.?$/i, '')
        .trim()
        .replace(/[,;.]+$/, '')
    )
    .filter((clause) => clause.length > 0 && !PRIVATE_CLAUSE_RE.test(clause));

  if (clauses.length === 0) return '';
  return `${clauses.join('; ')}.`;
}

function parseNumber(val, fallback = 0) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (val == null) return fallback;
  const cleaned = String(val).replace(/[^0-9.-]+/g, '');
  if (!cleaned) return fallback;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

function parseArgs(argv) {
  const args = { file: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--file' && argv[i + 1]) {
      args.file = argv[i + 1];
      i += 1;
    } else if (argv[i].startsWith('--file=')) {
      args.file = argv[i].slice('--file='.length);
    }
  }
  return args;
}

/**
 * Supports both `gsheets readonly read-all ... --json` formats:
 * 1) Section-delimited: `--- Apartment Shortlist ---` followed by JSON 2D array
 * 2) Pure JSON object: `{ "Apartment Shortlist": string[][] }`
 */
function extractSheetRows(rawOutput) {
  const trimmed = rawOutput.trim();
  if (!trimmed) {
    throw new Error('Empty output from gsheets / input file.');
  }

  // Try pure JSON first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed['Apartment Shortlist'])) {
        return parsed['Apartment Shortlist'];
      }
      for (const [key, value] of Object.entries(parsed)) {
        if (
          Array.isArray(value) &&
          value.some(
            (row) =>
              Array.isArray(row) &&
              String(row[0] ?? '').trim() === 'Building / Complex'
          )
        ) {
          return value;
        }
        if (key.toLowerCase().includes('shortlist') && Array.isArray(value)) {
          return value;
        }
      }
    }
  }

  // Parse section-delimited output (`--- Sheet Name ---` followed by JSON array)
  const sectionRegex = /^---\s*(.+?)\s*---\s*$/gm;
  const matches = [...trimmed.matchAll(sectionRegex)];
  if (matches.length > 0) {
    const sections = [];
    for (let i = 0; i < matches.length; i += 1) {
      const title = matches[i][1].trim();
      const bodyStart = matches[i].index + matches[i][0].length;
      const bodyEnd =
        i + 1 < matches.length ? matches[i + 1].index : trimmed.length;
      const body = trimmed.slice(bodyStart, bodyEnd).trim();
      if (!body) continue;
      try {
        const rows = JSON.parse(body);
        if (Array.isArray(rows)) {
          sections.push({ title, rows });
        }
      } catch {
        // Ignore non-JSON sections
      }
    }

    const preferred =
      sections.find((s) => s.title === 'Apartment Shortlist') ??
      sections.find((s) =>
        s.rows.some(
          (row) =>
            Array.isArray(row) &&
            String(row[0] ?? '').trim() === 'Building / Complex'
        )
      );
    if (preferred) {
      return preferred.rows;
    }
  }

  throw new Error(
    'Could not locate "Apartment Shortlist" or "Building / Complex" header in sheet output.'
  );
}

function parseApartmentRows(rows) {
  const headerIdx = rows.findIndex(
    (row) =>
      Array.isArray(row) &&
      String(row[0] ?? '').trim() === 'Building / Complex'
  );
  if (headerIdx === -1) {
    throw new Error('Header row "Building / Complex" not found in sheet.');
  }
  const headerRow = rows[headerIdx].map((c) => String(c ?? '').trim().toLowerCase());
  if (!headerRow[1]?.includes('address') || !headerRow[4]?.includes('weekly')) {
    throw new Error('Unexpected Google Sheet column order in header row.');
  }

  const usedIds = new Set();
  const apartments = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;

    const name = String(row[0] ?? '').trim();
    if (!name) break;

    const upperName = name.toUpperCase();
    if (
      upperName.startsWith('PORTFOLIO AVERAGE') ||
      upperName.startsWith('MINIMUM - MAXIMUM') ||
      upperName.startsWith('MINIMUM-MAXIMUM')
    ) {
      break;
    }

    const address = String(row[1] ?? '').trim();
    const layout = String(row[3] ?? '').trim();
    const weeklyRentNzd = parseNumber(row[4], 0);
    const weeklyRangeNzd = String(row[5] ?? '').trim();
    const monthlyRentNzdRaw = parseNumber(row[6], (weeklyRentNzd * 52) / 12);
    const monthlyRentNzd = Math.round(monthlyRentNzdRaw * 100) / 100;
    const monthlyRentPhp = Math.round(parseNumber(row[7], 0));
    const moveInCashNzd = parseNumber(row[8], 0);
    const guardrailCell = String(row[9] ?? '').toUpperCase();
    const guardrailStatus = guardrailCell.includes('OVER')
      ? 'OVER_CAP'
      : 'PASS';
    const featuresNotes = sanitizePublicFeaturesNotes(row[10]);
    const activeUnitRef = String(row[11] ?? '').trim();
    const portalLabel = String(row[12] ?? '').trim();
    const applicationStatus = String(row[13] ?? '').trim();
    const privateNotes = String(row[14] ?? '').trim();

    const baseId = slugifyApartmentName(name);
    if (!baseId) continue;
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);

    apartments.push({
      id,
      name,
      address,
      lat: null,
      lng: null,
      layout,
      weeklyRentNzd,
      weeklyRangeNzd,
      monthlyRentNzd,
      monthlyRentPhp,
      moveInCashNzd,
      guardrailStatus,
      applicationStatus,
      featuresNotes,
      activeUnitRef,
      privateNotes,
      portalLabel,
    });
  }

  return apartments;
}

function loadExistingCoordinates() {
  const byId = new Map();
  const byNormName = new Map();
  if (!fs.existsSync(OUTPUT_PATH)) {
    return { byId, byNormName };
  }
  try {
    const raw = fs.readFileSync(OUTPUT_PATH, 'utf8');
    const existing = JSON.parse(raw);
    if (Array.isArray(existing)) {
      for (const item of existing) {
        if (
          item &&
          typeof item.lat === 'number' &&
          Number.isFinite(item.lat) &&
          typeof item.lng === 'number' &&
          Number.isFinite(item.lng)
        ) {
          if (item.id) byId.set(item.id, { lat: item.lat, lng: item.lng });
          if (item.name) {
            byNormName.set(normalizeName(item.name), {
              lat: item.lat,
              lng: item.lng,
            });
          }
        }
      }
    }
  } catch {
    // Ignore malformed existing file
  }
  return { byId, byNormName };
}

async function geocodeAucklandAddress(address) {
  const baseCandidates = [address];
  if (address.includes('/')) {
    baseCandidates.push(address.split('/')[0].trim());
  }

  const candidates = [];
  const seen = new Set();
  const addCandidate = (s) => {
    const trimmed = s.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      candidates.push(trimmed);
    }
  };

  for (const cand of baseCandidates) {
    addCandidate(cand);
    const rangeMatch = cand.match(/^(\d+)\s*[-–]\s*(\d+)\s+(.+)$/);
    if (rangeMatch) {
      addCandidate(`${rangeMatch[1]} ${rangeMatch[3]}`);
      addCandidate(`${rangeMatch[2]} ${rangeMatch[3]}`);
    }
  }

  const HIGHWAY_TYPES = new Set([
    'primary',
    'secondary',
    'tertiary',
    'residential',
    'unclassified',
    'service',
    'footway',
    'pedestrian',
    'living_street',
    'path',
  ]);

  let fallbackHighwayCoords = null;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (i > 0) {
      await sleep(NOMINATIM_DELAY_MS);
    }
    const query = `${candidate}, Auckland CBD, New Zealand`;
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
      query
    )}&viewbox=${NOMINATIM_VIEWBOX}&bounded=1&countrycodes=nz&limit=5`;

    const res = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`Nominatim HTTP ${res.status} for "${query}"`);
    }
    const results = await res.json();
    if (!Array.isArray(results) || results.length === 0) {
      continue;
    }

    // Prefer exact building/address match over generic street centroid
    const exactMatch = results.find((r) => {
      const cls = String(r.category || r.class || '').toLowerCase();
      const type = String(r.type || '').toLowerCase();
      return cls !== 'highway' && !HIGHWAY_TYPES.has(type);
    });

    if (exactMatch) {
      const lat = Number(exactMatch.lat);
      const lng = Number(exactMatch.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return { lat, lng };
      }
    }

    if (!fallbackHighwayCoords) {
      const lat = Number(results[0].lat);
      const lng = Number(results[0].lon);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        fallbackHighwayCoords = { lat, lng };
      }
    }
  }
  return fallbackHighwayCoords;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let rawOutput = '';

  if (args.file) {
    const resolved = path.resolve(process.cwd(), args.file);
    rawOutput = fs.readFileSync(resolved, 'utf8');
  } else {
    if (!SPREADSHEET_ID) {
      console.error(
        '[sync-gsheet] Set "spreadsheetId" in src/data/private/settings.json, or the SPREADSHEET_ID variable.'
      );
      process.exit(1);
    }
    const gsheetsBin = process.env.GSHEETS_BIN || 'gsheets';
    try {
      rawOutput = execFileSync(
        gsheetsBin,
        ['readonly', 'read-all', SPREADSHEET_ID, '--json'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024, timeout: 30_000 }
      );
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr).trim() : '';
      const msg = err?.message || String(err);
      console.error(
        `[sync-gsheet] Failed to read Google Sheet ${SPREADSHEET_ID} via "${gsheetsBin}": ${
          stderr || msg
        }`
      );
      console.error(
        '[sync-gsheet] Existing src/data/private/apartments.json was NOT modified.'
      );
      process.exit(1);
    }
  }

  let apartments;
  try {
    const rows = extractSheetRows(rawOutput);
    apartments = parseApartmentRows(rows);
  } catch (err) {
    console.error(`[sync-gsheet] Parse error: ${err.message}`);
    console.error(
      '[sync-gsheet] Existing src/data/private/apartments.json was NOT modified.'
    );
    process.exit(1);
  }

  if (!apartments || apartments.length === 0) {
    console.error(
      '[sync-gsheet] Yielded zero valid apartment rows. Exiting without overwriting src/data/private/apartments.json.'
    );
    process.exit(1);
  }

  const { byId, byNormName } = loadExistingCoordinates();
  let geocodedCount = 0;

  for (const apt of apartments) {
    const preserved =
      byId.get(apt.id) ?? byNormName.get(normalizeName(apt.name));
    if (preserved) {
      apt.lat = preserved.lat;
      apt.lng = preserved.lng;
      continue;
    }

    if (geocodedCount > 0) {
      await sleep(NOMINATIM_DELAY_MS);
    }
    const coords = await geocodeAucklandAddress(apt.address);
    geocodedCount += 1;
    if (!coords) {
      console.error(
        `[sync-gsheet] Could not geocode "${apt.name}" (${apt.address}). Exiting without overwriting.`
      );
      process.exit(1);
    }
    apt.lat = coords.lat;
    apt.lng = coords.lng;
    console.log(
      `[sync-gsheet] Geocoded ${apt.id} (${apt.address}) -> ${apt.lat}, ${apt.lng}`
    );
  }

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  const tmpPath = `${OUTPUT_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(apartments, null, 2) + '\n');
  fs.renameSync(tmpPath, OUTPUT_PATH);
  console.log(
    `[sync-gsheet] Wrote ${apartments.length} apartments to ${path.relative(
      PROJECT_ROOT,
      OUTPUT_PATH
    )} (geocoded ${geocodedCount} new).`
  );
}

main().catch((err) => {
  console.error(`[sync-gsheet] Fatal error: ${err?.stack || err}`);
  process.exit(1);
});
