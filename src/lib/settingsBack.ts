/**
 * Origin-tab back resolution for the settings flow (Settings, Account,
 * Server, Developers).
 *
 * These screens are tab-level routes in the (tabs) navigator, which uses
 * React Navigation's default backBehavior ('initialRoute'). A plain
 * router.back() therefore lands on Home (the initial route) instead of the
 * tab the screen was opened from — correct only by coincidence when opened
 * from Home, wrong from Search or Library. The header menu and the
 * settings-flow rows pass a `from` param naming the origin screen, and back
 * navigates to it explicitly — the same pattern CollectionScreen uses
 * (its `from` handling is unchanged).
 */

export type SettingsBackOrigin =
  | 'home'
  | 'search'
  | 'library'
  | 'settings'
  | 'account';

export type SettingsBackHref =
  | '/home'
  | '/search'
  | '/library'
  | '/settings'
  | '/settings/account';

const ORIGIN_HREFS: Record<SettingsBackOrigin, SettingsBackHref> = {
  home: '/home',
  search: '/search',
  library: '/library',
  settings: '/settings',
  account: '/settings/account',
};

/**
 * Maps a route `from` param to the screen Back should land on. Unknown or
 * missing origins fall back to `fallback` ('/home' unless the caller has a
 * closer parent, e.g. Server → Settings).
 */
export function resolveSettingsBackHref(
  from: string | string[] | undefined,
  fallback: SettingsBackHref = '/home',
): SettingsBackHref {
  const origin = Array.isArray(from) ? from[0] : from;
  if (
    origin === 'home' ||
    origin === 'search' ||
    origin === 'library' ||
    origin === 'settings' ||
    origin === 'account'
  ) {
    return ORIGIN_HREFS[origin];
  }
  return fallback;
}
