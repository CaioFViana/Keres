import {
  getNegotiatedSyncProtocol,
  setNegotiatedSyncProtocol,
} from '@/src/services/api/negotiatedSyncProtocol';

afterEach(() => {
  setNegotiatedSyncProtocol('https://a.example.com', null);
  setNegotiatedSyncProtocol('https://b.example.com', null);
});

describe('negotiatedSyncProtocol (per-server)', () => {
  it('keeps each server\u2019s negotiated version apart', () => {
    setNegotiatedSyncProtocol('https://a.example.com', 6);
    setNegotiatedSyncProtocol('https://b.example.com', 7);

    expect(getNegotiatedSyncProtocol('https://a.example.com')).toBe(6);
    expect(getNegotiatedSyncProtocol('https://b.example.com')).toBe(7);
    expect(getNegotiatedSyncProtocol('https://c.example.com')).toBeNull();
  });

  it('keys by origin, so a trailing slash or the /api suffix still finds the version', () => {
    setNegotiatedSyncProtocol('https://a.example.com/', 6);

    expect(getNegotiatedSyncProtocol('https://a.example.com')).toBe(6);
    expect(getNegotiatedSyncProtocol('https://a.example.com/api')).toBe(6);
  });

  it('clears only the server it is cleared for', () => {
    setNegotiatedSyncProtocol('https://a.example.com', 6);
    setNegotiatedSyncProtocol('https://b.example.com', 7);
    setNegotiatedSyncProtocol('https://a.example.com', null);

    expect(getNegotiatedSyncProtocol('https://a.example.com')).toBeNull();
    expect(getNegotiatedSyncProtocol('https://b.example.com')).toBe(7);
  });
});
