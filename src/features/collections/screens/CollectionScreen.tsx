import React, { useCallback, useMemo, useRef, useState } from 'react';
import { BackHandler, View, ActivityIndicator, Platform } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Text } from '@/components/ui/text';
import { mapHomeSectionToCollection, useCollection } from '../hooks/useCollection';
import { useHomeSection } from '@/features/home/hooks/useFeedSections';
import { MIX_SECTION_IDS } from '@/features/home/types';
import type { HomeSectionId } from '@/features/home/types';
import type { PlaySongDto, PlaySongMetadata } from '@/features/playback/types';
import { CollectionAlbumHeader } from '../components/CollectionAlbumHeader';
import { StickyCollectionHeader } from '../components/StickyCollectionHeader';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Collection, CollectionTrack } from '../types';
import Animated, {
    useSharedValue,
    useAnimatedScrollHandler,
} from 'react-native-reanimated';
import { useArtworkColors, FALLBACK_ARTWORK_COLORS } from '@/features/artwork-colors';
import { LinearGradient } from 'expo-linear-gradient';
import AnimatedPressable from '@/components/AnimatedPressable';
import { AlertCircle, RefreshCw, Music2, Share2, Pencil, Trash2, Play } from 'lucide-react-native';
import { Icon } from '@/components/ui/icon';
import { usePlaybackStore, usePlayer } from '@/features/playback';
import { hasUsableStreamUrl } from '@/features/playback/utils/streamHelpers';
import { MINIPLAYER_LIST_BOTTOM_PADDING } from '@/features/miniplayer/constants';
import SongListCard from '../components/SongListCard';
import * as Haptics from 'expo-haptics';
import { useAuth } from '@/features/auth';
import { useToast } from '@/features/Toast/hooks/useToast';
import { useBottomSheet } from '@/features/drawer';
import { OptionsDrawer } from '@/features/drawer/components/OptionsDrawer';
import { useLibrary } from '@/features/library/hooks/useLibrary';
import { Playlist } from '@/features/library/types';
import { AddPlaylistModal } from '@/features/library/components/AddPlaylistModal';
import { DeletePlaylistDialog } from '@/features/library/components/DeletePlaylistDialog';
import { Share } from 'react-native';
import { MEDIA_URL } from '@/api/apiClient';
import { isAxiosError } from 'axios';

// ─── Constants ────────────────────────────────────────────────────────────────

const HEADER_THRESHOLD = 200;
const ITEM_HEIGHT = 64;
// Backend song ids are UUIDs; the server 500s on malformed ids instead of 400,
// so never send a non-UUID to the remove endpoint.
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─── Screen ───────────────────────────────────────────────────────────────────

/**
 * Play payload for a mix track: server songs by songId; everything else by
 * youtubeId (preferred) or trackKey — never as an externalId. Null when the
 * track carries no usable identity (mapper drops those rows, so this is a
 * defensive guard only).
 */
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

type CollectionFromTab = 'home' | 'library' | 'search';

const FROM_TAB_HREF: Record<CollectionFromTab, '/home' | '/library' | '/search'> = {
    home: '/home',
    library: '/library',
    search: '/search',
};

export const CollectionScreen = () => {
    const { id, isRemote, mix, from } = useLocalSearchParams<{ id: string; isRemote: string; mix: string; from: string }>();

    const insets = useSafeAreaInsets();
    const scrollY = useSharedValue(0);

    const isRemoteVal = isRemote === 'true';
    // Personalised home mixes (?mix=<section>): read the SAME
    // ['home', section] query the home card used, so the mix opens from
    // cache; the normal collection query stays disabled.
    const mixSection = (MIX_SECTION_IDS as string[]).includes(mix ?? '')
        ? (mix as HomeSectionId)
        : undefined;
    const isMix = !!mixSection;
    const mixQuery = useHomeSection(mixSection ?? 'on-repeat', isMix);

    const {
        data: regularCollection,
        rawSongs,
        playbackToken,
        isLoading: isRegularLoading,
        isError: isRegularError,
        refetch: refetchRegular,
    } = useCollection(isMix ? '' : id, isRemoteVal);

    const collection = useMemo(
        () =>
            isMix
                ? (mixQuery.data ? mapHomeSectionToCollection(mixSection, mixQuery.data) : undefined)
                : regularCollection,
        [isMix, mixSection, mixQuery.data, regularCollection],
    );
    const isLoading = isMix ? mixQuery.isLoading : isRegularLoading;
    // Mix error state only when there is no data (saved/stale data wins).
    const isError = isMix ? mixQuery.isError && !mixQuery.data : isRegularError;
    const refetch = isMix ? mixQuery.refetch : refetchRegular;

    const currentSong = usePlaybackStore((s) => s.currentSong);
    const playlistMeta = usePlaybackStore((s) => s.playlistMeta);
    const isThisQueueActive = playlistMeta?.playlistId === collection?.id;

    const router = useRouter();

    // ── Back (single handler for header arrow + Android hardware back) ───────
    // Callers pass from=home|library|search; goBack navigates to that tab
    // (never push). Without `from` (deep link): albums and mixes go Home,
    // playlists go Library — decided from the loaded collection when known,
    // else from the mix/isRemote params while it loads.
    const fromTab: CollectionFromTab | undefined =
        from === 'home' || from === 'library' || from === 'search' ? from : undefined;

    const goBack = useCallback(() => {
        const tab: CollectionFromTab =
            fromTab ??
            (collection
                ? collection.isMix || collection.type === 'album'
                    ? 'home'
                    : 'library'
                : isMix || isRemoteVal
                    ? 'home'
                    : 'library');
        router.navigate(FROM_TAB_HREF[tab]);
    }, [fromTab, collection, isMix, isRemoteVal, router]);

    const goBackRef = useRef(goBack);
    goBackRef.current = goBack;

    // Hardware back only while this screen is focused (blur removes it).
    useFocusEffect(
        useCallback(() => {
            const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
                goBackRef.current();
                return true;
            });
            return () => subscription.remove();
        }, []),
    );

    const { user } = useAuth();
    const toast = useToast();
    const { open, close } = useBottomSheet();
    const { deletePlaylist, isDeleting, updatePlaylist, isUpdating, removeSongFromPlaylist, isRemoving } = useLibrary();

    const [playlistToDelete, setPlaylistToDelete] = useState<Playlist | null>(null);
    const [playlistToEdit, setPlaylistToEdit] = useState<Playlist | null>(null);

    const handleUpdatePlaylist = async (data: { name?: string; description?: string; isPublic?: boolean }) => {
        if (!playlistToEdit) return;
        try {
            await updatePlaylist({
                playlistId: playlistToEdit.id,
                payload: data
            });
            setPlaylistToEdit(null);
            toast.success('Playlist updated');
            refetch();
        } catch (error) {
            toast.error('Failed to update playlist');
        }
    };

    const confirmDelete = async () => {
        if (!playlistToDelete) return;

        try {
            await deletePlaylist(playlistToDelete.id);
            toast.success('Playlist deleted');
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            router.replace('/library');
        } catch (error) {
            toast.error('Failed to delete playlist');
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        } finally {
            setPlaylistToDelete(null);
        }
    };
    const shareCollection = useCallback(async () => {
        if (!collection || collection.isMix) return;
        if (!collection.isRemote && !collection.isPublic) {
            toast.error('Only public collections can be shared');
            return;
        }
        try {
            await Share.share({
                title: 'Sonic',
                message:
                    `Listening to ${collection.title} ${collection.type} on Sonic 🎵\n${MEDIA_URL}/collections/${collection.id}?isRemote=${collection.isRemote}`,
                url: `${MEDIA_URL}/collections/${collection.id}?isRemote=${collection.isRemote}`, // mainly for iOS
            });
        } catch (error) {
            toast.error('Something went worng');
            return;
        }
    }, [collection, MEDIA_URL, toast]);

    const handleMorePress = useCallback(() => {
        // Mixes are read-only: no share/edit/delete drawer.
        if (!collection || collection.isMix || collection.type !== 'playlist') return;

        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

        const isOwner = user?.id === collection.user?.id;

        const actions = [
            {
                label: 'Share ',
                icon: <Icon as={Share2} size={20} className='text-foreground' />,
                onPress: () => {
                    close();
                    shareCollection()
                }
            }
        ];

        const mappedPlaylist: Playlist = {
            id: collection.id,
            name: collection.title,
            description: collection.description ?? null,
            thumbnailUrl: Array.isArray(collection.artwork)
                ? collection.artwork
                : (collection.artwork ? [collection.artwork] : null),
            isPublic: collection.isPublic ?? false,
            createdAt: collection.releaseDate ?? '',
            isSystem: collection.isSystem ?? false,
        };

        if (isOwner) {
            actions.push({
                label: "Edit Playlist",
                icon: <Icon as={Pencil} size={20} className='text-foreground' />,
                onPress: () => {
                    close();
                    setPlaylistToEdit(mappedPlaylist);
                }
            });

            if (!collection.isSystem) {
                actions.push({
                    label: 'Delete Playlist',
                    icon: <Icon as={Trash2} size={20} className='text-foreground' />,
                    onPress: () => {
                        close();
                        setPlaylistToDelete(mappedPlaylist);
                    }
                });
            }
        }

        open(
            <OptionsDrawer
                image={mappedPlaylist.thumbnailUrl ?? []}
                title={mappedPlaylist.name}
                subtitle={mappedPlaylist.description || "Playlist"}
                actions={actions}
            />
        );
    }, [collection, user?.id, open, close, isThisQueueActive, shareCollection]);

    const artworkUrl = useMemo(() => {
        if (!collection?.artwork) return undefined;
        if (Array.isArray(collection.artwork)) {
            return collection.artwork[0];
        }
        return collection.artwork;
    }, [collection?.artwork]);

    const { colors: artworkColors } = useArtworkColors(artworkUrl);
    const hero = artworkColors?.gradient ?? FALLBACK_ARTWORK_COLORS.gradient;
    const heroBase = artworkColors?.base ?? FALLBACK_ARTWORK_COLORS.base;

    // ── Scroll tracking ──────────────────────────────────────────────────────
    const scrollHandler = useAnimatedScrollHandler({
        onScroll: (event) => {
            'worklet';
            scrollY.value = event.contentOffset.y;
        },
    });

    const { play, playPlaylist, playNext, addToQueue, skipToIndex, skipToPlaylistIndex, removeFromQueueBySongId } = usePlayer();

    // Stable queue handlers for the rows (rows must not call usePlayer()).
    const handlePlayNext = useCallback((payload: PlaySongDto) => {
        void playNext(payload);
    }, [playNext]);

    const handleAddToQueue = useCallback((payload: PlaySongDto) => {
        void addToQueue(payload);
    }, [addToQueue]);

    // Local backends serve missing-file tracks as streamUrl '' + jobId: those
    // playlists need resolution-aware skipping (playlist positions diverge
    // from native indices until every pending track lands).
    const hasPendingTracks = useMemo(
        () => (rawSongs ?? []).some((song) => !hasUsableStreamUrl(song.streamUrl)),
        [rawSongs],
    );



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
            // Local playlist — play the full queue at once
            playPlaylist(rawSongs, 0, collection.id, playbackToken);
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

    // Only the owner may remove songs — never on remote collections,
    // someone else's playlist, or personalised mixes. (Favorites included:
    // there is no separate like/unlike flow in the app, so nothing to desync.)
    const canRemoveSongs = !!collection &&
        !collection.isMix &&
        collection.type === 'playlist' &&
        !collection.isRemote &&
        !!user?.id &&
        user.id === collection.user?.id;

    // Keep the active native queue aligned with the refreshed list (by identity,
    // never by index) so later taps via index-based skipToIndex land on the
    // right track. No-op unless this playlist's queue is the active one; the
    // currently playing item is always left in place.
    const syncQueueAfterRemoval = useCallback(async (songId: string) => {
        if (isThisQueueActive) {
            await removeFromQueueBySongId(songId);
        }
    }, [isThisQueueActive, removeFromQueueBySongId]);

    // ── Remove song from playlist ─────────────────────────────────────────────
    const handleRemoveSong = useCallback(async (track: CollectionTrack) => {
        if (!collection || isRemoving) return;
        const songId = track.songId;
        if (!songId || !UUID_REGEX.test(songId)) return;

        try {
            await removeSongFromPlaylist({ playlistId: collection.id, songId });
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            // Success toast ("Song removed from playlist") comes from the
            // apiClient response interceptor — no manual toast (exactly one).
            await syncQueueAfterRemoval(songId);
        } catch (error) {
            // A 404 right after a successful removal (double tap, retry) means
            // the song is already gone — not a user-facing failure. The
            // interceptor stays silent for it; onSettled already refetched.
            if (
                isAxiosError(error) &&
                error.response?.status === 404 &&
                error.response?.data?.message === 'Song not found in playlist'
            ) {
                await syncQueueAfterRemoval(songId);
                return;
            }
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            // Error toast comes from the apiClient interceptor — no duplicate.
        }
    }, [collection, isRemoving, removeSongFromPlaylist, syncQueueAfterRemoval]);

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
                if (hasPendingTracks) {
                    // Positions diverge from native indices until pending
                    // tracks resolve — skip by identity, resolving on demand.
                    void skipToPlaylistIndex(rawSongs, index, collection.id, playbackToken);
                } else {
                    // Already playing this playlist -> skip directly to index
                    skipToIndex(index);
                }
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
    }, [play, playPlaylist, skipToIndex, skipToPlaylistIndex, collection, isThisQueueActive, rawSongs, playbackToken, hasPendingTracks]);

    // ── List ─────────────────────────────────────────────────────────────────
    const renderItem = useCallback(
        ({ item }: { item: CollectionTrack }) => {
            const isActive = !!currentSong && (
                (!!item.songId && item.songId === currentSong.id) ||
                (!!item.youtubeId && !!currentSong.youtubeId && item.youtubeId === currentSong.youtubeId) ||
                item.id === currentSong.externalId ||
                item.id === currentSong.trackKey ||
                item.id === currentSong.id
            );
            return (
                <SongListCard
                    track={item}
                    onPress={handleSongPress}
                    onPlayNext={handlePlayNext}
                    onAddToQueue={handleAddToQueue}
                    isActive={isActive}
                    hideShare={!!collection?.isMix}
                    onRemove={canRemoveSongs && !isRemoving ? handleRemoveSong : undefined}
                />
            );
        },
        [handleSongPress, handlePlayNext, handleAddToQueue, handleRemoveSong, canRemoveSongs, isRemoving, currentSong, collection?.isMix]
    );

    const keyExtractor = useCallback((item: CollectionTrack) => item.id, []);

    const getItemLayout = useCallback(
        (_: any, index: number) => ({
            length: ITEM_HEIGHT,
            offset: ITEM_HEIGHT * index,
            index,
        }),
        []
    );

    // ── Header ───────────────────────────────────────────────────────────────
    const ListHeader = useMemo(
        () => (
            <View className="mb-1">
                <CollectionAlbumHeader
                    collection={collection!}
                    baseColor={heroBase}
                    onPlay={handlePlay}
                    onMorePress={handleMorePress}
                />
            </View>
        ),
        [collection, heroBase, handlePlay, handleMorePress]
    );

    // ── Empty state ──────────────────────────────────────────────────────────
    const ListEmpty = useMemo(
        () => (
            <View className="items-center justify-center py-16 px-8">
                <View
                    className="w-20 h-20 rounded-full items-center justify-center mb-5"
                    style={{ backgroundColor: 'rgba(255,255,255,0.07)' }}
                >
                    <Icon as={Music2} size={34} className="text-muted-foreground" />
                </View>
                <Text className="text-foreground text-base font-display mb-2 text-center">
                    No songs yet
                </Text>
                <Text className="text-muted-foreground text-sm text-center leading-relaxed">
                    {collection?.isMix
                        ? 'This mix has no tracks available.'
                        : collection?.type === 'playlist'
                            ? 'Add songs to this playlist to get started.'
                            : 'This album has no tracks available.'}
                </Text>
            </View>
        ),
        [collection?.type, collection?.isMix]
    );

    const contentStyle = useMemo(
        () => ({ paddingTop: insets.top + 20, paddingBottom: MINIPLAYER_LIST_BOTTOM_PADDING + insets.bottom }),
        [insets.top, insets.bottom]
    );

    // ─────────────────────────────────────────────────────────────────────────
    // Loading
    // ─────────────────────────────────────────────────────────────────────────
    if (isLoading) {
        return (
            <View className="flex-1 items-center justify-center bg-background">
                <ActivityIndicator size="large" color="#FFD54F" />
                <Text className="text-muted-foreground mt-4 text-sm font-sans">
                    Loading collection…
                </Text>
            </View>
        );
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Error
    // ─────────────────────────────────────────────────────────────────────────
    if (isError || !collection) {
        return (
            <View className="flex-1 items-center justify-center bg-background px-8">
                <View className="bg-white/5 p-5 rounded-full mb-5">
                    <Icon as={AlertCircle} size={40} className="text-muted-foreground" />
                </View>
                <Text className="text-foreground text-lg font-display mb-2 text-center">
                    Couldn't load collection
                </Text>
                <Text className="text-muted-foreground text-sm text-center mb-8">
                    It might be unavailable or there's a connection issue.
                </Text>
                <AnimatedPressable
                    onPress={() => refetch()}
                    scaleTo={0.95}
                    feedback="snappy"
                    className="flex-row items-center gap-2 bg-amber-300 px-7 py-3 rounded-full"
                >
                    <Icon as={RefreshCw} size={16} className="text-black" />
                    <Text className="text-black font-semibold">Try Again</Text>
                </AnimatedPressable>
            </View>
        );
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Main
    // ─────────────────────────────────────────────────────────────────────────
    return (
        <View className="flex-1 bg-background">
            <LinearGradient
                colors={hero.colors}
                locations={hero.locations}
                className="absolute inset-0"
                pointerEvents="none"
            />

            <StickyCollectionHeader
                scrollY={scrollY}
                title={collection.title}
                insets={insets}
                threshold={HEADER_THRESHOLD}
                tracksLength={collection.tracks.length}
                onBack={goBack}
            />

            <Animated.FlatList
                data={collection.tracks}
                extraData={currentSong?.id + '_' + isThisQueueActive}
                keyExtractor={keyExtractor}
                renderItem={renderItem}
                getItemLayout={getItemLayout}
                ListHeaderComponent={ListHeader}
                ListEmptyComponent={ListEmpty}
                onScroll={scrollHandler}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={contentStyle}
                initialNumToRender={8}
                maxToRenderPerBatch={10}
                updateCellsBatchingPeriod={50}
                windowSize={11}
                removeClippedSubviews={Platform.OS === 'android'}
            />

            <AddPlaylistModal
                visible={!!playlistToEdit}
                isCreating={false}
                isUpdating={isUpdating}
                playlist={playlistToEdit}
                onCancel={() => setPlaylistToEdit(null)}
                onUpdate={handleUpdatePlaylist}
            />

            <DeletePlaylistDialog
                playlist={playlistToDelete}
                onClose={() => setPlaylistToDelete(null)}
                onConfirm={confirmDelete}
                isDeleting={isDeleting}
            />
        </View>
    );
};
