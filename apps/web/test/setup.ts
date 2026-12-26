import { initI18n } from '@/i18n';

declare global {
  // React 19 reads this in `act()`. Without the declaration, `tsc` rejects the index on `globalThis`.
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// React needs this explicit signal outside the browser so asynchronous updates performed by
// Vitest/jsdom renderers are treated as an `act`-aware environment.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Starts translation once for the whole suite, as the panel's and the site's entry points do
 * before rendering. Without this, `t()` returns the key itself and any test asserting a screen's
 * text fails for a reason that is not its own.
 *
 * The default namespace is `admin` because that is what most tests render; the site's tests ask
 * for `showcase` explicitly when they need it.
 */
initI18n('keres_test_language', 'admin');

// jsdom gaps the landing's tests exercise: `matchMedia` (theme detection) and `<dialog>`
// (the screenshot lightbox uses the native element for Esc and trapped focus; here it is
// enough to record opening and closing so a test can assert the behaviour).
if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
}
