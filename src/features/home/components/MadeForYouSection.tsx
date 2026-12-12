import React, { useCallback, useMemo } from 'react';
import { FlatList, View } from 'react-native';
import { Text } from '@/components/ui/text';
import { useArtistMix, useOnRepeat, useRediscover } from '../hooks/useFeedSections';
import { MIX_SECTION_IDS } from '../types';
import type { HomeSectionId } from '../types';
import MixCard from './MixCard';
import { horizontalCardGetItemLayout } from './HorizontalSongCard';

// ─── Made for you ─────────────────────────────────────────────────────────────
// Horizontal row of mix cards (On Repeat, artist mix, Rediscover). The
// section subscribes to the same queries as the cards (shared cache) only to
// decide visibility: the heading hides when all three mixes resolve empty,
// and resolved-empty mixes are filtered out of the row so no blank stride
// gaps appear. Loading/error mixes stay visible as skeleton/retry tiles.

interface MadeForYouSectionProps {
    onMixPress: (section: HomeSectionId) => void;
}

const keyExtractor = (section: HomeSectionId) => section;

const MadeForYouSection = React.memo(({ onMixPress }: MadeForYouSectionProps) => {
    const onRepeat = useOnRepeat();
    const artistMix = useArtistMix();
    const rediscover = useRediscover();

    const visibleSections = useMemo<HomeSectionId[]>(() => {
        const bySection: Record<HomeSectionId, { isLoading: boolean; isError: boolean; count: number }> = {
            'on-repeat': {
                isLoading: onRepeat.isLoading,
                isError: onRepeat.isError,
                count: onRepeat.data?.items.length ?? 0,
            },
            'artist-mix': {
                isLoading: artistMix.isLoading,
                isError: artistMix.isError,
                count: artistMix.data?.items.length ?? 0,
            },
            rediscover: {
                isLoading: rediscover.isLoading,
                isError: rediscover.isError,
                count: rediscover.data?.items.length ?? 0,
            },
            'because-you-played': { isLoading: false, isError: false, count: 0 },
        };
        return MIX_SECTION_IDS.filter((section) => {
            const state = bySection[section];
            return state.isLoading || state.isError || state.count > 0;
        });
    }, [onRepeat.isLoading, onRepeat.isError, onRepeat.data, artistMix.isLoading, artistMix.isError, artistMix.data, rediscover.isLoading, rediscover.isError, rediscover.data]);

    const renderItem = useCallback(
        ({ item }: { item: HomeSectionId }) => <MixCard section={item} onPress={onMixPress} />,
        [onMixPress],
    );

    if (visibleSections.length === 0) return null;

    return (
        <View>
            <View className="px-4 pt-6 pb-3">
                <Text className="text-xl text-foreground tracking-tight font-display">
                    Made for you
                </Text>
            </View>
            <FlatList
                data={visibleSections}
                keyExtractor={keyExtractor}
                renderItem={renderItem}
                getItemLayout={horizontalCardGetItemLayout}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingLeft: 16 }}
                removeClippedSubviews={false}
                maxToRenderPerBatch={3}
                windowSize={5}
                initialNumToRender={3}
            />
        </View>
    );
});

MadeForYouSection.displayName = 'MadeForYouSection';

export default MadeForYouSection;
