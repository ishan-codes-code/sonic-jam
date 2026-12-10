import { usePlayer } from '@/features/playback';
import { searchYtm } from '@/features/search/api/ytmSearch.api';
import { buildPlayPayload } from '@/features/search/utils/playPayload';
import { isValidShareId, type ShareSource } from '../utils/shareLink';
import { toastImperative } from '@/features/Toast/utils/toastSingleton';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, View } from 'react-native';

// ─── iTunes API helpers ──────────────────────────────────────────────────────

const ITUNES_LOOKUP_BASE = 'https://itunes.apple.com/lookup';

interface ItunesLookupResult {
  wrapperType: 'track';
  kind: 'song';
  trackId: number;
  trackName: string;
  artistName: string;
  collectionName: string;
  previewUrl: string;
  artworkUrl100: string;
  trackTimeMillis: number;
  releaseDate: string;
  primaryGenreName: string;
}

interface ItunesLookupResponse {
  resultCount: number;
  results: ItunesLookupResult[];
}

async function fetchItunesSong(id: string): Promise<ItunesLookupResult> {
  const response = await fetch(`${ITUNES_LOOKUP_BASE}?id=${encodeURIComponent(id)}`);
  if (!response.ok) {
    throw new Error('Failed to fetch from iTunes API');
  }
  const data: ItunesLookupResponse = await response.json();
  if (!data.results || data.results.length === 0) {
    throw new Error('Song not found on iTunes');
  }
  return data.results[0];
}

function itunesToCleanResult(item: ItunesLookupResult) {
  const artwork = item.artworkUrl100?.replace('100x100bb', '600x600bb');
  const mins = Math.floor(item.trackTimeMillis / 60000);
  const secs = Math.floor((item.trackTimeMillis % 60000) / 1000);
  const durationStr = `${mins}:${secs.toString().padStart(2, '0')}`;
  const year = item.releaseDate ? new Date(item.releaseDate).getFullYear().toString() : '';

  return {
    id: item.trackId.toString(),
    title: item.trackName,
    artist: item.artistName,
    album: item.collectionName,
    artwork,
    preview: item.previewUrl,
    duration: durationStr,
    durationSec:
      item.trackTimeMillis > 0
        ? Math.round(item.trackTimeMillis / 1000)
        : undefined,
    year,
    genre: item.primaryGenreName,
    type: 'song' as const,
  };
}

// ─── Route ───────────────────────────────────────────────────────────────────

/**
 * /song/[id] — Deep-link / share resolver for a single song.
 *
 * The `:id` segment is an EXTERNAL id (never the backend UUID) and `source`
 * says how to resolve it: `itunes` (digits → iTunes lookup) or `ytm`
 * (11-char video id → backend `/search` match). Anything else is rejected
 * before any network call.
 *
 * Flow:
 *   1. Validate source + id
 *   2. Resolve metadata to a play payload (iTunes lookup or YTM search match)
 *   3. Fire play() — player shows an optimistic loading state
 *   4. Immediately redirect to /player
 *   5. On any failure → toast + redirect to /home
 *
 * Examples:
 *   sonic://song/dQw4w9WgXcQ?source=ytm
 *   https://music-sonic.vercel.app/song/1440833098?source=itunes
 */
export default function SongDeepLinkRoute() {
  const { id, source } = useLocalSearchParams<{ id: string; source?: string }>();
  const { play } = usePlayer();
  const router = useRouter();
  const didRun = useRef(false);

  useEffect(() => {
    // Guard: only run once even in StrictMode double-invocations
    if (didRun.current) return;
    didRun.current = true;

    function fail(text: string) {
      toastImperative.show({
        type: 'error',
        text1: text,
        visibilityTime: 4000,
      });
      router.replace('/home');
    }

    async function resolve() {
      // ── 1. Validate ───────────────────────────────────────────────────
      // Unknown source or malformed id → home before any network call.
      const rawId = typeof id === 'string' ? id.trim() : '';
      const validSource: ShareSource | null =
        source === 'itunes' || source === 'ytm' ? source : null;
      if (!validSource || !isValidShareId(validSource, rawId)) {
        fail('Invalid song link');
        return;
      }

      try {
        if (validSource === 'itunes') {
          // ── iTunes path: lookup → play ────────────────────────────────
          const itunesResult = await fetchItunesSong(rawId);
          const song = itunesToCleanResult(itunesResult);

          const trackPromise = play(buildPlayPayload(song));

          router.replace('/player');

          const track = await trackPromise;
          if (!track) {
            router.replace('/home');
          }
          return;
        }

        // ── YouTube Music path: match the video id via backend search ────
        // play() needs trackName + artistName (the backend cannot create a
        // song from a bare video id), so resolve metadata first and only
        // accept the exact video-id match.
        const results = await searchYtm(rawId);
        const row = results.find(
          (item) => item.youtubeId === rawId || item.id === rawId,
        );
        if (!row) {
          fail('Song not found');
          return;
        }

        const trackPromise = play(buildPlayPayload(row));

        router.replace('/player');

        const track = await trackPromise;
        if (!track) {
          router.replace('/home');
        }
      } catch (error: any) {
        fail(error?.message ?? 'Could not play song');
      }
    }

    resolve();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Invisible loader — user lands on the player almost instantly
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: '#0a0a0a',
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <ActivityIndicator size="large" color="#FFD54F" />
    </View>
  );
}
