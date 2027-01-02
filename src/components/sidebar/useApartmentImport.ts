import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { Apartment } from '../../types';
import { buildingFor } from '../../lib/buildings';
import { parseApartmentsCsv, parseApartmentsJson } from '../../lib/csv';
import { geocodeBatchWithPacing, isInAuckland } from '../../lib/geocoding';
import { apartmentMatchKey, type MergeResult } from '../../lib/importMerge';

interface UseApartmentImportOptions {
  knownApartments: Apartment[];
  onAddCustomApartments: (newApartments: Apartment[]) => MergeResult;
  onPickImported: (apartmentId: string) => void;
}

export function useApartmentImport({
  knownApartments,
  onAddCustomApartments,
  onPickImported,
}: UseApartmentImportOptions) {
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      importAbortRef.current?.abort();
    };
  }, []);

  const handleFileImport = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      importAbortRef.current?.abort();
      const controller = new AbortController();
      importAbortRef.current = controller;

      setImporting(true);
      setImportError(null);
      setImportStatus(`Reading ${file.name}…`);

      try {
        const text = await file.text();
        const isJson =
          file.name.toLowerCase().endsWith('.json') ||
          text.trim().startsWith('[') ||
          text.trim().startsWith('{');
        const parsed = isJson ? parseApartmentsJson(text) : parseApartmentsCsv(text);

        if (parsed.length === 0) {
          setImportError('No valid apartment rows were found in the imported file.');
          setImportStatus(null);
          setImporting(false);
          return;
        }

        // Build lookup of already-known valid coordinates so CSV updates preserve curated pins offline
        const knownById = new Map<string, Apartment>();
        const knownByKey = new Map<string, Apartment>();
        for (const existing of knownApartments) {
          if (isInAuckland(existing.lat, existing.lng)) {
            knownById.set(existing.id, existing);
            const key = apartmentMatchKey(existing);
            if (key && !knownByKey.has(key)) knownByKey.set(key, existing);
          }
        }

        const resolved = parsed.map((apt) => {
          if (isInAuckland(apt.lat, apt.lng)) return apt;
          const match =
            knownById.get(apt.id) ??
            knownByKey.get(apartmentMatchKey(apt)) ??
            buildingFor(apt);
          if (match && isInAuckland(match.lat, match.lng)) {
            return { ...apt, lat: match.lat, lng: match.lng };
          }
          return apt;
        });

        const missingIndices: number[] = [];
        const queries: string[] = [];
        resolved.forEach((apt, idx) => {
          if (!isInAuckland(apt.lat, apt.lng)) {
            missingIndices.push(idx);
            queries.push(apt.address || apt.name);
          }
        });

        if (queries.length > 0) {
          setImportStatus(`Geocoding ${queries.length} address(es) safely…`);
          const geoResults = await geocodeBatchWithPacing(
            queries,
            (completed, total) => {
              if (!controller.signal.aborted) {
                setImportStatus(`Geocoding ${completed}/${total} imported addresses…`);
              }
            },
            controller.signal,
          );

          missingIndices.forEach((aptIdx, geoIdx) => {
            const match = geoResults[geoIdx];
            if (match) {
              resolved[aptIdx] = {
                ...resolved[aptIdx],
                lat: match.lat,
                lng: match.lng,
              };
            }
          });
        }

        const validApts = resolved.filter((a) => isInAuckland(a.lat, a.lng));
        const skipped = resolved.length - validApts.length;

        const result = validApts.length > 0 ? onAddCustomApartments(validApts) : null;
        if (result) onPickImported(result.firstId);

        setImportStatus(
          [
            `${result?.added ?? 0} added, ${result?.updated ?? 0} updated.`,
            skipped > 0 &&
              `${skipped} skipped: the address was not found in central Auckland, or address search is down.`,
          ]
            .filter(Boolean)
            .join(' '),
        );
        if (skipped === 0) window.setTimeout(() => setImportStatus(null), 5000);
      } catch (err) {
        if (!controller.signal.aborted) {
          setImportError(err instanceof Error ? err.message : 'Failed to import file.');
          setImportStatus(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setImporting(false);
        }
      }
    },
    [knownApartments, onAddCustomApartments, onPickImported],
  );

  return {
    importing,
    importStatus,
    importError,
    setImportError,
    fileInputRef,
    handleFileImport,
  };
}
