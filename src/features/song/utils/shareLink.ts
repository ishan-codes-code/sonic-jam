/**
 * Pure share-link helpers for songs (no native imports, safe for node:test).
 *
 * Song links carry an EXTERNAL id only — never the backend's internal UUID:
 *   {SHARE_LINK_BASE}/song/{externalId}?source=itunes|ytm
 *
 * Identity rule: a usable `youtubeId` (11-char video id) wins and shares as
 * `source=ytm`; otherwise a usable iTunes id (digits) shares as
 * `source=itunes`. Anything else yields no identity and the caller hides
 * Share instead of sending a link the receiver could not resolve.
 */

/** Public web host for share links. Must match the Android intent-filter host
 * in `app.json` (`android.intentFilters`) so tapping a shared link opens the
 * app, and the website route that renders `/song/:id` pages. This is the
 * app's universal-link identity — deliberately NOT `MEDIA_URL` (the backend
 * API host), which matches no intent filter. See `docs/SELF_HOST_IMPACT.md`. */
// Relative, not `@/`: tsc does not rewrite `@/` in test emit, so the
// node:test suite beside this module needs relative paths.
import { SHARE_LINK_BASE } from '../../../lib/shareLinkBase';

export type ShareSource = 'itunes' | 'ytm';

export interface ShareTarget {
  source: ShareSource;
  id: string;
  trackName: string;
}

const ITUNES_ID_RE = /^\d+$/;
const YTM_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function isValidShareId(
  source: ShareSource,
  id: unknown,
): id is string {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (!trimmed) return false;
  return source === 'ytm'
    ? YTM_ID_RE.test(trimmed)
    : ITUNES_ID_RE.test(trimmed);
}

export function buildShareUrl(source: ShareSource, id: string): string {
  return `${SHARE_LINK_BASE}/song/${encodeURIComponent(id.trim())}?source=${source}`;
}

/**
 * Identity input for the picker. `externalId` is the iTunes track id — never
 * a backend UUID and never a video id. Callers map their own row shape onto
 * these two fields (search rows: `youtubeId ?? id` for ytm, `id` for itunes).
 */
export type ShareableSong = {
  youtubeId?: string | null;
  externalId?: string | null;
};

export function pickShareIdentity(
  song: ShareableSong,
): { source: ShareSource; id: string } | null {
  if (
    typeof song.youtubeId === 'string' &&
    isValidShareId('ytm', song.youtubeId)
  ) {
    return { source: 'ytm', id: song.youtubeId.trim() };
  }
  if (
    typeof song.externalId === 'string' &&
    isValidShareId('itunes', song.externalId)
  ) {
    return { source: 'itunes', id: song.externalId.trim() };
  }
  return null;
}
