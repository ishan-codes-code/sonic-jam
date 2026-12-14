/**
 * Origin-tab back resolution for the settings flow (Settings, Account,
 * Server, Developers).
 *
 * These screens are tab-level routes in the (tabs) navigator, which uses
 * React Navigation's default backBehavior ('initialRoute'). A plain
 * router.back() therefore lands on Home (the initial route) instead of the
 * tab the screen was opened from — correct only by coincidence when opened
 * from Home, wrong from Search or Library. The header menu passes a `from`
 * param naming the origin tab, and back navigates to it explicitly — the
 * same pattern CollectionScreen uses (its `from` handling is unchanged).
 *
 * Settings is itself a tab-level screen, so returning to it with a bare
 * navigate('/settings') drops its `from` param and its next Back falls
 * back to Home. Settings therefore passes its own origin tab down to its
 * child screens (Server, Meet the dev), and those screens hand it back as
 * `from` when navigating to Settings, preserving the whole chain:
 * tab → Settings(from=tab) → child(from=tab) → Settings(from=tab) → tab.
 */

export type SettingsBackOrigin =
  | 'home'
  | 'search'
  | 'library'
  | 'settings';

export type SettingsBackHref =
  | '/home'
  | '/search'
  | '/library'
  | '/settings';

export type SettingsOriginTab = 'home' | 'search' | 'library';

const ORIGIN_HREFS: Record<SettingsBackOrigin, SettingsBackHref> = {
  home: '/home',
  search: '/search',
  library: '/library',
  settings: '/settings',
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
    origin === 'settings'
  ) {
    return ORIGIN_HREFS[origin];
  }
  return fallback;
}

/** Parses a `from` param down to a valid origin tab, if it is one. */
export function parseSettingsOriginTab(
  from: string | string[] | undefined,
): SettingsOriginTab | undefined {
  const origin = Array.isArray(from) ? from[0] : from;
  return origin === 'home' || origin === 'search' || origin === 'library'
    ? origin
    : undefined;
}

/**
 * Route back to Settings that restores its origin tab: when `from` carries
 * a valid origin tab (handed down by Settings to its child screens), the
 * returned route re-attaches it as Settings' `from` param; otherwise a
 * bare '/settings' (Settings' own Back then defaults to Home).
 */
export function settingsBackRoute(
  from: string | string[] | undefined,
): SettingsBackHref | { pathname: '/settings'; params: { from: SettingsOriginTab } } {
  const originTab = parseSettingsOriginTab(from);
  return originTab
    ? { pathname: '/settings', params: { from: originTab } }
    : '/settings';
}
