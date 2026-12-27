/** A link on an author's public page: a label the author wrote and a web address. */
export interface ProfileLink {
  label: string;
  url: string;
  /**
   * The known platform the address lives on (`ProfileLinkPlatform.id`), when there is one. Derived
   * from the address on the way in, never trusted from the client; absent for any other address.
   */
  platform?: string;
}

/** One platform an author link can be recognised as living on, by the hosts it is served from. */
export interface ProfileLinkPlatform {
  id: string;
  /** How the platform names itself; a proper noun in every language. */
  label: string;
  /** Hosts the platform is served from; subdomains count too. */
  hosts: readonly string[];
  /** The monogram a link to this platform is drawn with - initials, never a copied logo. */
  initials: string;
  /** Chip colour behind the monogram, the platform's own broad colour. */
  color: string;
}

/**
 * The platforms an author link can be recognised as, beyond a bare label and address: where writers and
 * artists actually keep their other work. Recognition only ever adds the platform's name and monogram to
 * the rendering - any public web address remains a valid link, labelled by host when it matches nothing.
 */
export const PROFILE_LINK_PLATFORMS: readonly ProfileLinkPlatform[] = [
  {
    id: 'ao3',
    label: 'Archive of Our Own',
    hosts: ['archiveofourown.org'],
    initials: 'AO3',
    color: '#9e1b1b',
  },
  { id: 'wattpad', label: 'Wattpad', hosts: ['wattpad.com'], initials: 'W', color: '#ff6129' },
  { id: 'pixiv', label: 'Pixiv', hosts: ['pixiv.net'], initials: 'PX', color: '#0096fa' },
  {
    id: 'deviantart',
    label: 'DeviantArt',
    hosts: ['deviantart.com'],
    initials: 'DA',
    color: '#00a651',
  },
  {
    id: 'artstation',
    label: 'ArtStation',
    hosts: ['artstation.com'],
    initials: 'AS',
    color: '#13aff0',
  },
  { id: 'behance', label: 'Behance', hosts: ['behance.net'], initials: 'Be', color: '#1769ff' },
  {
    id: 'furaffinity',
    label: 'FurAffinity',
    hosts: ['furaffinity.net'],
    initials: 'FA',
    color: '#faaf40',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    hosts: ['instagram.com'],
    initials: 'IG',
    color: '#c13584',
  },
  { id: 'x', label: 'X', hosts: ['x.com', 'twitter.com'], initials: 'X', color: '#111111' },
  { id: 'bluesky', label: 'Bluesky', hosts: ['bsky.app'], initials: 'Bl', color: '#0285ff' },
  {
    id: 'mastodon',
    label: 'Mastodon',
    hosts: ['mastodon.social'],
    initials: 'M',
    color: '#6364ff',
  },
  { id: 'tumblr', label: 'Tumblr', hosts: ['tumblr.com'], initials: 'T', color: '#36465d' },
  { id: 'tiktok', label: 'TikTok', hosts: ['tiktok.com'], initials: 'TT', color: '#111111' },
  {
    id: 'youtube',
    label: 'YouTube',
    hosts: ['youtube.com', 'youtu.be'],
    initials: 'YT',
    color: '#ff0000',
  },
  { id: 'twitch', label: 'Twitch', hosts: ['twitch.tv'], initials: 'TW', color: '#9146ff' },
  {
    id: 'pinterest',
    label: 'Pinterest',
    hosts: ['pinterest.com', 'pinterest.co.uk'],
    initials: 'P',
    color: '#e60023',
  },
  {
    id: 'steam',
    label: 'Steam',
    hosts: ['steamcommunity.com', 'store.steampowered.com'],
    initials: 'ST',
    color: '#171a21',
  },
  { id: 'itch', label: 'itch.io', hosts: ['itch.io'], initials: 'it', color: '#fa5c5c' },
  { id: 'kofi', label: 'Ko-fi', hosts: ['ko-fi.com'], initials: 'KF', color: '#ff5e5b' },
  { id: 'patreon', label: 'Patreon', hosts: ['patreon.com'], initials: 'PA', color: '#ff424d' },
  { id: 'substack', label: 'Substack', hosts: ['substack.com'], initials: 'SU', color: '#ff6719' },
  { id: 'github', label: 'GitHub', hosts: ['github.com'], initials: 'GH', color: '#333333' },
  { id: 'carrd', label: 'Carrd', hosts: ['carrd.co'], initials: 'CA', color: '#00b39b' },
];

/** The known platform with this id, when there is one. */
export function profileLinkPlatformById(id: string | undefined): ProfileLinkPlatform | null {
  if (!id) return null;
  return PROFILE_LINK_PLATFORMS.find((platform) => platform.id === id) ?? null;
}

/** The known platform an address lives on, by its host (subdomains included), or `null`. */
export function profileLinkPlatformForUrl(url: string): ProfileLinkPlatform | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;
  return (
    PROFILE_LINK_PLATFORMS.find((platform) =>
      platform.hosts.some((known) => host === known || host.endsWith(`.${known}`)),
    ) ?? null
  );
}

/**
 * What an author chose to say about themselves on the showcase's author page. Apart from `UserPublicInfo.bio`
 * (the short line friends see): nothing here reaches anyone but whoever opens the public page, and only once the
 * author has published a story.
 */
export interface OwnPublicProfile {
  /** A longer text than the bio, plain text with line breaks. `null` until the author writes one. */
  biography: string | null;
  /** Where else to find the author's work or plans (a site, a store, a social profile), in the author's order. */
  links: ProfileLink[];
  /** The key of a named palette (`themes` in `theme/palettes`) the author page is tinted with; `null` takes the site's own. */
  theme: string | null;
}
