import type { AxiosInstance, AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios';
import { negotiateSyncProtocol, SYNC_PROTOCOL_HEADER, SYNC_PROTOCOL_VERSION } from '@keres/shared';
import { AxiosError, create as createAxios, isAxiosError } from 'axios';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import type { ServerSelect } from '@/src/db/schema'; // Import ServerSelect
import { useConnectivityStore } from '@/src/state/sync/connectivityStore';
import { entityEventEmitter } from '@/src/state/events/EventEmitter';
import { canRefreshSessionWithCookie } from '@/src/services/auth/browserCookieSession';
import { isAllowedServerUrl } from '@/src/utils/auth/serverUrl';
import { logger } from '@/src/utils/logging/logger';
import {
  getNegotiatedSyncProtocol,
  setNegotiatedSyncProtocol,
} from '@/src/services/api/negotiatedSyncProtocol';

export const NO_RESPONSE_ERROR = 'NO_RESPONSE';
export const TIMEOUT_ERROR = 'TIMEOUT';
export const API_PREFIX = '/api';
/** The `code` of the 403 a pending account gets on every route but its verification (see the server's pendingAccess). */
export const VERIFICATION_PENDING_CODE = 'verification_pending';
/** Emitted with the server id when a bound server refuses a pending account; the app opens its verification screen. */
export const VERIFICATION_PENDING_EVENT = 'verification_pending';

/** The persisted server address is always its origin; HTTP calls belong below `/api`. */
export function apiBaseUrl(serverUrl: string): string {
  const origin = serverUrl.replace(/\/+$/, '');
  return origin.endsWith(API_PREFIX) ? origin : `${origin}${API_PREFIX}`;
}

export function apiUrl(serverUrl: string, endpoint: string): string {
  return `${apiBaseUrl(serverUrl)}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
}

/**
 * True when a request failed because the server could not be reached at all
 * (offline, server down, DNS/timeout) rather than because it answered with an error.
 *
 * Being offline is the normal state of an offline-first app, not an exceptional one:
 * callers should use this to fail quietly (a plain log, no `console.error` - which
 * React Native surfaces as a full-screen LogBox error - and no user notification)
 * instead of treating it like a bug.
 */
export function isOfflineError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const code = (error as AxiosError).code;
  return (
    code === NO_RESPONSE_ERROR ||
    code === TIMEOUT_ERROR ||
    code === 'ERR_NETWORK' ||
    code === 'ECONNABORTED'
  );
}

/**
 * True when the server refused the sync protocol version this build speaks (HTTP 426). The
 * server is reachable and fine - the app (or, for a self-hosted server, the server) is simply
 * behind, so the user gets an "update" message instead of a generic sync failure.
 */
export function isProtocolMismatchError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  return (error as AxiosError).response?.status === 426;
}

/**
 * True when the server refused the request because the account behind it is still waiting for its age check: the
 * account can do nothing but verify. Not an error of the connection or of the sync - the app sends the person to
 * the verification instead of reporting a failure.
 */
/**
 * True when the server refused the session itself and renewing it failed: a 401 that survived the
 * interceptor's one refresh-and-retry, or the `TOKEN_REFRESH_FAILED` the interceptor rejects with when
 * the refresh token is gone or was refused. On a sync path nothing but signing in again can fix it -
 * which is what the caller is told, instead of a bare "sync failed".
 */
export function isSessionExpiredError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const axiosError = error as AxiosError;
  return axiosError.response?.status === 401 || axiosError.code === 'TOKEN_REFRESH_FAILED';
}

export function isVerificationPendingError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const response = (error as AxiosError).response;
  return (
    response?.status === 403 &&
    (response.data as { code?: unknown } | undefined)?.code === VERIFICATION_PENDING_CODE
  );
}

/**
 * True when the server has no such story (HTTP 404 on a sync endpoint). The story was deleted
 * server-side: retrying changes nothing, so the engine deactivates the story instead of
 * hammering a settled fact on every cycle.
 */
export function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  return (error as AxiosError).response?.status === 404;
}

/**
 * True when a reachable server said "not right now": rate limited (429) or momentarily unable to
 * answer (502/503/504 - a restart, a proxy with no upstream). Nothing is wrong with the request and
 * nothing the user can do helps, so the sync backs off quietly instead of announcing a failure on
 * every retry the way a genuine error deserves.
 */
export function isTransientServerError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const status = (error as AxiosError).response?.status;
  return status === 429 || status === 502 || status === 503 || status === 504;
}

/** True when a request or sync cycle was cancelled via AbortSignal. */
export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = (error as { name?: string }).name;
  const code = (error as AxiosError).code;
  return name === 'AbortError' || name === 'CanceledError' || code === 'ERR_CANCELED';
}

// Define the structure for how the API client obtains and manages tokens
export interface TokenProvider {
  getAccessToken(): string | null;
  getRefreshToken(): string | null;
  getServerUrl(): string | null;
  refreshAccessToken(
    serverId: string,
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken: string } | null>;
  clearAuth(serverId: string): void;
}

export interface KeresAxiosInstance extends AxiosInstance {
  setBaseUrl(url: string): void;
  setTokenProvider(provider: TokenProvider | null): void;
  setActiveServer(server: ServerSelect | null): void; // New method
}

/**
 * A per-request mark that stops the token refresh cycle from re-entering forever - see
 * its use in the response interceptor.
 */
type RetriableRequestConfig = InternalAxiosRequestConfig & {
  _retriedAfterRefresh?: boolean;
  /** Set once a 426 renegotiation has already retried this request, so the heal never loops. */
  _retriedAfterProtocolNegotiation?: boolean;
};

// Single source of truth for credentials, keyed by serverId. This is what makes it
// safe to have many concurrent Axios instances (SyncEngineService's client, ad-hoc
// tempClients, refresh clients, the shared default apiClient) all interacting with
// different servers at the same time: a token refresh for server A can never leak
// into a request meant for server B, because each instance only ever looks up the
// token for the serverId it was explicitly configured with (see applyInterceptors).
//
// Token *providers* stay per Axios instance: configuring one client must not change
// how another refreshes or clears auth. The credential cache and refresh queues remain
// shared by serverId so concurrent clients talking to the same server still coordinate.
const serverTokenCache = new Map<
  string,
  { jwtToken: string | null; refreshToken: string | null }
>();

/** Default HTTP timeout so a hung server cannot block story deactivation / context switches forever. */
export const DEFAULT_HTTP_TIMEOUT_MS = 30_000;

export function updateServerTokenCache(
  serverId: string,
  jwtToken: string | null,
  refreshToken: string | null,
): void {
  serverTokenCache.set(serverId, { jwtToken, refreshToken });
}

export function clearServerTokenCache(serverId: string): void {
  serverTokenCache.delete(serverId);
}

/**
 * A server's access token, for whoever needs to authenticate outside Axios.
 *
 * The request interceptor resolves the header on its own and that is the normal route. Media
 * downloads, however, go straight to disk through `expo-file-system` - bringing a video into
 * the JS memory just for Axios to pass it on would blow the heap -, and since they do not go through the
 * interceptor they have to assemble the `Authorization` by hand.
 */
export function getServerAccessToken(serverId: string): string | null {
  return serverTokenCache.get(serverId)?.jwtToken || null;
}

interface RefreshState {
  isRefreshing: boolean;
  failedQueue: {
    resolve: (token: string | null) => void;
    reject: (reason: unknown) => void;
    config: InternalAxiosRequestConfig;
  }[];
}

// Refresh-in-flight state, keyed by serverId. Keeps the "only one refresh at a time"
// guarantee scoped to a single server instead of blocking/mixing refreshes across
// unrelated servers.
const refreshStateByServerId = new Map<string, RefreshState>();

/** Clears credentials and rejects refresh requests that belong to an app reset. */
export function clearAllServerAuthState(serverIds: string[]): void {
  for (const serverId of serverIds) {
    serverTokenCache.delete(serverId);
    const refreshState = refreshStateByServerId.get(serverId);
    if (refreshState) {
      processQueue(
        refreshState,
        new AxiosError('Authentication cleared by application reset.', 'AUTH_RESET'),
      );
      refreshStateByServerId.delete(serverId);
    }
  }
}

function getRefreshState(serverId: string): RefreshState {
  let state = refreshStateByServerId.get(serverId);
  if (!state) {
    state = { isRefreshing: false, failedQueue: [] };
    refreshStateByServerId.set(serverId, state);
  }
  return state;
}

function processQueue(state: RefreshState, error: AxiosError | null, token: string | null = null) {
  state.failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  state.failedQueue = [];
}

// Function to apply interceptors to an Axios instance. Each instance gets its own
// `currentServerId` and `tokenProvider` closures so it always knows which server it
// is acting on behalf of, independent of what any other instance is doing concurrently.
function applyInterceptors(instance: KeresAxiosInstance): void {
  let currentServer: ServerSelect | null = null;
  let tokenProvider: TokenProvider | null = null;

  instance.setActiveServer = (server: ServerSelect | null) => {
    currentServer = server;
  };

  instance.setTokenProvider = (provider: TokenProvider | null) => {
    tokenProvider = provider;
  };

  /**
   * Whether this request actually went to the server this instance is bound to.
   * Callers may pass an absolute URL aimed somewhere else entirely (the server
   * registration screen probes arbitrary addresses through the shared client), and
   * reporting those results would mark an unrelated server as up or down.
   */
  const targetsBoundServer = (config?: { url?: string; baseURL?: string }): boolean => {
    if (!currentServer?.url || !config) {
      return false;
    }
    const url = config.url || '';
    if (/^https?:\/\//i.test(url)) {
      return url.startsWith(currentServer.url);
    }
    return (config.baseURL || '').startsWith(currentServer.url);
  };

  // Request interceptor to add any necessary headers (e.g., auth tokens)
  instance.interceptors.request.use(
    (config) => {
      /**
       * Plain `http` goes to this device or the local network and nowhere else.
       *
       * The Android manifest has to permit cleartext traffic for a server at `192.168.x.x` to be reachable
       * at all, and the OS cannot restrict that to private addresses - so this is where it is held. The
       * server screens already refuse such an address; this covers one that got in some other way (an old
       * row, an absolute URL from a caller), before a token goes out in the clear.
       */
      const target = instance.getUri(config);
      if (/^http:\/\//i.test(target) && !isAllowedServerUrl(target)) {
        return Promise.reject(
          new AxiosError(
            'Plain http is only allowed on the local network',
            AxiosError.ERR_BAD_REQUEST,
            config,
          ),
        );
      }

      /**
       * Every request announces which synchronization protocol this build speaks.
       *
       * The protocol and the release move independently: most versions do not touch the wire, and
       * gating on the release would refuse peers that understand each other perfectly. Set here
       * rather than at the call sites because the server gates on its *absence* too - one forgetful
       * call site would be indistinguishable from an old app. Harmless to a server that ignores it.
       *
       * When a `/kerescheck` probe negotiated a lower version with this server (the ranges
       * overlap below this build's current), that negotiated version is announced instead:
       * an older server refuses anything outside its own range, ours included.
       */
      config.headers[SYNC_PROTOCOL_HEADER] = String(
        getNegotiatedSyncProtocol(currentServer?.url ?? target) ?? SYNC_PROTOCOL_VERSION,
      );

      const accessToken =
        (currentServer && serverTokenCache.get(currentServer.id)?.jwtToken) || null;
      if (
        accessToken &&
        !config.headers.Authorization &&
        !config.url?.includes('/auth/login') &&
        !config.url?.includes('/auth/refresh')
      ) {
        config.headers.Authorization = `Bearer ${accessToken}`;
      }
      return config;
    },
    (error) => {
      return Promise.reject(error);
    },
  );

  // Response interceptor for centralized error handling and token refresh
  instance.interceptors.response.use(
    (response) => {
      // Any answer at all - even an error status - proves the server is reachable.
      if (currentServer && targetsBoundServer(response.config)) {
        useConnectivityStore.getState().reportReachable(currentServer.id, currentServer.name);
      }
      return response;
    },
    async (error: AxiosError) => {
      const originalRequest = error.config;

      if (currentServer && targetsBoundServer(originalRequest)) {
        if (isOfflineError(error) || (!error.response && error.request)) {
          useConnectivityStore.getState().reportUnreachable(currentServer.id, currentServer.name);
        } else if (error.response) {
          useConnectivityStore.getState().reportReachable(currentServer.id, currentServer.name);
        }
      }

      // The central place every call of the app goes through: a pending account is sent to its verification once,
      // here, whichever call hit the refusal. The listener decides whether a navigation is needed (it is not, while
      // the verification screen is already in front).
      if (
        currentServer &&
        targetsBoundServer(originalRequest) &&
        isVerificationPendingError(error)
      ) {
        entityEventEmitter.emit(VERIFICATION_PENDING_EVENT, currentServer.id);
      }

      if (error.response?.status === 401 && tokenProvider && originalRequest && currentServer) {
        const retriableRequest = originalRequest as RetriableRequestConfig;
        // If it's a 401 and not a refresh token request itself
        if (
          !retriableRequest.url?.includes('/auth/refresh') &&
          !retriableRequest._retriedAfterRefresh
        ) {
          // A 401 after we have already refreshed the token and resent this same request is not
          // an expired token - it is the server refusing the request's own content (e.g. the wrong current
          // password on PUT /user/password or /user/recovery-codes). Without this mark, every
          // resend produces another 401, which fires another refresh (the refresh token is still valid)
          // and resends again - an infinite loop instead of letting the error reach the caller.
          retriableRequest._retriedAfterRefresh = true;
          const serverId = currentServer.id;
          const refreshState = getRefreshState(serverId);

          if (refreshState.isRefreshing) {
            // If token is already refreshing for this server, add to queue
            return new Promise((resolve, reject) => {
              refreshState.failedQueue.push({ resolve, reject, config: originalRequest });
            })
              .then(() => instance(originalRequest))
              .catch((err) => Promise.reject(err));
          }

          refreshState.isRefreshing = true;

          const refreshToken = serverTokenCache.get(serverId)?.refreshToken || null;

          if (!refreshToken && !canRefreshSessionWithCookie(currentServer.url)) {
            logger.debug('No refresh token available for token refresh. Clearing auth.');
            refreshState.isRefreshing = false;
            tokenProvider.clearAuth(serverId);
            processQueue(
              refreshState,
              new AxiosError(
                'Token refresh failed: No refresh token available.',
                'TOKEN_REFRESH_FAILED',
                originalRequest,
              ),
            );
            return Promise.reject(
              new AxiosError('Token refresh failed', 'TOKEN_REFRESH_FAILED', originalRequest),
            );
          }

          try {
            const refreshResult = await tokenProvider.refreshAccessToken(
              serverId,
              refreshToken ?? '',
            );

            if (refreshResult) {
              const newAccessToken = refreshResult.accessToken;
              // Update the original request with the new access token
              originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;

              // Update the shared cache so every instance configured for this server sees the new token
              updateServerTokenCache(serverId, newAccessToken, refreshResult.refreshToken);

              processQueue(refreshState, null, newAccessToken); // Resolve all queued requests
              return instance(originalRequest); // Retry the original request
            } else {
              logger.debug('Token refresh failed: refreshAccessToken returned null.');
              tokenProvider.clearAuth(serverId);
              processQueue(
                refreshState,
                new AxiosError('Token refresh failed', 'TOKEN_REFRESH_FAILED', originalRequest),
              );
              return Promise.reject(
                new AxiosError('Token refresh failed', 'TOKEN_REFRESH_FAILED', originalRequest),
              );
            }
          } catch (refreshError) {
            logger.debug('Error refreshing token:', refreshError);
            tokenProvider.clearAuth(serverId);
            processQueue(
              refreshState,
              new AxiosError(
                'Token refresh failed',
                'TOKEN_REFRESH_FAILED',
                originalRequest,
                isAxiosError(refreshError) ? refreshError.response : undefined,
              ),
            );
            return Promise.reject(
              new AxiosError(
                'Token refresh failed',
                'TOKEN_REFRESH_FAILED',
                originalRequest,
                isAxiosError(refreshError) ? refreshError.response : undefined,
              ),
            );
          } finally {
            refreshState.isRefreshing = false;
          }
        }
      }

      /**
       * A 426 here means the version announced for this server sits outside its range — most
       * often because no `/kerescheck` probe has negotiated yet (opening a story right after a
       * cold start, before the reconciliation probe answers): this build announced its current
       * protocol to a server that only serves an older one it also supports. The minimum exists
       * exactly for this: probe the server's range, announce the overlap and retry once, rather
       * than surfacing "update the app" for a pair that can talk. When the ranges truly do not
       * overlap there is nothing to retry with and the 426 falls through to the caller.
       */
      const protocolRetriable = originalRequest as RetriableRequestConfig | undefined;
      if (
        error.response?.status === 426 &&
        originalRequest &&
        !protocolRetriable?._retriedAfterProtocolNegotiation &&
        !originalRequest.url?.includes('/kerescheck')
      ) {
        try {
          const serverOrigin = currentServer?.url ?? instance.getUri(originalRequest);
          const headers = originalRequest.headers as unknown as {
            get?: (name: string) => string | null | undefined;
            [name: string]: unknown;
          };
          const announcedRaw =
            typeof headers?.get === 'function'
              ? headers.get(SYNC_PROTOCOL_HEADER)
              : headers?.[SYNC_PROTOCOL_HEADER];
          const announced = Number(announcedRaw ?? SYNC_PROTOCOL_VERSION);
          const check = await instance.get(apiUrl(serverOrigin, '/kerescheck'), {
            timeout: 5000,
            validateStatus: () => true,
          });
          const negotiated =
            check.status === 200 ? negotiateSyncProtocol(check.data?.syncProtocol) : null;
          if (negotiated !== null && negotiated !== announced) {
            setNegotiatedSyncProtocol(serverOrigin, negotiated);
            if (protocolRetriable) protocolRetriable._retriedAfterProtocolNegotiation = true;
            logger.debug(
              `Sync protocol renegotiated with ${serverOrigin}: announcing ${negotiated} instead of ${announced}.`,
            );
            return instance(originalRequest);
          }
        } catch {
          // The probe itself failed: fall through and let the original 426 reach the caller.
          logger.debug('Sync protocol renegotiation probe failed; keeping the original 426.');
        }
      }

      // Standard error handling
      if (isAxiosError(error)) {
        const requestLabel = `${originalRequest?.method?.toUpperCase() || 'GET'} ${originalRequest?.url || 'unknown'}`;

        if (error.code === 'ECONNABORTED' && error.message.includes('timeout')) {
          // Expected while offline - keep it to a one-liner (never log the raw XHR object).
          logger.debug(`API timeout: ${requestLabel}`);
          return Promise.reject(
            new AxiosError(
              'Request timed out. Please check your internet connection or server availability.',
              TIMEOUT_ERROR,
              originalRequest,
              error.request,
              error.response,
            ),
          );
        } else if (error.response) {
          logger.debug('API Response Error:', error.response.status, error.response.data);
          // The API's global `onError` (apps/api/src/index.ts) always picks a message that is
          // safe for the user before responding - discarding it and using a fixed generic
          // text hid things like "Story limit reached for your plan" behind "An
          // unexpected error occurred", which helps nobody understand what happened.
          const serverMessage = (error.response.data as { message?: string } | undefined)?.message;
          const errorMessage = serverMessage || 'An unexpected error occurred.';
          return Promise.reject(
            new AxiosError(
              `Server Error: ${error.response.status} - ${errorMessage}`,
              `SERVER_ERROR_${error.response.status}`,
              originalRequest,
              error.request,
              error.response,
            ),
          );
        } else if (error.request) {
          // Server unreachable. This is the normal offline path, not an exceptional
          // condition, so log a short line rather than dumping the whole XHR object.
          logger.debug(`API unreachable: ${requestLabel}`);
          return Promise.reject(
            new AxiosError(
              'No response received from the server. Please check your network connection.',
              NO_RESPONSE_ERROR,
              originalRequest,
              error.request,
              error.response,
            ),
          );
        } else {
          logger.debug('API Request Setup Error:', error.message);
          return Promise.reject(
            new AxiosError(
              `Request setup error: ${error.message}`,
              'REQUEST_SETUP_ERROR',
              originalRequest,
              error.request,
              error.response,
            ),
          );
        }
      }
      return Promise.reject(error);
    },
  );
}

// Global API client instance
const apiClient: KeresAxiosInstance = createAxios({
  timeout: DEFAULT_HTTP_TIMEOUT_MS,
}) as KeresAxiosInstance;
applyInterceptors(apiClient); // Apply interceptors (and setActiveServer / setTokenProvider) to the global instance

// Method to dynamically set the base URL for the global instance
apiClient.setBaseUrl = (url: string) => {
  apiClient.defaults.baseURL = apiBaseUrl(url);
  if (isWebPlatform()) {
    logger.debug(`API Client Base URL set to: ${url}`);
  }
};

// Function to create a new Axios instance with interceptors
export function createKeresAxiosInstance(config?: AxiosRequestConfig): KeresAxiosInstance {
  const instance = createAxios({
    timeout: DEFAULT_HTTP_TIMEOUT_MS,
    ...config,
    baseURL: config?.baseURL ? apiBaseUrl(config.baseURL) : config?.baseURL,
  }) as KeresAxiosInstance;
  applyInterceptors(instance); // Also sets instance.setActiveServer / setTokenProvider, scoped to this instance
  instance.setBaseUrl = (url: string) => {
    instance.defaults.baseURL = apiBaseUrl(url);
  };
  return instance;
}

// Function to create a new Axios instance WITHOUT interceptors
export function createPlainAxiosInstance(config?: AxiosRequestConfig): AxiosInstance {
  return createAxios({ timeout: DEFAULT_HTTP_TIMEOUT_MS, ...config });
}

export default apiClient;
