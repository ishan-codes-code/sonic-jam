import { useQuery } from '@tanstack/react-query';
import { lyricsApi } from '../api/lyricsApi';
import { lyricsKeys } from '../api/lyricsKeys';
import type { LyricsResponse } from '../types';

// Synced/plain lyrics change only when the backend re-matches (after a
// correction changes duration) — and corrections invalidate these keys — so
// a long stale window is safe.
const LYRICS_STALE_TIME_MS = 10 * 60 * 1000;

/**
 * Lyrics for one song. Fetches only when `enabled` (the lyrics view is open)
 * and a song id exists — nothing is fetched while the view is closed.
 */
export function useLyrics(songId: string | null | undefined, enabled: boolean) {
  const query = useQuery<LyricsResponse, Error>({
    queryKey: lyricsKeys.song(songId ?? ''),
    queryFn: () => {
      if (!songId) throw new Error('useLyrics: missing songId');
      return lyricsApi.get(songId);
    },
    enabled: enabled && !!songId,
    staleTime: LYRICS_STALE_TIME_MS,
    retry: 1,
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
