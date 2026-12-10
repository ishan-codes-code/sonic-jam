import { useRouter, usePathname } from 'expo-router';
import { Music, Pause, Play, Plus } from 'lucide-react-native';
import React, { useMemo } from 'react';
import { Image, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';


import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { MarqueeText } from '@/components/MarqueeText';
import { useBottomSheet } from '@/features/drawer';
import { useArtworkColors } from '@/features/artwork-colors';
import { usePlaybackStore, usePlayer } from '@/features/playback';
import { LinearGradient } from 'expo-linear-gradient';
import { GestureDetector } from 'react-native-gesture-handler';
import AddToPlaylistDrawer from '@/features/library/components/AddToPlaylistDrawer';
import { PlaybackLoadingIndicator } from '@/features/playback/components/PlaybackLoadingIndicator';
import { Icon } from '@/components/ui/icon';
import { useMiniplayerSwipe } from '../hooks/useMiniplayerSwipe';

/**
 * MiniplayerScreen
 *
 * Migrated from GlobalPlayer. Re-architected for the miniplayer feature module.
 * Uses Tailwind (NativeWind) and React Native Reusables for a modern, optimized UI.
 */

// Static styles/values shared by every render.
const SHADOW_STYLE = {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 16,
};
const FALLBACK_GRADIENT_COLORS = ["#1c1c1f", "#000000"] as const;

/**
 * Progress bar with its own position/duration subscription: progress ticks
 * re-render only this memoized leaf, not the whole miniplayer.
 */
const MiniplayerProgress = React.memo(function MiniplayerProgress() {
    const position = usePlaybackStore((s) => s.position);
    const duration = usePlaybackStore((s) => s.duration);
    const progressPercent = duration > 0 ? (position / duration) * 100 : 0;
    return (
        <View className="px-2 pb-0.5">
            <Progress
                value={progressPercent}
                className="h-[2px] bg-white/10 rounded-full"
                indicatorClassName="bg-white"
            />
        </View>
    );
});
export default function MiniplayerScreen() {
    const router = useRouter();
    const pathname = usePathname();
    const { pause, resume, skipToNext, skipToPreviousItem } = usePlayer();
    const { open } = useBottomSheet();
    const insets = useSafeAreaInsets();
    const { pan, swipeStyle, gestureActive, onCardLayout, onTextBlockLayout } = useMiniplayerSwipe({
        skipToNext,
        skipToPreviousItem,
    });

    // Tab bar height = pt-2.5(10) + tabItem(~47) + paddingBottom(max safeArea, 8)
    // Updated height to account for the taller pt-14 (56px) tab bar padding
    const TAB_BAR_CONTENT_HEIGHT = 56;
    const bottomOffset = TAB_BAR_CONTENT_HEIGHT + Math.max(insets.bottom, 8);

    // Playback State (position/duration live in MiniplayerProgress so ticks
    // don't re-render this component)
    const currentSong = usePlaybackStore((s) => s.currentSong);
    const status = usePlaybackStore((s) => s.status);

    // Derived State
    const isVisible = useMemo(() => currentSong !== null && status !== 'idle' && pathname !== '/player', [currentSong, status, pathname]);
    const isPlaying = status === 'playing';

    const artworkUri = useMemo(() => {
        if (!currentSong) return null;
        return currentSong.image ?? (currentSong.youtubeId ? `https://img.youtube.com/vi/${currentSong.youtubeId}/hqdefault.jpg` : null);
    }, [currentSong]);

    const artworkSource = useMemo(() => (artworkUri ? { uri: artworkUri } : undefined), [artworkUri]);
    const artistNames = useMemo(
        () => (currentSong ? currentSong.artists.map((a: any) => a.name).join(', ') : ''),
        [currentSong],
    );

    // Dynamic Background Color — extracted, saturated, and darkened by the service
    const { colors: artworkColors } = useArtworkColors(artworkUri);
    const baseColor = artworkColors?.primary ?? "#000000";
    const backgroundStyle = useMemo(() => ({ backgroundColor: baseColor }), [baseColor]);

    const handleToggle = () => {
        if (isPlaying) {
            pause();
        } else {
            resume();
        }
    };

    const handleOpenPlaylist = (e: any) => {
        e.stopPropagation();
        if (currentSong) {
            open(
                <AddToPlaylistDrawer
                    songId={currentSong.id}
                    title={currentSong.trackName}
                    subtitle={artistNames}
                    image={currentSong.image}
                />,
                ['55%', '82%']
            );
        }
    };

    const handleNavigateToPlayer = () => {
        router.push('/player' as any);
    };

    if (!isVisible) return null;

    return (
        <Animated.View
            entering={FadeInDown.duration(300)}
            exiting={FadeOutDown.duration(200)}
            className="absolute left-2.5 right-2.5 z-50"
            style={{ bottom: bottomOffset }}
        >
            <TouchableOpacity
                activeOpacity={0.95}
                onPress={handleNavigateToPlayer}
                onLayout={onCardLayout}
                className="h-[62px] rounded-xl overflow-hidden border border-white/5 shadow-2xl"
                style={SHADOW_STYLE}
            >
                {/* Background Layer */}
                <View
                    style={backgroundStyle}
                    className="absolute inset-0"
                />

                <View className="flex-1">
                    {/* Content Layer */}
                    <View className="flex-1 flex-row items-center px-3">
                        {/* Pan area (artwork + text): the gesture starts from
                            either, but only the text block animates. Controls
                            stay outside so they never move. */}
                        <GestureDetector gesture={pan}>
                            <View className="flex-1 flex-row items-center">
                                {/* Artwork (fixed) */}
                                <View className="w-11 h-11 rounded-lg overflow-hidden bg-white/5 justify-center items-center mr-3">
                                    {artworkSource ? (
                                        <Image
                                            source={artworkSource}
                                            className="absolute inset-0"
                                            resizeMode="cover"
                                        />
                                    ) : (
                                        <>
                                            <LinearGradient
                                                colors={FALLBACK_GRADIENT_COLORS}
                                                className="absolute inset-0"
                                            />
                                            <Icon as={Music} size={18} className='text-muted-foreground' />

                                        </>
                                    )}
                                </View>

                                {/* Text Metadata: same marquee as the full
                                    player, remounted per song so the loop
                                    restarts on track change, paused while
                                    the swipe gesture is active. Clipped so
                                    sliding text never overlaps the artwork
                                    or the controls. font-sans restores the
                                    ui/text base family MarqueeText's raw
                                    Text would otherwise lose (Inter). */}
                                <Animated.View
                                    style={swipeStyle}
                                    onLayout={onTextBlockLayout}
                                    className="flex-1 justify-center overflow-hidden"
                                >
                                    <MarqueeText
                                        key={`mini-title-${currentSong?.id}`}
                                        text={currentSong?.trackName ?? ''}
                                        paused={gestureActive}
                                        className="font-sans text-[13px] font-semibold text-white leading-tight"
                                    />
                                    {/* Margin outside MarqueeText: inside the
                                        masked copies it would shift the line
                                        down within the fixed mask height and
                                        clip descenders (same as PlayerControls). */}
                                    <View className="mt-0.5">
                                        <MarqueeText
                                            key={`mini-artist-${currentSong?.id}`}
                                            text={artistNames}
                                            paused={gestureActive}
                                            className="font-sans text-[11px] text-white/60"
                                        />
                                    </View>
                                </Animated.View>
                            </View>
                        </GestureDetector>

                        {/* Controls Group */}
                        <View className="flex-row items-center gap-1">
                            <Button
                                variant="ghost"
                                size="icon"
                                className="w-10 h-10"
                                onPress={handleOpenPlaylist}
                            >
                                <Plus color="white" size={24} />
                            </Button>

                            <Button
                                variant="ghost"
                                size="icon"
                                className="w-10 h-10"
                                onPress={(e) => {
                                    e.stopPropagation();
                                    handleToggle();
                                }}
                                disabled={status === 'loading'}
                            >
                                {status === 'loading' ? (
                                    <PlaybackLoadingIndicator color="white" size={22} />
                                ) : isPlaying ? (
                                    <Pause color="white" fill="white" size={22} />
                                ) : (
                                    <Play color="white" fill="white" size={22} />
                                )}
                            </Button>
                        </View>
                    </View>

                    {/* Optimized Progress Indicator (own subscription: ticks stay local) */}
                    <MiniplayerProgress />
                </View>
            </TouchableOpacity>
        </Animated.View>
    );
}