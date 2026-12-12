import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Dimensions, View, TouchableOpacity, Text } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, FadeOutDown, useReducedMotion } from 'react-native-reanimated';
import { usePlaybackStore, usePlayer } from '@/features/playback';
import { LyricsToggleButton, LyricsView, useLyricsViewStore } from '@/features/lyrics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Smartphone, Share2, ListMusic } from 'lucide-react-native';
import { useBottomSheet } from '@/features/drawer';
import { useShallow } from 'zustand/react/shallow';

// Optimized Modular Components
import { PlayerHeader } from '../components/PlayerHeader';
import { PlayerArtwork } from '../components/PlayerArtwork';
import { PlayerControls } from '../components/PlayerControls';
import { PlayerBackground } from '../components/PlayerBackground';
import { PlayerQueueDrawer } from '../components/PlayerQueueDrawer';
import { useQueueSnapshotPrewarm } from '../hooks/useQueueSnapshotPrewarm';
import { songArtworkUri } from '../utils/songArtworkUri';
import { useArtworkColors } from '@/features/artwork-colors';
import { controlTintFor } from '../utils/playerGradient';
import { shareSong } from '@/features/song/utils/shareSong';
import { pickShareIdentity } from '@/features/song/utils/shareLink';
import { SongInfoDrawer } from '../components/SongInfoDrawer';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

/**
 * Pixel-perfect Player Screen redesign utilizing NativeWind and UI UX Pro Max.
 * Decoupled from the queue list (now in Drawer) for maximum performance and 60FPS fluid motion.
 */


export const PlayerScreen = React.memo(() => {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { pause, resume, skipToNext, skipToPrevious, toggleRepeatMode } = usePlayer();
    const { open } = useBottomSheet();

    // Single subscription with shallow equality — avoids 4 separate store listeners
    // that each re-subscribe on every render cycle.
    const { currentSong, repeatMode, status, pendingJobId } = usePlaybackStore(
        useShallow(s => ({
            currentSong: s.currentSong,
            repeatMode: s.repeatMode,
            status: s.status,
            pendingJobId: s.pendingJobId,
        }))
    );
    const isPlaying = status === 'playing';
    const lyricsVisible = useLyricsViewStore((s) => s.visible);
    const reduceMotion = useReducedMotion();

    // Hero crossfade runs only after first paint (so artwork mode mounts
    // exactly as before) and never under reduce motion.
    const [heroMounted, setHeroMounted] = useState(false);
    useEffect(() => {
        setHeroMounted(true);
    }, []);
    const animateHero = heroMounted && !reduceMotion;
    const heroEntering = animateHero ? FadeIn.duration(250) : undefined;
    const heroExiting = animateHero ? FadeOut.duration(250) : undefined;

    const artworkUri = useMemo(() => songArtworkUri(currentSong), [currentSong]);

    // Palette accent for the seek bar and active toggles (cache-shared with
    // the background and artwork instances; falls back to white).
    const { colors } = useArtworkColors(artworkUri);
    const accentColor = useMemo(() => controlTintFor(colors), [colors]);

    // External share identity (youtubeId wins, else the iTunes id). The
    // backend UUID is never shared; without an external id there is no link.
    const shareTarget = currentSong
        ? pickShareIdentity({
            youtubeId: currentSong.youtubeId,
            externalId: currentSong.externalId,
        })
        : null;

    // Include pause/resume in deps to avoid a stale closure bug
    const handleToggle = useCallback(() => {
        isPlaying ? pause() : resume();
    }, [isPlaying, pause, resume]);

    // Idle native read that keeps the queue snapshot cache warm, so the
    // drawer usually opens already seeded. Never runs on the open path.
    useQueueSnapshotPrewarm();

    const handleOpenQueue = useCallback(() => {
        // Single tall snap: body and footer fully visible at open.
        // Pan-down still closes (enablePanDownToClose on the sheet).
        open(<PlayerQueueDrawer />, ['92%']);
    }, [open]);

    // Stable reference so PlayerHeader never re-renders due to a new arrow on every cycle
    const handleBack = useCallback(() => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/home'); // fallback route
        }
    }, [router]);

    const handleMorePress = useCallback(() => {
        if (!currentSong) return;
        // No snap points: the compact info content sizes the sheet dynamically
        // (GlobalBottomSheet enables dynamic sizing when snaps are undefined).
        open(<SongInfoDrawer song={currentSong} />);
    }, [open, currentSong]);

    if (!currentSong) return null;

    return (
        <View className="flex-1 bg-black">
            {/* Immersive background with dynamic artwork colors */}
            <PlayerBackground artworkUri={artworkUri} />

            <View className="flex-1 justify-between" style={{ paddingBottom: insets.bottom + 12 }}>
                {/* Minimalist Top Bar */}
                <PlayerHeader
                    onBack={handleBack}
                    insetsTop={insets.top}
                    onMorePress={handleMorePress}
                />

                {/* Dominant Hero Artwork Section (or lyrics when toggled) */}
                <View className="flex-1 justify-center" style={lyricsVisible ? undefined : { maxHeight: SCREEN_HEIGHT * 0.5 }}>
                    {lyricsVisible ? (
                        <Animated.View key="lyrics" entering={heroEntering} exiting={heroExiting} className="flex-1">
                            <LyricsView songId={currentSong.id} accentColor={accentColor} />
                        </Animated.View>
                    ) : (
                        <Animated.View key="artwork" entering={heroEntering} exiting={heroExiting}>
                            <PlayerArtwork
                                artworkUri={artworkUri}
                            />
                        </Animated.View>
                    )}
                </View>

                {/* Primary Interaction Area */}
                <View className="px-7 pb-5">
                    {status === 'loading' && pendingJobId && (
                        <Animated.View
                            entering={FadeInDown.duration(400)}
                            exiting={FadeOutDown.duration(300)}
                            className="mb-4 bg-white/10 px-4 py-3 rounded-xl border border-white/10"
                        >
                            <Text className="text-white/80 text-center text-sm font-medium leading-5">
                                Oh great, another song we don't have.{"\n"}
                                Please wait while we magically steal it from the internet...
                            </Text>
                        </Animated.View>
                    )}
                    <PlayerControls
                        currentSong={currentSong}
                        isPlaying={isPlaying}
                        status={status}
                        onToggle={handleToggle}
                        onNext={skipToNext}
                        onPrev={skipToPrevious}
                        repeatMode={repeatMode}
                        onToggleRepeat={toggleRepeatMode}
                        accentColor={accentColor}
                    />
                </View>

                {/* Utility Footer Bar */}
                <View className="h-12 flex-row items-center px-5">
                    <TouchableOpacity className="h-12 w-12 items-center justify-center" activeOpacity={0.6}>
                        <Smartphone size={20} color="white" opacity={0.6} />
                    </TouchableOpacity>

                    <View className="flex-1" />

                    {shareTarget && (
                        <TouchableOpacity className="h-12 w-12 items-center justify-center" activeOpacity={0.6} onPress={() => shareSong({ ...shareTarget, trackName: currentSong.trackName })}>
                            <Share2 size={20} color="white" opacity={0.6} />
                        </TouchableOpacity>
                    )}

                    <LyricsToggleButton accentColor={accentColor} />

                    <TouchableOpacity
                        className="h-12 w-12 items-center justify-center"
                        activeOpacity={0.6}
                        onPress={handleOpenQueue}
                    >
                        <ListMusic size={22} color="white" opacity={0.6} />
                    </TouchableOpacity>
                </View>
            </View>
        </View>
    );
});
