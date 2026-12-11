import type { SyncPushResult } from '@keres/shared';
import type { TransportPort } from '@keres/sync/client';
import type { KeresAxiosInstance } from '@/src/services/api/apiClient';
import {
  keresV1Codec,
  type KeresPullExtras,
  type KeresPullPageResponse,
} from './keresWireCodec';

/**
 * The Keres Axios transport: implements the generic `TransportPort` over the app's HTTP client
 * and the v1 codec. Auth headers, protocol gating and retries stay in the Axios instance,
 * where they already were; this adapter only builds the deployed URLs/bodies and decodes the
 * deployed responses. The client is resolved per call because activation swaps it per story.
 */
export function createKeresSyncTransport(
  resolveClient: () => KeresAxiosInstance,
  codec: typeof keresV1Codec = keresV1Codec,
): TransportPort<KeresPullExtras> {
  return {
    async push(request) {
      const body = codec.encodePush(request);
      const response = await resolveClient().post<SyncPushResult>(
        `/sync/${request.scopeId}`,
        body,
        { signal: request.signal },
      );
      return codec.decodePush(response.data);
    },

    async pull(request) {
      const { query } = codec.encodePull(request);
      const queryString = Object.entries(query)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
        .join('&');
      const response = await resolveClient().get<KeresPullPageResponse>(
        `/sync/${request.scopeId}/pull?${queryString}`,
        { signal: request.signal },
      );
      return codec.decodePull(response.data);
    },
  };
}
