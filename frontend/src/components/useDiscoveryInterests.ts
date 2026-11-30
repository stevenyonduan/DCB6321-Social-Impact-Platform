import { useEffect, useState } from 'react';
import { ApiError } from '../api/auth';
import { loadInterestCatalog, type Interest } from '../api/interests';

export type DiscoveryCatalog = Interest[] | 'error' | 'retrying';

export function useDiscoveryInterests(
  accessToken: string,
  onUnauthorized: () => void,
  enabled = true,
) {
  const [catalog, setCatalog] = useState<DiscoveryCatalog>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void loadInterestCatalog(accessToken, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) setCatalog(items);
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401)
          onUnauthorized();
        else setCatalog('error');
      },
    );
    return () => controller.abort();
  }, [accessToken, attempt, enabled, onUnauthorized]);

  return {
    catalog,
    retry: () => {
      setCatalog('retrying');
      setAttempt((value) => value + 1);
    },
  };
}
