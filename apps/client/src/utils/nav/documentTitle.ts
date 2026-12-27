import { useFocusEffect } from '@react-navigation/native';
import { useCallback } from 'react';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';

/**
 * Sets `document.title` directly - a no-op on native (Android/iOS), where `document` doesn't
 * exist and there's no OS-level equivalent to drive without native code.
 *
 * Detail screens call this directly, alongside their existing `navigation.getParent()?.setOptions`
 * call, rather than relying solely on `DocumentTitleSync`'s navigation-options listener: their
 * header title resolves in two steps (an immediate "Loading..." followed by the real name once
 * an async fetch completes), and that second, in-place update - not accompanied by an actual
 * navigation transition - isn't reliably picked up by that listener. Calling this directly, right
 * after `setOptions`, guarantees `document.title` matches what's actually shown.
 */
/**
 * The unseen count the title carries as `(N)` while the tab is in the background - set by the
 * notification center from the unseen stores, read here so every screen's own title call composes
 * with it instead of overwriting it. Zero (or unset) shows no prefix, exactly as before.
 */
let titleBadge = 0;

export function setTitleBadge(count: number) {
  titleBadge = Math.max(0, count);
  if (!isWebPlatform()) return;
  const current = document.title.replace(/^\(\d+\)\s*/, '');
  document.title = titleBadge > 0 ? `(${titleBadge}) ${current}` : current;
}

export function setDocumentTitle(title: string) {
  if (!isWebPlatform()) return;
  const base = title ? `Keres: ${title}` : 'Keres';
  document.title = titleBadge > 0 ? `(${titleBadge}) ${base}` : base;
}

/**
 * Keeps the Electron/browser title in lockstep with a screen while it is focused.
 *
 * React Navigation leaves screens mounted when another route is pushed or when a nested
 * drawer is selected. A plain mount effect therefore preserves the previous screen's title
 * when returning. This hook deliberately follows the navigation focus lifecycle instead.
 */
export function useDocumentTitle(title: string) {
  useFocusEffect(
    useCallback(() => {
      setDocumentTitle(title);
    }, [title]),
  );
}
