import React from 'react';
import { Waves } from 'lucide-react';
import { findingText, FLOOD_LEVEL, type FloodResult } from '../lib/flood';

export const FloodLine: React.FC<{
  result: FloodResult | null | undefined;
  failed: boolean;
  loading?: boolean;
  onOpen: () => void;
}> = ({ result, failed, loading = false, onOpen }) => (
  <p className="mt-2 flex items-start gap-1.5 text-xs text-slate-300">
    <Waves className="mt-px h-3.5 w-3.5 shrink-0 text-blue-300" aria-hidden />
    <span>
      {result ? (
        <>
          <span className={`font-semibold ${FLOOD_LEVEL[result.level].style}`}>
            {FLOOD_LEVEL[result.level].label}.
          </span>{' '}
          {result.findings.length > 0 && `${result.findings.map(findingText).join('; ')}. `}
        </>
      ) : (
        <span className="text-slate-400">
          {failed
            ? 'Flood maps did not load. '
            : result === null
              ? 'Outside the flood maps loaded here. '
              : loading
                ? 'Loading flood maps… '
                : 'Auckland Council flood & storm-tide zones. '}
        </span>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
        className="inline font-semibold text-sky-300 hover:underline"
      >
        {result || loading || failed ? 'Show on map' : 'Check on map'}
      </button>
    </span>
  </p>
);
