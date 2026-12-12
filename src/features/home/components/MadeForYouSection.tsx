import React, { useCallback } from 'react';
import { FlatList, View } from 'react-native';
import { Text } from '@/components/ui/text';
import { useArtistMix, useOnRepeat, useRediscover } from '../hooks/useFeedSections';
import { MIX_SECTION_IDS } from '../types';
import type { HomeSectionId } from '../types';
import MixCard from './MixCard';
import { horizontalCardGetItemLayout } from './HorizontalSongCard';

// ─── Made for you ─────────────────────────────────────────────────────────────
// Fixed slots in a fixed order (On Repeat, artist mix, Rediscover), each the
// same size in every state (skeleton / retry / content / empty placeholder),
// so nothing shifts as requests finish. The heading hides only when all
// three mixes have resolved empty with nothing saved to show.

interface MadeForYouSectionProps {
    onMixPress: (section: HomeSectionId) => void;
}

const keyExtractor = (section: HomeSectionId) => section;

const MadeForYouSection = React.memo(({ onMixPress }: MadeForYouSectionProps) => {
    const onRepeat = useOnRepeat();
    const artistMix = useArtistMix();
    const rediscover = useRediscover();

    const isResolvedEmpty = (
        query: typeof onRepeat,
    ) => !query.isLoading && !query.isError && (query.data?.items.length ?? 0) === 0;

    const allEmpty =
        isResolvedEmpty(onRepeat) && isResolvedEmpty(artistMix) && isResolvedEmpty(rediscover);

    const renderItem = useCallback(
        ({ item }: { item: HomeSectionId }) => <MixCard section={item} onPress={onMixPress} />,
        [onMixPress],
    );

    if (allEmpty) return null;

    return (
        <View>
            <View className="px-4 pt-6 pb-3">
                <Text className="text-xl text-foreground tracking-tight font-display">
                    Made for you
                </Text>
            </View>
            <FlatList
                data={MIX_SECTION_IDS}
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
