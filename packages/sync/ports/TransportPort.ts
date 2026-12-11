import type { ScopeId } from '../registry/EntityDefinition.js';
import type {
  PullRequest,
  PullResponse,
  PushRequest,
  PushResponse,
} from '../protocol/Transport.js';

/**
 * The only I/O the engine performs. HTTP, auth, retries and codecs live behind this port; the
 * engine sees canonical operations in and out.
 */
export interface TransportPort<TExtras = unknown> {
  push(request: PushRequest): Promise<PushResponse>;
  pull(request: PullRequest<TExtras>): Promise<PullResponse<TExtras>>;
  subscribe?(scopeId: ScopeId, onChange: () => void): () => void;
}
