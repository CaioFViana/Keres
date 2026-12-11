import type { ZodType } from 'zod';
import type { SyncOperation } from '../../protocol/SyncOperation.js';
import type {
  PullRequest,
  PullResponse,
  PushRequest,
  PushResponse,
} from '../../protocol/Transport.js';
import type { WireCodec } from '../../ports/WireCodecPort.js';
import { defineWireCodec } from '../defineWireCodec.js';

/**
 * The zod-backed wire codec helper (plan §9, "Tier 2 with Zod"): decode sides validate through
 * the host's existing zod schemas, then a field mapping translates to the canonical shapes.
 * Encode sides stay pure mapping. This module is the package's one sanctioned `zod` import —
 * `zod` is an optional peer, loaded only when a host imports `@keres/sync/codec/zod`.
 */
export interface ZodWireCodecConfig<
  TWireOperation,
  TWirePushResult,
  TWirePullResult = unknown,
  TExtras = unknown,
> {
  /** Validates one wire operation before `toOperation` maps it. */
  readonly operation: ZodType<TWireOperation>;
  /** Validates one wire push result before `toPushResponse` (or the canonical cast) maps it. */
  readonly pushResult: ZodType<TWirePushResult>;
  /** Validates one wire pull result. Without it, pull responses pass through cast. */
  readonly pullResult?: ZodType<TWirePullResult>;
  readonly fromOperation: (operation: SyncOperation) => TWireOperation;
  readonly toOperation: (wire: TWireOperation) => SyncOperation;
  /** Push request body. Default: the encoded operation array (the canonical push body). */
  readonly encodePush?: (request: PushRequest) => unknown;
  /** Push result mapping. Default: the validated wire value is already a `PushResponse`. */
  readonly toPushResponse?: (wire: TWirePushResult) => PushResponse;
  /** Pull request body/query. Default: the request itself (the canonical pull body). */
  readonly encodePull?: (request: PullRequest<TExtras>) => unknown;
  /** Pull result mapping. Default: the validated wire value is already a `PullResponse`. */
  readonly toPullResponse?: (wire: TWirePullResult) => PullResponse<TExtras>;
}

export function createZodWireCodec<
  TWireOperation,
  TWirePushResult,
  TWirePullResult = unknown,
  TExtras = unknown,
>(
  config: ZodWireCodecConfig<TWireOperation, TWirePushResult, TWirePullResult, TExtras>,
): WireCodec<TWireOperation, unknown, unknown, TExtras> {
  return defineWireCodec<TWireOperation, unknown, unknown, TExtras>({
    encodeOperation: (operation) => config.fromOperation(operation),
    decodeOperation: (raw) => config.toOperation(config.operation.parse(raw)),
    encodePush: (request) =>
      config.encodePush
        ? config.encodePush(request)
        : request.operations.map((operation) => config.fromOperation(operation)),
    decodePush: (raw) => {
      const wire = config.pushResult.parse(raw);
      return config.toPushResponse
        ? config.toPushResponse(wire)
        : (wire as unknown as PushResponse);
    },
    encodePull: (request) => (config.encodePull ? config.encodePull(request) : request),
    decodePull: (raw) => {
      if (!config.pullResult) return raw as unknown as PullResponse<TExtras>;
      const wire = config.pullResult.parse(raw);
      return config.toPullResponse
        ? config.toPullResponse(wire)
        : (wire as unknown as PullResponse<TExtras>);
    },
  });
}
