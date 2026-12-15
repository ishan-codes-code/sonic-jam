import React from 'react';
import { View } from 'react-native';
import { Text } from '@/components/ui/text';
import { Image } from 'expo-image';
import { User } from 'lucide-react-native';
import { CleanedSearchResult } from '../types';
import { getListArtworkUrl } from '../utils/artwork';

const areEqual = (prev: ArtistListCardProps, next: ArtistListCardProps) =>
    prev.artist.id === next.artist.id &&
    prev.artist.title === next.artist.title &&
    prev.artist.genre === next.artist.genre &&
    prev.artist.artwork === next.artist.artwork;

interface ArtistListCardProps {
    artist: CleanedSearchResult;
}

// Artist rows for iTunes artist discovery. Deliberately a plain View: there
// is no artist destination yet, so the row offers no tap affordance at all
// (no Pressable, ripple, gestures, queue actions, or drawer). Row geometry
// (64px) matches the song/album rows so the list's getItemLayout stays
// accurate. The artwork branch is ready for a future enrichment that fills
// artist images; iTunes musicArtist search omits them today.
const ArtistListCard = React.memo(({ artist }: ArtistListCardProps) => {
    const subtitle = ['Artist', artist.genre]
        .filter((part) => part && part.length > 0)
        .join(' • ');

    return (
        <View className="w-full" style={{ height: 64 }}>
            <View className="flex-row items-center">
                {/* Avatar */}
                <View className="w-12 h-12 rounded-full bg-secondary/50 items-center justify-center ml-4 mr-3 overflow-hidden">
                    {artist.artwork ? (
                        <Image
                            source={{ uri: getListArtworkUrl(artist.artwork) }}
                            recyclingKey={artist.id}
                            style={{ width: '100%', height: '100%' }}
                            contentFit="cover"
                            transition={0}
                            cachePolicy="memory-disk"
                        />
                    ) : (
                        <User size={20} color="#9ca3af" />
                    )}
                </View>

                {/* Text */}
                <View className="flex-1 justify-center mr-4 py-2">
                    <Text numberOfLines={1} className="text-base text-foreground font-display">
                        {artist.title || 'Unknown Artist'}
                    </Text>
                    <Text numberOfLines={1} className="text-sm text-muted-foreground mt-0.5">
                        {subtitle}
                    </Text>
                </View>
            </View>
        </View>
    );
}, areEqual);

ArtistListCard.displayName = 'ArtistListCard';

export default ArtistListCard;
