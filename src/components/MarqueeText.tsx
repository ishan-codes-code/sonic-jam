import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useState } from 'react';
import {
    LayoutChangeEvent,
    Text,
    View,
    type StyleProp,
    type TextStyle,
} from 'react-native';
import Animated, {
    Easing,
    cancelAnimation,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withDelay,
    withRepeat,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import { usePlaybackStore } from '@/features/playback';
import { shouldMarquee } from './marqueeDecision';

const GAP = 48;
// Width of the hidden measurer. Yoga constrains an absolutely positioned,
// auto-width child to its column-direction owner's width (FitContent), which
// wraps the text and reports the container width instead of the true line
// width. An explicit width far beyond any real title keeps the measurer on
// one line so onTextLayout reports the true intrinsic width.
const MEASURER_WIDTH = 10000;
// Slack on each scrolling copy: with width exactly textWidth, Android can
// ellipsize a fractionally-measured line. Both copies share it, so the loop
// math (scroll one copy + gap) stays seamless.
const COPY_SLACK = 2;
const SPEED_PX_PER_SEC = 45;
const START_HOLD_MS = 1500;
const END_HOLD_MS = 600;
const FADE_WIDTH = 14;

type MarqueeTextProps = {
    text: string;
    className?: string;
    style?: StyleProp<TextStyle>;
    /**
     * Holds the loop at the start, exactly like paused playback (eases back
     * to the start, restarts on release). The miniplayer sets this while its
     * swipe gesture is active so the two motions never run together.
     */
    paused?: boolean;
};

/**
 * Single-line text that scrolls itself when (and only when) it overflows.
 * All motion runs on the UI thread: what you see is a translated row, never
 * a React re-render. Static plain text when the content fits, while paused
 * (eases back to the start), when `paused` is set, or under reduce motion.
 */
export const MarqueeText = React.memo(function MarqueeText({
    text,
    className,
    style,
    paused = false,
}: MarqueeTextProps) {
    // Narrow subscription inside the component that needs it: play/pause
    // flips re-render only this leaf, never the parent screen.
    const isPlaying = usePlaybackStore((s) => s.status === 'playing');
    const reduceMotion = useReducedMotion();
    const [containerWidth, setContainerWidth] = useState(0);
    const [textSize, setTextSize] = useState({ width: 0, height: 0 });
    const offset = useSharedValue(0);

    const textWidth = textSize.width;
    const overflow = shouldMarquee(containerWidth, textWidth, reduceMotion);

    useEffect(() => {
        if (!overflow) {
            cancelAnimation(offset);
            offset.value = 0;
            return;
        }
        if (!isPlaying || paused) {
            cancelAnimation(offset);
            offset.value = withTiming(0, {
                duration: 300,
                easing: Easing.out(Easing.ease),
            });
            return;
        }
        // Seamless loop over two copies with a gap: scrolling one copy + gap
        // lands exactly where the next copy started, so the reset is invisible.
        const distance = textWidth + COPY_SLACK + GAP;
        offset.value = withRepeat(
            withSequence(
                withTiming(0, { duration: 0 }),
                withDelay(START_HOLD_MS, withTiming(0, { duration: 0 })),
                withTiming(-distance, {
                    duration: (distance / SPEED_PX_PER_SEC) * 1000,
                    easing: Easing.linear,
                }),
                withDelay(END_HOLD_MS, withTiming(-distance, { duration: 0 })),
                withTiming(0, { duration: 0 }),
            ),
            -1,
        );
        return () => cancelAnimation(offset);
    }, [overflow, isPlaying, paused, textWidth, offset]);

    const animatedStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: offset.value }],
    }));

    const handleContainerLayout = (event: LayoutChangeEvent) => {
        const width = event.nativeEvent.layout.width;
        setContainerWidth((prev) => (prev === width ? prev : width));
    };

    // Fade stops from the measured width so narrow containers keep a gradient.
    const fadeStop =
        containerWidth > 0
            ? Math.min(FADE_WIDTH / containerWidth, 0.25)
            : 0.15;

    return (
        <View
            onLayout={handleContainerLayout}
            className="w-full overflow-hidden"
        >
            {/* Hidden measurer: the full untruncated line, rendered once.
                Explicit MEASURER_WIDTH (see above) keeps it to one line;
                pointerEvents none because the invisible node extends past
                the container and must never steal touches. */}
            <Text
                pointerEvents="none"
                onTextLayout={(event) => {
                    const line = event.nativeEvent.lines[0];
                    const width = line?.width ?? 0;
                    const height = line?.height ?? 0;
                    setTextSize((prev) =>
                        prev.width === width && prev.height === height
                            ? prev
                            : { width, height },
                    );
                }}
                style={[
                    style,
                    {
                        position: 'absolute',
                        opacity: 0,
                        width: MEASURER_WIDTH,
                    },
                ]}
                className={className}
            >
                {text}
            </Text>
            {!overflow ? (
                <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={style}
                    className={className}
                >
                    {text}
                </Text>
            ) : (
                <MaskedView
                    style={{ height: textSize.height }}
                    maskElement={
                        <LinearGradient
                            style={{ flex: 1 }}
                            colors={[
                                'transparent',
                                'black',
                                'black',
                                'transparent',
                            ]}
                            locations={[0, fadeStop, 1 - fadeStop, 1]}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                        />
                    }
                >
                    <Animated.View
                        style={[
                            {
                                flexDirection: 'row',
                                width: (textWidth + COPY_SLACK) * 2 + GAP,
                                height: textSize.height,
                            },
                            animatedStyle,
                        ]}
                    >
                        <Text
                            numberOfLines={1}
                            style={[{ width: textWidth + COPY_SLACK }, style]}
                            className={className}
                        >
                            {text}
                        </Text>
                        <View style={{ width: GAP }} />
                        <Text
                            numberOfLines={1}
                            style={[{ width: textWidth + COPY_SLACK }, style]}
                            className={className}
                        >
                            {text}
                        </Text>
                    </Animated.View>
                </MaskedView>
            )}
        </View>
    );
});
