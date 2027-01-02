import { useCallback, useEffect, useState } from 'react';
import { loadFlood, type FloodData, type FloodResult } from './flood';

/** undefined = not loaded yet, null = outside the mapped area */
export type FloodResults = Record<string, FloodResult | null>;

export function useFlood(enabled = true) {
  const [data, setData] = useState<FloodData | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const retry = useCallback(() => {
    setFailed(false);
    setLoading(true);
    loadFlood().then(
      (d) => {
        setData(d);
        setLoading(false);
      },
      () => {
        setFailed(true);
        setLoading(false);
      },
    );
  }, []);
  useEffect(() => {
    if (enabled && !data && !loading && !failed) retry();
  }, [enabled, data, loading, failed, retry]);
  return { data, failed, loading, retry };
}
