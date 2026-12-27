import { hashUploadToken, newUploadToken } from './crypto/token';
import type { Services } from './services';
import { storeBlob } from './store/blobs';
import type { BlobRole, SubmissionRow } from './store/submissions';
import { transaction } from './store/sql';

/**
 * The person's side of a sending, as the service owns it: which sending a link opens, and what
 * receiving its images does. The upload page only renders and refuses; the sequence - store every
 * image, mark the sending uploaded, burn the link - lives here so no route can reorder it.
 *
 * A link is valid only while its sending is `pending` and not expired. Every other case -
 * unknown, used, expired - looks the same to the caller, so the links cannot be probed.
 */

const MAX_TOKEN_LENGTH = 200;

/** One received image, as the page read it from the form. */
export interface ReceivedImage {
  role: BlobRole;
  bytes: Uint8Array;
  contentType: string;
}

/** The sending a link opens, or undefined: the link must name a pending sending that has not run out. */
export function openSubmissionFor(services: Services, token: string): SubmissionRow | undefined {
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) return undefined;
  const row = services.stores.submissions.byUploadTokenHash(hashUploadToken(token));
  if (!row || row.status !== 'pending' || row.expiresAt <= services.clock()) return undefined;
  return row;
}

/**
 * Stores every image of one sending, marks it uploaded and burns its link - the token hash is
 * replaced by the hash of a token nobody was ever given, so no copy of the link opens anything
 * again. The status change and the burn land in one transaction.
 *
 * Throws `BlobRefused` when a blob cannot be stored; the caller answers for it.
 */
export function receiveUpload(
  services: Services,
  row: SubmissionRow,
  images: readonly ReceivedImage[],
  now: number,
): void {
  for (const image of images) {
    storeBlob(services.stores, row.id, {
      role: image.role,
      plain: image.bytes,
      contentType: image.contentType,
      maxBytes: services.config.maxUploadBytes,
    });
  }
  transaction(services.stores.data, () => {
    services.stores.submissions.markUploaded(row.id, now);
    services.stores.submissions.setUploadTokenHash(row.id, newUploadToken().hash);
  });
}
