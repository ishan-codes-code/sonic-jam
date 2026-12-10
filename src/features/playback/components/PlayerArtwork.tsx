import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, Dimensions } from 'react-native';
import { Image } from 'expo-image';
import { Music } from 'lucide-react-native';
import Animated, {
    Easing,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { usePlaybackStore } from '@/features/playback';
import { useArtworkColors } from '@/features/artwork-colors';
import { blendTints, glowTintFor } from '../utils/playerGradient';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const ARTWORK_SIZE = SCREEN_WIDTH * 0.88;

// Glow crossfade matches the background's timing so the two ease in step.
const GLOW_CROSSFADE_MS = 600;

const PAUSED_SCALE = 0.86;
// Calm eased timing, zero overshoot: withTiming can never pass its target.
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const PAUSE_DURATION = 300;
const RESUME_DURATION = 260;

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
            scale.value = withTiming(target, {
                duration: playingLike ? RESUME_DURATION : PAUSE_DURATION,
                easing: EASE_OUT,
            });
        }
    }, [playingLike, reduceMotion, scale]);

    const scaleStyle = useAnimatedStyle(() => ({
        transform: [{ scale: scale.value }],
    }));

    // Palette-tinted glow on the static shadow layer: twin layers crossfade
    // opacity (UI thread) while the geometry and pause scale stay untouched.
    // iOS renders the tinted shadowColor; Android elevation ignores it, so
    // Android keeps its neutral black shadow and the fade is a silent no-op.
    const { colors } = useArtworkColors(artworkUri);
    const tint = useMemo(() => glowTintFor(colors), [colors]);
    const glowOpacity = useSharedValue(1);
    const [glowTints, setGlowTints] = useState(() => ({
        front: tint,
        back: tint,
    }));
    const glowTintsRef = useRef(glowTints);
    const glowMountedRef = useRef(false);

    // Phase 1: commit the next tint pair, folding what's on screen into
    // the back layer so a mid-fade retrigger continues from the glow.
    useEffect(() => {
        if (!glowMountedRef.current) {
            glowMountedRef.current = true;
            return;
        }
        if (reduceMotion) {
            const settled = { front: tint, back: tint };
            glowTintsRef.current = settled;
            setGlowTints(settled);
            return;
        }
        const progress = glowOpacity.value;
        const { front, back } = glowTintsRef.current;
        const settled =
            progress >= 1 ? front : blendTints(back, front, progress);
        const next = { front: tint, back: settled };
        glowTintsRef.current = next;
        setGlowTints(next);
    }, [tint, reduceMotion, glowOpacity]);

    // Phase 2: reset and fade once the tints commit — keyed on the committed
    // pair (same ordering fix as the background), so the reset can never
    // flash an older tint.
    useLayoutEffect(() => {
        if (!glowMountedRef.current) return;
        if (reduceMotion) {
            glowOpacity.value = 1;
            return;
        }
        glowOpacity.value = 0;
        glowOpacity.value = withTiming(1, {
            duration: GLOW_CROSSFADE_MS,
            easing: Easing.inOut(Easing.quad),
        });
    }, [glowTints, reduceMotion, glowOpacity]);

    const glowStyle = useAnimatedStyle(() => ({
        opacity: glowOpacity.value,
    }));

    return (
        // Shadow lives on twin layers behind the image: they carry their
        // own background + radius (Android elevation needs an opaque
        // outline) and share the pause-scale value, so the opaque backing
        // never peeks out as a black patch around a shrunk artwork. They
        // stay outside the clipped, hardware-textured image view, so only
        // the shadow re-rasterizes during the short pause transition.
        <Animated.View className="self-center" style={animatedStyle}>
            {/* Glow twins share the pause-scale value as siblings, so they
                sit exactly behind the artwork at every scale and the halo
                shrinks with it. Outside the hardware-textured view: texture
                upload would clip the shadow spill. */}
            <Animated.View
                className="absolute rounded-2xl bg-zinc-900 shadow-2xl"
                style={[
                    { width: ARTWORK_SIZE, height: ARTWORK_SIZE },
                    scaleStyle,
                    { shadowColor: glowTints.back },
                ]}
            />
            <Animated.View
                className="absolute rounded-2xl bg-zinc-900 shadow-2xl"
                style={[
                    { width: ARTWORK_SIZE, height: ARTWORK_SIZE },
                    scaleStyle,
                    glowStyle,
                    { shadowColor: glowTints.front },
                ]}
            />
            {/* Inner view: the pause scale never conflicts with the outer
                animatedStyle transforms. Hardware texture on Android uploads
                the layer once so the scale transform composites free. */}
            <Animated.View style={scaleStyle} renderToHardwareTextureAndroid>
                <View
                    className="overflow-hidden rounded-2xl bg-zinc-900"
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
