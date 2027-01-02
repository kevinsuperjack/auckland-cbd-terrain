import React, { useMemo } from 'react';
import { areaRentFor, areaRentsAt, rentVerdict } from '../lib/areaRent';

const VERDICT = {
  below: { text: 'Below the usual range', style: 'text-emerald-300' },
  typical: { text: 'Within the usual range', style: 'text-sky-200' },
  above: { text: 'Above the usual range', style: 'text-orange-300' },
};

export const AreaRentLine: React.FC<{ apartment: { lng: number; lat: number; layout: string; weeklyRentNzd: number } }> = ({ apartment }) => {
  const rent = useMemo(() => areaRentFor(apartment), [apartment]);
  if (!rent || apartment.weeklyRentNzd <= 0) return null;
  const verdict = VERDICT[rentVerdict(apartment.weeklyRentNzd, rent)];
  return (
    <p className="mt-2 text-xs text-slate-300">
      <span className={`font-semibold ${verdict.style}`}>{verdict.text}</span> for {rent.bedrooms}-bed apartments in {rent.area}: ${rent.low} to $
      {rent.high} a week, median ${rent.median}.{' '}
      <a
        href="https://www.tenancy.govt.nz/about-tenancy-services/data-and-statistics/rental-bond-data/"
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="text-slate-300 underline decoration-slate-400 underline-offset-2 hover:text-sky-300"
      >
        {rent.bonds} new rentals, {rent.period}
        {rent.small ? ', a small sample' : ''}
      </a>
    </p>
  );
};

/** Typical rents around a building, which has no rent of its own. */
export const AreaRentsLine: React.FC<{ place: { lng: number; lat: number } }> = ({ place }) => {
  const rents = useMemo(() => areaRentsAt(place), [place]);
  if (rents.length === 0) return null;
  return (
    <p className="mt-2 text-xs text-slate-300">
      <span className="font-semibold text-sky-200">Median rents in {rents[0].area}:</span>{' '}
      {rents.map((r) => `${r.bedrooms}-bed $${r.median}${r.small ? '*' : ''}`).join(', ')} a week.
      {rents.some((r) => r.small) && ' *Small sample.'}{' '}
      <a
        href="https://www.tenancy.govt.nz/about-tenancy-services/data-and-statistics/rental-bond-data/"
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="text-slate-300 underline decoration-slate-400 underline-offset-2 hover:text-sky-300"
      >
        New rentals, {rents[0].period}
      </a>
    </p>
  );
};
