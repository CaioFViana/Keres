import type { ShowcasePackDetail } from '@keres/shared';
import { useMemo } from 'react';
import { useLoadedResource } from '@/src/hooks/lists/useLoadedResource';
import { showcaseApiService, type ShowcaseSource } from '@/src/services/api/ShowcaseApiService';
import { showcaseReadFailure } from './showcaseReadStatus';

export type ShowcasePackState =
  | { status: 'loading' }
  | { status: 'not_found' }
  | { status: 'unreachable' }
  | { status: 'failed' }
  | { status: 'ready'; pack: ShowcasePackDetail };

/** One pack of a server's public site, whole and checked, ready to be installed. */
export function useShowcasePack(source: ShowcaseSource | null, packId: string): ShowcasePackState {
  const load = useMemo(
    () => (source ? () => showcaseApiService.getPack(source, packId) : null),
    [source, packId],
  );
  const { data, failed, error } = useLoadedResource<ShowcasePackDetail | null>({
    load,
    initial: null,
    label: 'the pack',
    quiet: true,
  });

  return useMemo<ShowcasePackState>(
    () =>
      data
        ? { status: 'ready', pack: data }
        : failed
          ? { status: showcaseReadFailure(error) }
          : { status: 'loading' },
    [data, failed, error],
  );
}
