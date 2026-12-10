import React, { useEffect } from 'react';
import { View, Dimensions } from 'react-native';
import { Image } from 'expo-image';
import { Music } from 'lucide-react-native';
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withSpring,
} from 'react-native-reanimated';
import { usePlaybackStore } from '@/features/playback';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const ARTWORK_SIZE = SCREEN_WIDTH * 0.88;

const PAUSED_SCALE = 0.86;
// Slight overshoot on the way back to full size.
const SPRING_CONFIG = { stiffness: 180, damping: 16 };

interface PlayerArtworkProps {
    artworkUri: string | null;
    animatedStyle?: any;
}

export const PlayerArtwork = React.memo(function PlayerArtwork({ artworkUri, animatedStyle }: PlayerArtworkProps) {
    // Loading/buffering counts as playing so the artwork never flickers
    // mid-resolve. Narrow selector inside this component only.
    const playingLike = usePlaybackStore(
        (s) => s.status === 'playing' || s.status === 'loading',
    );
    const reduceMotion = useReducedMotion();
    // Mount at the current state's scale: no animation on first paint.
    const scale = useSharedValue(playingLike ? 1 : PAUSED_SCALE);

    useEffect(() => {
        const target = playingLike ? 1 : PAUSED_SCALE;
        if (reduceMotion) {
            scale.value = target;
        } else {
            scale.value = withSpring(target, SPRING_CONFIG);
        }
    }, [playingLike, reduceMotion, scale]);

    const scaleStyle = useAnimatedStyle(() => ({
        transform: [{ scale: scale.value }],
    }));

    return (
        <Animated.View className="self-center" style={animatedStyle}>
            {/* Inner view: the pause scale never conflicts with the outer
                animatedStyle transforms. */}
            <Animated.View style={scaleStyle}>
                <View
                    className="overflow-hidden rounded-2xl bg-zinc-900 shadow-2xl"
                    style={{ width: ARTWORK_SIZE, height: ARTWORK_SIZE }}
                >
                    {artworkUri ? (
                        <Image
                            source={{ uri: artworkUri }}
                            style={{ width: '100%', height: '100%' }}
                            contentFit="cover"
                            cachePolicy="memory-disk"
                            transition={200}
                        />
                    ) : (
                        <View className="flex-1 items-center justify-center bg-zinc-800">
                            <Music color="rgba(255,255,255,0.4)" size={64} />
                        </View>
                    )}
                </View>
            </Animated.View>
        </Animated.View>
    );
});
