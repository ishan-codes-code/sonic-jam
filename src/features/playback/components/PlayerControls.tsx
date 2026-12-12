import React, { memo, useCallback } from "react";
import { View } from "react-native";
import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
  PlusCircle,
  Repeat,
  Timer,
} from "lucide-react-native";
import { Icon } from "@/components/ui/icon";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { usePlaybackStore, type Song } from "@/features/playback";
import { PlayerSeek } from "./PlayerSeek";
import { PlaybackLoadingIndicator } from "./PlaybackLoadingIndicator";
import { AnimatedPressable } from "@/components/AnimatedPressable";
import { MarqueeText } from "@/components/MarqueeText";
import ProcessingPlaylistDrawer from "@/features/library/components/AddToPlaylistDrawer";
import { useBottomSheet } from "@/features/drawer";
import type { ExtendedRepeatMode } from "../types";
import { SleepTimerDrawer } from "./SleepTimerDrawer";
import { useSkipNextState } from "../hooks/useSkipNextState";
import AddToPlaylistDrawer from "@/features/library/components/AddToPlaylistDrawer";

/**
 * Next button with its own availability subscription: queue/repeat/radio
 * changes re-render only this memoized leaf, never the whole controls.
 * Disabled (dimmed) at a true end; a subtle loader while radio refills.
 */
const SkipNextButton = memo(function SkipNextButton({
  onNext,
}: {
  onNext: () => void;
}) {
  const state = useSkipNextState();
  return (
    <AnimatedPressable
      onPress={onNext}
      disabled={state !== "enabled"}
      disabledOpacity={0.35}
      scaleTo={0.88}
      feedback="timing"
      accessibilityLabel="Next track"
      style={SKIP_BUTTON_STYLE}
      pressableStyle={ICON_BUTTON_PRESSABLE_STYLE}
    >
      {state === "loading" ? (
        <PlaybackLoadingIndicator color="white" size={24} />
      ) : (
        <Icon
          as={SkipForward}
          className="text-foreground fill-foreground"
          size={28}
        />
      )}
    </AnimatedPressable>
  );
});

// Icon-button target: 44px minimum, pressable fills the scaled wrapper.
// (AnimatedPressable drops className, so layout rides on style objects.)
const ICON_BUTTON_STYLE = {
  width: 44,
  height: 44,
  alignItems: "center",
  justifyContent: "center",
} as const;
const ICON_BUTTON_PRESSABLE_STYLE = {
  width: "100%",
  height: "100%",
  alignItems: "center",
  justifyContent: "center",
} as const;
const SKIP_BUTTON_STYLE = {
  width: 48,
  height: 48,
  alignItems: "center",
  justifyContent: "center",
} as const;
// Edge-alignment geometry (the column is PlayerScreen's px-7 content box):
// title text starts at the column's left edge, so the outer transport
// buttons shift outward by their icon inset ((44 − 22) / 2 = 11) to put
// the Repeat/SleepTimer glyph edges on the same line — the 44px touch
// targets keep their size, they just overhang into the screen padding.
// The + button's 26px glyph insets (44 − 26) / 2 = 9, compensated alike.
const OUTER_LEFT_BUTTON_STYLE = {
  ...ICON_BUTTON_STYLE,
  marginLeft: -11,
} as const;
const OUTER_RIGHT_BUTTON_STYLE = {
  ...ICON_BUTTON_STYLE,
  marginRight: -11,
} as const;
const PLUS_BUTTON_STYLE = { ...ICON_BUTTON_STYLE, marginRight: -9 } as const;
// Absolute fill: the outgoing and incoming icons stack exactly, so the
// crossfade never shifts layout inside the fixed 72px circle.
const PLAY_ICON_CROSSFADE_STYLE = {
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  alignItems: "center",
  justifyContent: "center",
} as const;
// Active-state dot under toggle icons (Spotify-style): absolute inside the
// 44px button so it never shifts layout; accent-colored so the state reads
// even when the accent falls back to white. Exported for the lyrics footer
// toggle, which reuses the same dot instead of duplicating it.
export const STATE_DOT_STYLE = {
  position: "absolute",
  bottom: 6,
  width: 4,
  height: 4,
  borderRadius: 2,
  alignSelf: "center",
} as const;

interface PlayerControlsProps {
  currentSong: Song;
  isPlaying: boolean;
  status: string;
  onToggle: () => void;
  onNext: () => void;
  onPrev: () => void;
  repeatMode: ExtendedRepeatMode;
  onToggleRepeat: () => void;
  animatedStyle?: any;
  /** Palette-derived accent (contrast-guarded, falls back to white). */
  accentColor: string;
}

export const PlayerControls = memo(function PlayerControls({
  currentSong,
  isPlaying,
  status,
  onToggle,
  onNext,
  onPrev,
  repeatMode,
  onToggleRepeat,
  animatedStyle,
  accentColor,
}: PlayerControlsProps) {
  const { open } = useBottomSheet();
  const sleepTimer = usePlaybackStore((state) => state.sleepTimer);

  // Every repeat mode except off is active. The glyph never swaps: the
  // standard Repeat icon always renders, and the active state reads purely
  // through the accent color + the state dot below.
  const repeatActive = repeatMode !== "off";

  const handleOpenAddToPlaylist = useCallback(() => {
    if (currentSong) {
      open(
        <AddToPlaylistDrawer
          songId={currentSong.id}
          title={currentSong.trackName}
          subtitle={currentSong.artists?.map((a: any) => a.name).join(", ")}
          image={currentSong.image}
        />,
        ["55%", "82%"],
      );
    }
  }, [currentSong, open]);

  const handleOpenSleepTimer = useCallback(() => {
    open(<SleepTimerDrawer />, ["62%"]);
  }, [open]);

  return (
    <Animated.View className="w-full pt-2" style={animatedStyle}>
      {/* 1. Meta Info & Action Row */}
      <View className="mb-2 flex-row items-center justify-between">
        <View className="flex-1 pr-2.5">
          <MarqueeText
            key={`title-${currentSong.id}`}
            text={currentSong.trackName}
            className="font-display text-[23px] leading-[29px] text-foreground"
          />
          {/* Margin outside MarqueeText: inside the masked copies it would
              shift the line down within the fixed mask height and clip
              descenders. */}
          <View className="mt-1">
            <MarqueeText
              key={`artist-${currentSong.id}`}
              text={currentSong.artists?.map((a: any) => a.name).join(", ") ?? ""}
              className="font-sans-medium text-[15px] text-foreground/70"
            />
          </View>
        </View>

        <View className="flex-row items-center gap-4">

          <AnimatedPressable
            onPress={handleOpenAddToPlaylist}
            scaleTo={0.92}
            feedback="timing"
            accessibilityLabel="Add to playlist"
            style={PLUS_BUTTON_STYLE}
            pressableStyle={ICON_BUTTON_PRESSABLE_STYLE}
          >
            <Icon
              as={PlusCircle}
              className="text-foreground opacity-80"
              size={26}
              strokeWidth={1.75}
            />
          </AnimatedPressable>
        </View>
      </View>

      {/* 2. Seek Bar */}
      <View className="mt-2.5">
        <PlayerSeek />
      </View>

      {/* 3. Main Playback Controls */}
      <View className="mt-3 flex-row items-center justify-between">
        <AnimatedPressable
          onPress={onToggleRepeat}
          scaleTo={0.92}
          feedback="timing"
          accessibilityLabel={`Repeat: ${repeatMode}`}
          style={OUTER_LEFT_BUTTON_STYLE}
          pressableStyle={ICON_BUTTON_PRESSABLE_STYLE}
        >
          <Animated.View key={repeatMode} entering={FadeIn.duration(180)}>
            <Icon
              as={Repeat}
              // Dynamic hex via color prop when active (className can't take
              // it); inactive keeps the muted theme class. Never both.
              color={repeatActive ? accentColor : undefined}
              className={repeatActive ? undefined : "text-muted-foreground"}
              size={22}
            />
          </Animated.View>
          {repeatActive ? (
            <View
              style={[STATE_DOT_STYLE, { backgroundColor: accentColor }]}
            />
          ) : null}
        </AnimatedPressable>

        <AnimatedPressable
          onPress={onPrev}
          scaleTo={0.88}
          feedback="timing"
          accessibilityLabel="Previous track"
          style={SKIP_BUTTON_STYLE}
          pressableStyle={ICON_BUTTON_PRESSABLE_STYLE}
        >
          <Icon
            as={SkipBack}
            className="text-foreground fill-foreground"
            size={28}
          />
        </AnimatedPressable>

        <AnimatedPressable
          onPress={onToggle}
          pressableStyle={{
            width: 68,
            height: 68,
            borderRadius: 34,
            backgroundColor: "white",
            alignItems: "center",
            justifyContent: "center",
          }}
          scaleTo={0.9}
          feedback="timing"
          disabled={status === "loading"}
        >
          {status === "loading" ? (
            <PlaybackLoadingIndicator color="black" size={32} />
          ) : (
            <Animated.View
              key={isPlaying ? "pause" : "play"}
              entering={FadeIn.duration(150)}
              exiting={FadeOut.duration(150)}
              style={PLAY_ICON_CROSSFADE_STYLE}
            >
              {isPlaying ? (
                <Icon as={Pause} className="text-black fill-black" size={28} />
              ) : (
                <Icon
                  as={Play}
                  className="text-black fill-black ml-0.5"
                  size={28}
                />
              )}
            </Animated.View>
          )}
        </AnimatedPressable>

        <SkipNextButton onNext={onNext} />

        <AnimatedPressable
          onPress={handleOpenSleepTimer}
          scaleTo={0.92}
          feedback="timing"
          accessibilityLabel="Open sleep timer"
          style={OUTER_RIGHT_BUTTON_STYLE}
          pressableStyle={ICON_BUTTON_PRESSABLE_STYLE}
        >
          <Icon
            as={Timer}
            color={sleepTimer ? accentColor : undefined}
            className={sleepTimer ? undefined : "text-muted-foreground"}
            size={22}
          />
          {sleepTimer ? (
            <View
              style={[STATE_DOT_STYLE, { backgroundColor: accentColor }]}
            />
          ) : null}
        </AnimatedPressable>
      </View>
    </Animated.View>
  );
});
