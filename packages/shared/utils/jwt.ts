/**
 * The payload of a JWT, decoded - never verified: signature checking belongs to whoever
 * issued-checks the token (the API, with its keys), while a client only reads claims it
 * already trusts the issuer for (expiry, to decide whether to refresh). base64url is
 * translated to base64 and unpadded input padded, which `atob` alone rejects - payloads
 * whose encoding contains `-` or `_` used to decode as nothing.
 */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const parsed: unknown = JSON.parse(atob(padded));
    return parsed !== null && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
