import type { ReactNode } from 'react';

/**
 * The settings icons: one small stroke drawing per adjustment, drawn inline so the admin
 * bundle needs no icon package for a dozen glyphs. Names are the setting they label, not
 * the picture — `users` is the maximum-users card, `book` the showcase card.
 */
export type SettingIconName =
  | 'autoManage'
  | 'registrationOpen'
  | 'maxUsers'
  | 'onboarding'
  | 'defaultTier'
  | 'nsfw'
  | 'currency'
  | 'tiersDisplay'
  | 'showcase'
  | 'landing'
  | 'hostedClient'
  | 'search'
  | 'favourites'
  | 'login'
  | 'siteName'
  | 'palette'
  | 'logo'
  | 'theme';

const PATHS: Record<SettingIconName, ReactNode> = {
  autoManage: (
    <>
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 3v4h-4" />
    </>
  ),
  registrationOpen: (
    <>
      <circle cx="10" cy="8" r="3.5" />
      <path d="M3.5 20c.6-3.4 3.2-5 6.5-5 1.2 0 2.3.2 3.2.7" />
      <path d="M18 15v6M15 18h6" />
    </>
  ),
  maxUsers: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.8-3.4 3.3-5 6.5-5s5.7 1.6 6.5 5" />
      <circle cx="17.5" cy="9" r="2.5" />
      <path d="M16 15.4c2.6.5 4.2 2 4.6 4.6" />
    </>
  ),
  onboarding: (
    <>
      <path d="M12 3l7 3v5c0 4.6-3 8.2-7 10-4-1.8-7-5.4-7-10V6l7-3z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  defaultTier: (
    <>
      <path d="M3 8l4.5 3L12 5l4.5 6L21 8l-1.6 9H4.6L3 8z" />
      <path d="M5 20.5h14" />
    </>
  ),
  nsfw: (
    <>
      <path d="M12 2.8c1.2 3-2.2 4.6-2.2 7a4.2 4.2 0 0 0 8.4 0c0-1.4-.5-2.4-1.3-3.3 1.7 1.1 2.6 2.7 2.6 4.7a7.5 7.5 0 1 1-15 .2C4.5 7.7 10.6 5.9 12 2.8z" />
    </>
  ),
  currency: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <circle cx="12" cy="12" r="3" />
      <path d="M6 12h.01M18 12h.01" />
    </>
  ),
  tiersDisplay: (
    <>
      <path d="M4 4h8l8 8-8 8-8-8V4z" />
      <circle cx="8.5" cy="8.5" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  showcase: (
    <>
      <path d="M12 6C10 4.5 7.5 4 4 4v14c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2V4c-3.5 0-6 .5-8 2z" />
      <path d="M12 6v14" />
    </>
  ),
  landing: (
    <>
      <path d="M3.5 11L12 4l8.5 7" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M10 20v-5.5h4V20" />
    </>
  ),
  hostedClient: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8.5 20h7M12 16v4" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20.5 20.5L16.7 16.7" />
    </>
  ),
  favourites: <path d="M19.5 13.6L12 21l-7.5-7.4A5.3 5.3 0 1 1 12 6.2a5.3 5.3 0 1 1 7.5 7.4z" />,
  login: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      <path d="M12 15.5h.01" />
    </>
  ),
  siteName: (
    <>
      <path d="M5 6.5V4h14v2.5" />
      <path d="M12 4v16" />
      <path d="M9 20h6" />
    </>
  ),
  palette: <path d="M12 3s6 6.6 6 11a6 6 0 0 1-12 0c0-4.4 6-11 6-11z" />,
  logo: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M3 17.5l5-4 4 3.2 2.8-2.2L21 19" />
    </>
  ),
  theme: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" />
    </>
  ),
};

export function SettingIcon({ name }: { name: SettingIconName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
