/**
 * The Content-Security-Policy of a published reader page.
 *
 * The page carries its own engine inside one inline `<script>` block. The policy used to pin
 * the SHA-256 of the three bundles the server currently serves, but a published page is
 * immutable: pinning today's engine bytes blocks every page published under an older engine
 * (browsers that understand hashes ignore `unsafe-inline` beside them), and the year-long
 * immutable cache made the result flip between reloads. So the script source is unpinned and
 * the sandbox is the boundary: scripts only, no fetches, no storage of its own, opaque origin.
 */
export const READER_CSP = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  'img-src data:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
