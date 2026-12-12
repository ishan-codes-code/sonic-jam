import type { CleanedSearchResult } from '@/features/search/types';
import type { PlaySongDto } from '@/features/playback/types';
import type { HomeSectionId, HomeSectionItem } from '../types';

// ─── Persisted section cache keys ─────────────────────────────────────────────

/** AsyncStorage key prefix for persisted /home/* responses. */
export const HOME_SECTION_STORAGE_PREFIX = 'home-sections:v1:';

/**
 * Storage key for one section response, scoped to server + user so a saved
 * copy can never surface under a different backend or account.
 */
export function homeSectionStorageKey(
    serverUrl: string,
    userId: string,
    section: HomeSectionId,
): string {
    return `${HOME_SECTION_STORAGE_PREFIX}${encodeURIComponent(serverUrl)}:${encodeURIComponent(userId)}:${section}`;
}

// ─── Identity ─────────────────────────────────────────────────────────────────

/** Stable track identity for a home item: server song, else video, else trackKey. */
export function mixTrackId(
    item: Pick<HomeSectionItem, 'songId' | 'youtubeId' | 'trackKey'>,
): string | null {
    return item.songId ?? item.youtubeId ?? item.trackKey ?? null;
}

/** Up to 4 cover images for a mix card (PlaylistArtwork collage), in order. */
export function mixCoverImages(items: HomeSectionItem[]): string[] {
    const images: string[] = [];
    for (const item of items) {
        if (item.image) images.push(item.image);
        if (images.length >= 4) break;
    }
    return images;
}

// ─── Playback payloads ────────────────────────────────────────────────────────

/**
 * Build the `/song/play` payload for a home item. Server songs play by
 * `songId`; everything else plays by `youtubeId` (preferred) or `trackKey` —
 * never as an `externalId` (that would resolve as a bogus new external song).
 * Returns null when the item carries no usable identity.
 */
export function buildHomePlayPayload(item: HomeSectionItem): PlaySongDto | null {
    if (item.songId) return { songId: item.songId };
    const base = {
        trackName: item.trackName,
        artistName: item.artistName,
        image: item.image ?? undefined,
        duration: item.duration ?? undefined,
    };
    if (item.youtubeId) return { ...base, youtubeId: item.youtubeId };
    if (item.trackKey) return { ...base, trackKey: item.trackKey };
    return null;
}

// ─── Because-you-played rows ──────────────────────────────────────────────────

const formatDuration = (seconds: number | null): string => {
    if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
};

/**
 * Map a home item onto the searched-song row shape for HorizontalSongCard.
 * Only items with a youtubeId can play as 'ytm' rows; the rest return null
 * and are skipped by the section.
 */
export function toYtmSearchResult(item: HomeSectionItem): CleanedSearchResult | null {
    if (!item.youtubeId) return null;
    return {
        id: item.youtubeId,
        title: item.trackName,
        artist: item.artistName,
        album: '',
        artwork: item.image ?? undefined,
        preview: '',
        duration: formatDuration(item.duration),
        durationSec: item.duration ?? undefined,
        year: '',
        genre: 'Music',
        type: 'song',
        source: 'ytm',
        youtubeId: item.youtubeId,
    };
}

export function toYtmSearchResults(items: HomeSectionItem[]): CleanedSearchResult[] {
    return items
        .map(toYtmSearchResult)
        .filter((row): row is CleanedSearchResult => row !== null);
}
