import { useCallback } from 'react';
import * as Haptics from 'expo-haptics';
import { randomStartIndex } from '@/features/playback/utils/playOrder';
import type { PlaySongDto, PlaySongMetadata, PlaylistTrack } from '@/features/playback/types';
import type { Collection, CollectionTrack } from '../types';
import { usePlaybackStore } from '@/features/playback';

// ── Collection playback: Play all + song-press handling ────────────
// Split from CollectionScreen (move only). The screen owns data loading
// and passes the loaded collection + player commands in.

function buildMixTrackPayload(track: CollectionTrack): PlaySongMetadata | { songId: string } | null {
    if (track.songId) return { songId: track.songId };
    const seconds = Number(track.duration);
    const base = {
        trackName: track.title,
        artistName: track.artist,
        image: track.artwork,
        duration: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    };
    if (track.youtubeId) return { ...base, youtubeId: track.youtubeId };
    if (track.trackKey) return { ...base, trackKey: track.trackKey };
    return null;
}


export function useCollectionPlayback(deps: {
    collection: Collection | undefined;
    rawSongs: PlaylistTrack[] | undefined;
    playbackToken: string | undefined;
    isThisQueueActive: boolean;
    play: (payload: PlaySongDto) => Promise<unknown>;
    playPlaylist: (songs: PlaylistTrack[], startIndex: number, playlistId: string, playbackToken?: string) => Promise<void>;
    playNext: (payload: PlaySongDto) => Promise<void>;
    addToQueue: (payload: PlaySongDto) => Promise<void>;
    skipToPlaylistIndex: (songs: PlaylistTrack[], playlistIndex: number, playlistId: string, playbackToken?: string) => Promise<void>;
}) {
    const { collection, rawSongs, playbackToken, isThisQueueActive, play, playPlaylist, playNext, addToQueue, skipToPlaylistIndex } = deps;

    // Stable queue handlers for the rows (rows must not call usePlayer()).
    const handlePlayNext = useCallback((payload: PlaySongDto) => {
        void playNext(payload);
    }, [playNext]);

    const handleAddToQueue = useCallback((payload: PlaySongDto) => {
        void addToQueue(payload);
    }, [addToQueue]);

    // ── Play all ─────────────────────────────────────────────────────────────
    const handlePlay = useCallback(() => {
        if (!collection || collection.tracks.length === 0) return;

        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

        if (collection.isMix) {
            // Mix play-all kicks off the first track by its own identity
            // (songId / youtubeId / trackKey — never externalId).
            const payload = buildMixTrackPayload(collection.tracks[0]);
            if (payload) play(payload);
            return;
        }

        if (!collection.isRemote && rawSongs?.length) {
            // Local playlist — play the full queue at once. Header Play with
            // shuffle on starts on a random song (a tap starts on itself).
            const start = usePlaybackStore.getState().shuffleEnabled
                ? randomStartIndex(rawSongs.length, Math.random)
                : 0;
            playPlaylist(rawSongs, start, collection.id, playbackToken);
        } else {
            // Remote album — kick off the first track; subsequent tracks
            // are played individually as the user taps them
            const first = collection.tracks[0];
            play({
                trackName: first.title,
                artistName: first.artist,
                image: first.artwork,
                externalId: first.id,
                duration: Number(first.duration),
            });
        }
    }, [collection, rawSongs, playbackToken, play, playPlaylist]);

    // ── Song press ───────────────────────────────────────────────────────────
    const handleSongPress = useCallback((track: CollectionTrack) => {
        if (collection?.isMix) {
            // Mix tracks resolve by their own identity only: songId plays
            // the server song; otherwise youtubeId/trackKey metadata —
            // never externalId.
            const payload = buildMixTrackPayload(track);
            if (payload) play(payload);
            return;
        }

        const index = collection?.tracks.findIndex((t) => t.id === track.id) ?? -1;

        if (collection && !collection.isRemote && rawSongs?.length && index !== -1) {
            if (isThisQueueActive) {
                // Playlist taps go by song identity, not collection index:
                // native positions diverge from playlist positions while
                // pending tracks resolve, while shuffled, and under manual
                // picks — and shuffle-on taps reshuffle after the tapped song.
                void skipToPlaylistIndex(rawSongs, index, collection.id, playbackToken);
            } else {
                // Play playlist starting from this index
                playPlaylist(rawSongs, index, collection.id, playbackToken);
            }
            return;
        }

        if (track.songId) {
            // Local playlist track fallback — use server song id
            play({ songId: track.songId });
        } else {
            // Remote iTunes track — use externalId (iTunes track id)
            play({
                trackName: track.title,
                artistName: track.artist,
                image: track.artwork,
                externalId: track.id,
                duration: Number(track.duration),
            });
        }
    }, [play, playPlaylist, skipToPlaylistIndex, collection, isThisQueueActive, rawSongs, playbackToken]);

    return { handlePlay, handleSongPress, handlePlayNext, handleAddToQueue };
}
