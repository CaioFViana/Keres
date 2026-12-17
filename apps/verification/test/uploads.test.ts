import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSubmissionFor, receiveUpload } from '../src/uploads';
import { BlobRefused, readBlob } from '../src/store/blobs';
import { harness, T0, type Harness } from './helpers/harness';
import { startSending } from './pages/helpers';

const DAY = 24 * 60 * 60 * 1000;
const image = (text: string) => new TextEncoder().encode(text);

let h: Harness;

beforeEach(() => {
  h = harness();
});
afterEach(() => {
  h.close();
});

describe('openSubmissionFor', () => {
  it('opens a pending sending by its link token', async () => {
    const sending = await startSending(h);

    const row = openSubmissionFor(h.state, sending.token);

    expect(row?.id).toBe(sending.id);
    expect(row?.status).toBe('pending');
  });

  it('refuses unknown, over-long and expired links alike', async () => {
    const sending = await startSending(h);

    expect(openSubmissionFor(h.state, 'no-such-token')).toBeUndefined();
    expect(openSubmissionFor(h.state, 'x'.repeat(201))).toBeUndefined();

    h.setNow(T0 + 31 * DAY);
    expect(openSubmissionFor(h.state, sending.token)).toBeUndefined();
  });
});

describe('receiveUpload', () => {
  it('stores the images, marks the sending uploaded and burns the link', async () => {
    const sending = await startSending(h);
    const row = openSubmissionFor(h.state, sending.token);
    if (!row) throw new Error('the link should open');

    receiveUpload(
      h.state,
      row,
      [
        { role: 'document-front', bytes: image('front-bytes'), contentType: 'image/png' },
        { role: 'photo', bytes: image('photo-bytes'), contentType: 'image/png' },
      ],
      T0,
    );

    const after = h.state.stores.submissions.byId(sending.id);
    expect(after?.status).toBe('uploaded');
    expect(after?.uploadedAt).toBe(T0);
    expect(after?.uploadTokenHash).not.toBe(row.uploadTokenHash);
    expect(openSubmissionFor(h.state, sending.token)).toBeUndefined();
    expect(readBlob(h.state.stores, sending.id, 'document-front')).toEqual(
      Buffer.from(image('front-bytes')),
    );
    expect(readBlob(h.state.stores, sending.id, 'photo')).toEqual(
      Buffer.from(image('photo-bytes')),
    );
  });

  it('refuses a blob it cannot store and leaves the link open', async () => {
    const sending = await startSending(h);
    const row = openSubmissionFor(h.state, sending.token);
    if (!row) throw new Error('the link should open');

    expect(() =>
      receiveUpload(
        h.state,
        row,
        [{ role: 'photo', bytes: new Uint8Array(), contentType: 'image/png' }],
        T0,
      ),
    ).toThrow(BlobRefused);

    expect(h.state.stores.submissions.byId(sending.id)?.status).toBe('pending');
    expect(openSubmissionFor(h.state, sending.token)?.id).toBe(sending.id);
  });
});
