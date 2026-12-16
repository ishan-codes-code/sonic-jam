import { useCallback, useState } from 'react';
import { Share } from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { isAxiosError } from 'axios';
import { Share2, Pencil, Trash2 } from 'lucide-react-native';
import { Icon } from '@/components/ui/icon';
import { MEDIA_URL } from '@/api/apiClient';
import { useAuth } from '@/features/auth';
import { useToast } from '@/features/Toast/hooks/useToast';
import { useBottomSheet } from '@/features/drawer';
import { OptionsDrawer } from '@/features/drawer/components/OptionsDrawer';
import { useLibrary } from '@/features/library/hooks/useLibrary';
import type { Playlist } from '@/features/library/types';
import { shareActionErrorMessage } from '@/features/library/utils/shareErrors';
import type { Collection, CollectionTrack } from '../types';

// ── Collection actions: rename / delete / remove / share ───────────
// Split from CollectionScreen (move only). Owns the edit/delete modal
// state; the screen renders the modals from the returned state.

// Backend song ids are UUIDs; the server 500s on malformed ids instead of 400,
// so never send a non-UUID to the remove endpoint.
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function useCollectionActions(deps: {
    collection: Collection | undefined;
    refetch: () => void;
    isThisQueueActive: boolean;
    removeFromQueueBySongId: (songId: string) => Promise<void>;
}) {
    const { collection, refetch, isThisQueueActive, removeFromQueueBySongId } = deps;

    const router = useRouter();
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
            // The form stays open (nothing was saved); sharing failures map
            // to their own copy, everything else to the generic fallback.
            toast.error(shareActionErrorMessage(error, { isPublish: data.isPublic === true }));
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
            shareId: collection.shareId ?? null,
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
    // never by index) so later identity-based taps keep landing on the right
    // track. No-op unless this playlist's queue is the active one; the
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

    return {
        playlistToDelete,
        setPlaylistToDelete,
        playlistToEdit,
        setPlaylistToEdit,
        handleUpdatePlaylist,
        confirmDelete,
        handleMorePress,
        handleRemoveSong,
        canRemoveSongs,
        isRemoving,
        isDeleting,
        isUpdating,
    };
}
