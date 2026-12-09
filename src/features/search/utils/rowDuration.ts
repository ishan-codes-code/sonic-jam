import type { CleanedSearchResult } from '../types';

/**
 * Row duration for search result rows. Prefers the exact `durationSec` when
 * the source provided one; falls back to the display `duration` string for
 * rows persisted before `durationSec` existed. Returns `undefined` when
 * there is nothing worth rendering (zero, missing, or the '0:00' sentinel).
 */
export function formatRowDuration(song: CleanedSearchResult): string | undefined {
  const sec = song.durationSec;
  if (typeof sec === 'number' && Number.isFinite(sec) && sec > 0) {
    const total = Math.floor(sec);
    const secs = total % 60;
    const mins = Math.floor(total / 60);
    if (mins >= 60) {
      const hours = Math.floor(mins / 60);
      const remMins = mins % 60;
      return `${hours}:${String(remMins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }
  const raw = song.duration;
  if (typeof raw === 'string' && raw.length > 0 && raw !== '0:00') {
    return raw;
  }
  return undefined;
}
