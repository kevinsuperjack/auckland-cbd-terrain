import type {
  Apartment,
  ApartmentEffortSummary,
  GuardrailStatus,
} from '../types/index.ts';
import { settings } from 'virtual:private-data';

function slugifyId(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'apartment';
}

function parseRentValue(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }
  if (typeof raw !== 'string') {
    return 0;
  }
  const cleaned = raw
    .trim()
    .replace(/\$/g, '')
    .replace(/,/g, '')
    .replace(/nzd/gi, '')
    .replace(/\/\s*(wk|week)\b/gi, '')
    .replace(/\bper\s+week\b|\bp\.?\s*\/?\s*w\b\.?|\bweekly\b|\ba\s+week\b/gi, '')
    .trim();

  if (!cleaned || !/^\d+(\.\d+)?$/.test(cleaned)) {
    return 0;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function parseOptionalNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
  }
  if (typeof raw !== 'string') {
    return fallback;
  }
  const cleaned = raw.trim().replace(/[$,]/g, '').trim();
  if (!cleaned) {
    return fallback;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function parseCoordinate(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (typeof raw !== 'string') {
    return 0;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return 0;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : 0;
}

function parseWebUrl(raw: unknown): string | undefined {
  const text = typeof raw === 'string' ? raw.trim() : '';
  return /^https?:\/\//i.test(text) ? text : undefined;
}

function optionalText(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

function deriveGuardrail(weeklyRentNzd: number, capNzd: number | undefined): GuardrailStatus {
  if (weeklyRentNzd <= 0 || capNzd === undefined) {
    return 'UNKNOWN';
  }
  return weeklyRentNzd > capNzd ? 'OVER_CAP' : 'PASS';
}

function makeCustomId(name: string, index: number, usedIds: Set<string>): string {
  const base = `custom-${slugifyId(name)}`;
  let candidate = `${base}-${index + 1}`;
  if (!usedIds.has(candidate)) {
    usedIds.add(candidate);
    return candidate;
  }
  let suffix = 2;
  while (usedIds.has(`${candidate}-${suffix}`)) {
    suffix++;
  }
  candidate = `${candidate}-${suffix}`;
  usedIds.add(candidate);
  return candidate;
}

/**
 * RFC-4180 compliant CSV tokenizer supporting quoted commas, embedded newlines, and escaped double quotes.
 */
function parseCsvMatrix(csvText: string): string[][] {
  const input = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i++;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (inQuotes || field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function normalizeHeaderKey(header: string): string {
  return header.trim().toLowerCase().replace(/\s+/g, ' ');
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  const normalized = headers.map(normalizeHeaderKey);
  for (const alias of aliases) {
    const idx = normalized.indexOf(alias);
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Parses an RFC-4180 CSV string into custom Apartment objects using case-insensitive header aliases.
 */
export function parseApartmentsCsv(csvText: string, capNzd = settings.weeklyCapNzd): Apartment[] {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    return [];
  }

  const headers = matrix[0];
  const colName = findColumnIndex(headers, [
    'name',
    'building / complex',
    'building',
    'apartment',
    'title',
    'property',
  ]);
  const colAddress = findColumnIndex(headers, ['address', 'street address', 'location']);
  const colRent = findColumnIndex(headers, [
    'weekly rent',
    'weekly rent (nzd)',
    'benchmark weekly (nzd)',
    'weeklyrentnzd',
    'weekly_rent',
    'rent',
  ]);
  const colRange = findColumnIndex(headers, [
    'weekly range',
    'weekly range (nzd)',
    'weeklyrangenzd',
    'rent range',
  ]);
  const colLayout = findColumnIndex(headers, [
    'layout',
    'layout & specs',
    'bedrooms',
    'specs',
  ]);
  const colLat = findColumnIndex(headers, ['lat', 'latitude']);
  const colLng = findColumnIndex(headers, ['lng', 'lon', 'long', 'longitude']);
  const colNotes = findColumnIndex(headers, [
    'notes',
    'features',
    'featuresnotes',
    'features & notes',
    'key features & family fit notes',
  ]);
  const colPortal = findColumnIndex(headers, [
    'portal',
    'portallabel',
    'search portal link',
    'source',
  ]);
  const colPhp = findColumnIndex(headers, ['monthly rent (php)', 'monthlyrentphp']);
  const colMoveIn = findColumnIndex(headers, ['move-in cash (nzd)', 'moveincashnzd']);
  const colUnitRef = findColumnIndex(headers, [
    'active unit ref',
    'active reference / unit ref',
    'activeunitref',
  ]);
  const colAppStatus = findColumnIndex(headers, [
    'application status',
    'applicationstatus',
    'status',
  ]);
  const colPrivateNotes = findColumnIndex(headers, [
    'private notes',
    'privatenotes',
    'action / notes',
  ]);

  const colMoveInDate = findColumnIndex(headers, ['move-in date', 'moveindate', 'available', 'available from']);
  const colContact = findColumnIndex(headers, ['agent & contact', 'agent contact', 'agentcontact', 'contact']);
  const colListing = findColumnIndex(headers, ['listing / viewing url', 'listing url', 'listingurl', 'url']);
  const colViewing = findColumnIndex(headers, ['viewing url', 'viewingurl']);

  const cell = (row: string[], idx: number): string =>
    idx >= 0 && idx < row.length ? row[idx].trim() : '';

  const usedIds = new Set<string>();
  const apartments: Apartment[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    const name = cell(row, colName);
    const address = cell(row, colAddress);
    if (!name && !address) {
      continue;
    }

    const displayName = name || address;
    const weeklyRentNzd = parseRentValue(cell(row, colRent));
    const monthlyRentNzd =
      weeklyRentNzd > 0 ? Math.round((weeklyRentNzd * 52) / 12) : 0;
    const weeklyRangeNzd =
      cell(row, colRange) || (weeklyRentNzd > 0 ? `$${weeklyRentNzd}/wk` : 'Unknown');
    const guardrailStatus = deriveGuardrail(weeklyRentNzd, capNzd);

    apartments.push({
      id: makeCustomId(displayName, apartments.length, usedIds),
      name: displayName,
      address: address || displayName,
      lat: parseCoordinate(cell(row, colLat)),
      lng: parseCoordinate(cell(row, colLng)),
      layout: cell(row, colLayout) || 'Unspecified',
      weeklyRentNzd,
      weeklyRangeNzd,
      monthlyRentNzd,
      monthlyRentPhp: Math.round(parseOptionalNumber(cell(row, colPhp), 0)),
      moveInCashNzd: parseOptionalNumber(cell(row, colMoveIn), 0),
      guardrailStatus,
      applicationStatus: cell(row, colAppStatus) || 'Imported',
      featuresNotes: cell(row, colNotes),
      activeUnitRef: cell(row, colUnitRef),
      privateNotes: cell(row, colPrivateNotes),
      portalLabel: cell(row, colPortal) || 'CSV Import',
      moveInDate: optionalText(cell(row, colMoveInDate)),
      agentContact: optionalText(cell(row, colContact)),
      listingUrl: parseWebUrl(cell(row, colListing)),
      viewingUrl: parseWebUrl(cell(row, colViewing)),
      isCustom: true,
    });
  }

  return apartments;
}

/**
 * Parses a JSON array of Apartment or simplified listing objects into normalized custom Apartments.
 * Throws a descriptive Error on invalid JSON or non-array payloads.
 */
export function parseApartmentsJson(jsonText: string, capNzd = settings.weeklyCapNzd): Apartment[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid JSON payload: ${detail}`);
  }

  let rawItems: unknown[];
  if (Array.isArray(parsed)) {
    rawItems = parsed;
  } else if (
    parsed !== null &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as { apartments?: unknown }).apartments)
  ) {
    rawItems = (parsed as { apartments: unknown[] }).apartments;
  } else {
    throw new Error(
      'Invalid apartments JSON: expected a top-level array of apartment objects.',
    );
  }

  const usedIds = new Set<string>();
  const apartments: Apartment[] = [];

  for (let i = 0; i < rawItems.length; i++) {
    const entry = rawItems[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`Invalid apartment item at index ${i}: expected an object.`);
    }

    const obj = entry as Record<string, unknown>;
    const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
    const rawAddress = typeof obj.address === 'string' ? obj.address.trim() : '';
    if (!rawName && !rawAddress) {
      throw new Error(
        `Invalid apartment item at index ${i}: missing required "name" or "address" field.`,
      );
    }

    const name = rawName || rawAddress;
    const address = rawAddress || rawName;
    const weeklyRentNzd = parseRentValue(
      obj.weeklyRentNzd ?? obj.weeklyRent ?? obj.rent ?? obj.benchmarkWeeklyNzd,
    );
    const monthlyRentNzd =
      typeof obj.monthlyRentNzd === 'number' && Number.isFinite(obj.monthlyRentNzd) && obj.monthlyRentNzd > 0
        ? Math.round(obj.monthlyRentNzd)
        : weeklyRentNzd > 0
          ? Math.round((weeklyRentNzd * 52) / 12)
          : 0;
    const guardrailStatus = deriveGuardrail(weeklyRentNzd, capNzd);

    apartments.push({
      id: makeCustomId(name, apartments.length, usedIds),
      name,
      address,
      lat: parseCoordinate(obj.lat ?? obj.latitude),
      lng: parseCoordinate(obj.lng ?? obj.lon ?? obj.longitude),
      layout:
        typeof obj.layout === 'string' && obj.layout.trim()
          ? obj.layout.trim()
          : 'Unspecified',
      weeklyRentNzd,
      weeklyRangeNzd:
        typeof obj.weeklyRangeNzd === 'string' && obj.weeklyRangeNzd.trim()
          ? obj.weeklyRangeNzd.trim()
          : weeklyRentNzd > 0
            ? `$${weeklyRentNzd}/wk`
            : 'Unknown',
      monthlyRentNzd,
      monthlyRentPhp: Math.round(parseOptionalNumber(obj.monthlyRentPhp, 0)),
      moveInCashNzd: parseOptionalNumber(obj.moveInCashNzd, 0),
      guardrailStatus,
      applicationStatus:
        typeof obj.applicationStatus === 'string' && obj.applicationStatus.trim()
          ? obj.applicationStatus.trim()
          : 'Imported',
      featuresNotes:
        typeof obj.featuresNotes === 'string'
          ? obj.featuresNotes.trim()
          : typeof obj.notes === 'string'
            ? obj.notes.trim()
            : typeof obj.features === 'string'
              ? obj.features.trim()
              : '',
      activeUnitRef:
        typeof obj.activeUnitRef === 'string' ? obj.activeUnitRef.trim() : '',
      privateNotes:
        typeof obj.privateNotes === 'string' ? obj.privateNotes.trim() : '',
      portalLabel:
        typeof obj.portalLabel === 'string' && obj.portalLabel.trim()
          ? obj.portalLabel.trim()
          : 'JSON Import',
      moveInDate: optionalText(obj.moveInDate),
      agentContact: optionalText(obj.agentContact),
      listingUrl: parseWebUrl(obj.listingUrl),
      viewingUrl: parseWebUrl(obj.viewingUrl),
      otherUnits: Array.isArray(obj.otherUnits)
        ? obj.otherUnits
            .filter((u): u is { label: string; url?: string } =>
              Boolean(u && typeof u === 'object' && typeof (u as { label?: unknown }).label === 'string'),
            )
            .flatMap((u) => {
              const label = u.label.trim();
              const url = parseWebUrl(u.url);
              return label && url ? [{ label, url }] : [];
            })
        : undefined,
      listingCheckedOn: optionalText(obj.listingCheckedOn),
      listingGone: typeof obj.listingGone === 'boolean' ? obj.listingGone : undefined,
      isCustom: true,
    });
  }

  return apartments;
}

function escapeCsvCell(value: string | number): string {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  let str = String(value ?? '');
  if (/^[\t\r ]*[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports apartment & effort comparison rows as RFC-4180 CSV.
 * When publicMode is true, personal budget/guardrail/notes columns are strictly omitted.
 */
export function exportComparisonCsv(
  rows: Array<{ apartment: Apartment; effort: ApartmentEffortSummary }>,
  publicMode: boolean,
  campusName = 'campus',
): string {
  const baseHeaders = [
    'Name',
    'Address',
    'Layout',
    'Weekly Rent (NZD)',
    'Monthly Rent (NZD)',
  ];
  const privateFinancialHeaders = publicMode
    ? []
    : ['Monthly Rent (PHP)', 'Move-In Cash (NZD)', 'Guardrail Status'];
  const effortHeaders = [
    'Effort Score',
    'Effort Grade',
    'Immediate 150m Max (%)',
    'Immediate 150m P90 (%)',
    `Walk to ${campusName} (m)`,
    'Walk Time (min)',
    'Return Climb (m)',
    'Return Peak Grade (%)',
    'Steep >6% (m)',
    'Steep >10% (m)',
    'Nearest Supermarket (m)',
    'Lat',
    'Lng',
    'Features',
  ];
  const privateTrailingHeaders = publicMode
    ? []
    : ['Active Unit Ref', 'Application Status', 'Private Notes', 'Move-In Date', 'Agent Contact', 'Listing URL', 'Viewing URL'];

  const headers = [
    ...baseHeaders,
    ...privateFinancialHeaders,
    ...effortHeaders,
    ...privateTrailingHeaders,
  ];

  const lines: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const { apartment, effort } of rows) {
    const walkTimeMin = Math.round(effort.walkToCampusDurationSec / 60);
    const cells: Array<string | number> = [
      apartment.name,
      apartment.address,
      apartment.layout,
      apartment.weeklyRentNzd,
      apartment.monthlyRentNzd,
      ...(publicMode
        ? []
        : [
            apartment.monthlyRentPhp,
            apartment.moveInCashNzd,
            apartment.guardrailStatus,
          ]),
      effort.score,
      effort.grade,
      Number(effort.immediate150mMaxPct.toFixed(1)),
      Number(effort.immediate150mP90Pct.toFixed(1)),
      Math.round(effort.walkToCampusDistanceM),
      walkTimeMin,
      Math.round(effort.returnHomeAscentM),
      Number(effort.returnHomePeakPct.toFixed(1)),
      Math.round(effort.steepDistanceOver6PctM),
      Math.round(effort.steepDistanceOver10PctM),
      Math.round(effort.nearestSupermarketDistanceM),
      apartment.lat,
      apartment.lng,
      apartment.featuresNotes,
      ...(publicMode
        ? []
        : [
            apartment.activeUnitRef,
            apartment.applicationStatus,
            apartment.privateNotes,
            apartment.moveInDate ?? '',
            apartment.agentContact ?? '',
            apartment.listingUrl ?? '',
            apartment.viewingUrl ?? '',
          ]),
    ];

    lines.push(cells.map(escapeCsvCell).join(','));
  }

  return lines.join('\n');
}

/**
 * Exports apartment & effort comparison rows as pretty-printed JSON.
 * When publicMode is true, guardrailStatus, monthlyRentPhp, moveInCashNzd,
 * activeUnitRef, applicationStatus, and privateNotes are strictly omitted.
 */
export function exportComparisonJson(
  rows: Array<{ apartment: Apartment; effort: ApartmentEffortSummary }>,
  publicMode: boolean,
): string {
  const apartments = rows.map(({ apartment, effort: raw }) => {
    const effort = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 10) / 10 : v]),
    );
    if (publicMode) {
      const {
        guardrailStatus: _guardrail,
        monthlyRentPhp: _php,
        moveInCashNzd: _moveIn,
        activeUnitRef: _unitRef,
        applicationStatus: _appStatus,
        privateNotes: _notes,
        agentContact: _contact,
        moveInDate: _moveInDate,
        listingUrl: _listing,
        viewingUrl: _viewing,
        otherUnits: _others,
        listingCheckedOn: _checked,
        listingGone: _gone,
        ...publicApartment
      } = apartment;
      return {
        ...publicApartment,
        effort,
      };
    }

    return {
      ...apartment,
      effort,
    };
  });

  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      publicMode,
      apartments,
    },
    null,
    2,
  );
}
