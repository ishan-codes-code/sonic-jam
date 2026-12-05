import React from 'react';
import { View, Text } from 'react-native';
import type { PlaybackTrack } from '../types';
import { RNTPQueueItem } from './PlayerQueueItem';

export const RNTPQueueHeader = React.memo(({
    currentTrack,
}: {
    currentTrack: PlaybackTrack | null;
}) => {
    if (!currentTrack) {
        return <View className="pb-2" />;
    }

    return (
        <View className="pb-2">
            <Text className="mb-2 text-xs font-extrabold tracking-widest text-white/40">NOW PLAYING</Text>
            <RNTPQueueItem
                item={currentTrack}
                onPress={() => { }}
            />
        </View>
    );
});
