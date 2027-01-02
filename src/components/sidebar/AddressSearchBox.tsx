import React, { useEffect, useState } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import type { Apartment, GeocodingResult, PinDropMode } from '../../types';
import { searchAucklandCbdAddress } from '../../lib/geocoding';
import type { MergeResult } from '../../lib/importMerge';

interface AddressSearchBoxProps {
  pinDropMode: PinDropMode;
  onChangePinDropMode: (mode: PinDropMode) => void;
  onAddCustomApartments: (newApartments: Apartment[]) => MergeResult;
  onSelectApartment: (apartmentId: string) => void;
}

export const AddressSearchBox: React.FC<AddressSearchBoxProps> = ({
  pinDropMode,
  onChangePinDropMode,
  onAddCustomApartments,
  onSelectApartment,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodingResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 3) {
      setSearchResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(async () => {
      try {
        const results = await searchAucklandCbdAddress(trimmed, controller.signal);
        if (!controller.signal.aborted) {
          setSearchResults(results);
          setSearching(false);
          if (results.length === 0) {
            setSearchError('No matching Auckland CBD addresses found.');
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setSearching(false);
          setSearchError(err instanceof Error ? err.message : 'Address search failed.');
        }
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const handleSelectGeocodedAddress = (res: GeocodingResult) => {
    const id = `custom-search-${Date.now()}`;
    const newApt: Apartment = {
      id,
      name: res.shortLabel || res.address,
      address: res.address,
      lat: res.lat,
      lng: res.lng,
      layout: 'Custom Check',
      weeklyRentNzd: 0,
      weeklyRangeNzd: 'Unlisted',
      monthlyRentNzd: 0,
      monthlyRentPhp: 0,
      moveInCashNzd: 0,
      guardrailStatus: 'UNKNOWN',
      applicationStatus: 'Custom Address',
      featuresNotes: 'Added via Auckland CBD address search',
      activeUnitRef: '',
      privateNotes: '',
      portalLabel: 'Address Check',
      isCustom: true,
    };

    onSelectApartment(onAddCustomApartments([newApt]).firstId);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
  };

  return (
    <div className="border-b border-slate-800 bg-slate-900/40 px-3 py-2.5 md:px-4">
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
            aria-hidden
          />
          <input
            id="cbd-address-search"
            name="cbdAddressSearch"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Type a CBD address"
            aria-label="Check any Auckland CBD address"
            className="min-h-9 w-full rounded-lg border border-slate-700 bg-slate-900 py-1.5 pl-8 pr-9 text-xs text-slate-100 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          />
          {searching && (
            <Loader2
              className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-sky-400"
              aria-hidden
            />
          )}
          {!searching && searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchResults([]);
                setSearchError(null);
              }}
              className="absolute right-0 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-white"
              aria-label="Clear address search"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>

        <button
          type="button"
          aria-pressed={pinDropMode === 'apartment'}
          onClick={() => onChangePinDropMode(pinDropMode === 'apartment' ? 'none' : 'apartment')}
          title="Click map to evaluate a custom apartment pin"
          className={`flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
            pinDropMode === 'apartment'
              ? 'bg-amber-500 text-slate-950'
              : 'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
          }`}
        >
          <MapPin className="h-3.5 w-3.5" aria-hidden />
          Use the map
        </button>
      </div>

      <div aria-live="polite" className="sr-only">
        {searching
          ? 'Searching Auckland CBD addresses…'
          : searchError
            ? searchError
            : searchResults.length > 0
              ? `${searchResults.length} matching addresses found.`
              : ''}
      </div>

      {(searchResults.length > 0 || searchError) && (
        <div className="mt-1.5 max-h-44 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 shadow-xl">
          {searchError ? (
            <div className="px-3 py-2 text-xs text-slate-400">{searchError}</div>
          ) : (
            searchResults.map((res, idx) => (
              <button
                key={`${res.lat}-${res.lng}-${idx}`}
                type="button"
                onClick={() => handleSelectGeocodedAddress(res)}
                className="flex w-full flex-col border-b border-slate-800 px-3 py-2 text-left last:border-b-0 hover:bg-slate-800/80"
              >
                <span className="text-xs font-semibold text-sky-300">{res.shortLabel}</span>
                <span className="truncate text-xs text-slate-400">{res.displayName}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};
