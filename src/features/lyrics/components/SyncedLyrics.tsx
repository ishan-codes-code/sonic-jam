import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import React, {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  FlatList,
  Pressable,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { usePlayer } from '@/features/playback';
import type { SyncedLine } from '../types';
import {
  LYRICS_ACTIVE_OPACITY,
  LYRICS_INACTIVE_OPACITY,
} from '../utils/lyricsTheme';

/**
 * Kill switch for the top/bottom edge fades: when false the list renders
 * unmasked (useful if MaskedView ever costs too much on low-end Android).
 */
export const LYRICS_EDGE_FADE_ENABLED = true;
/** Idle time after the last user scroll before auto-scroll resumes itself. */
export const AUTO_RESUME_MS = 6000;

// Active-line anchor: just above center, Apple-style.
const ACTIVE_LINE_VIEW_POSITION = 0.38;
const COLOR_TRANSITION_MS = 200;
// Edge-fade mask stops: ~19% fade at the top, ~20% at the bottom.
const FADE_TOP_END = 0.19;
const FADE_BOTTOM_START = 0.8;
// Content padding: room for line 0 to center at 38% clear of the top fade,
// and for the last lines to clear the bottom fade and the resume pill.
const CONTENT_PADDING_TOP = 72;
const CONTENT_PADDING_BOTTOM = 140;
// Breathing room for a failed scroll target to mount before the retry.
const SCROLL_RETRY_MS = 100;
// Active/inactive row scale (transform only — row heights never reflow).
const ACTIVE_SCALE = 1;
const INACTIVE_SCALE = 0.96;

// 26sp semibold-ish display cut at a 1.4 line height (26 × 1.4 ≈ 36).
const LYRIC_TEXT_STYLE = {
  fontSize: 26,
  lineHeight: 36,
  textAlign: 'left',
} as const;

type LyricLineRowProps = {
  index: number;
  text: string;
  active: boolean;
  /** Reduce motion: opacity flips instantly instead of crossfading. */
  instant: boolean;
  onLinePress: (index: number) => void;
  onRowLayout: (index: number, height: number) => void;
};

/**
 * One memoized lyric row. Re-renders only when its own `active` flips (all
 * callbacks are stable), and crossfades opacity + a subtle scale over 200ms
 * on the flip (instant under reduce motion). The scale anchors on the left
 * edge, so left-aligned text never shifts horizontally.
 */
const LyricLineRow = memo(function LyricLineRow({
  index,
  text,
  active,
  instant,
  onLinePress,
  onRowLayout,
}: LyricLineRowProps) {
  // Mount at the settled opacity/scale: no flash on first paint.
  const opacity = useSharedValue(
    active ? LYRICS_ACTIVE_OPACITY : LYRICS_INACTIVE_OPACITY,
  );
  const scale = useSharedValue(active ? ACTIVE_SCALE : INACTIVE_SCALE);

  useEffect(() => {
    const targetOpacity = active
      ? LYRICS_ACTIVE_OPACITY
      : LYRICS_INACTIVE_OPACITY;
    const targetScale = active ? ACTIVE_SCALE : INACTIVE_SCALE;
    if (instant) {
      opacity.value = targetOpacity;
      scale.value = targetScale;
    } else {
      opacity.value = withTiming(targetOpacity, {
        duration: COLOR_TRANSITION_MS,
      });
      scale.value = withTiming(targetScale, {
        duration: COLOR_TRANSITION_MS,
      });
    }
  }, [active, instant, opacity, scale]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
    transformOrigin: 'left center',
  }));

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      onRowLayout(index, event.nativeEvent.layout.height);
    },
    [index, onRowLayout],
  );

  const handlePress = useCallback(() => {
    onLinePress(index);
  }, [index, onLinePress]);

  return (
    <Pressable
      onPress={handlePress}
      onLayout={handleLayout}
      accessibilityRole="button"
      accessibilityLabel={`Seek to line ${index + 1}`}
    >
      <Animated.Text
        style={[LYRIC_TEXT_STYLE, animatedStyle]}
        className="px-7 py-2 font-sans-bold text-[26px] text-white"
      >
        {text}
      </Animated.Text>
    </Pressable>
  );
});

type SyncedLyricsProps = {
  lines: SyncedLine[];
  activeIndex: number;
  /** Tap-to-seek: the container moves the active index immediately. */
  onSelectLine: (index: number) => void;
  accentColor: string;
};

/**
 * Synced lyrics list: follows the active line at 38% viewport height,
 * pauses for manual scrolls (with a resume pill + 6s auto-resume), seeks on
 * line tap, and fades both edges behind a kill switch.
 */
export function SyncedLyrics({
  lines,
  activeIndex,
  onSelectLine,
  accentColor,
}: SyncedLyricsProps) {
  const { seek } = usePlayer();
  const reduceMotion = useReducedMotion();
  const listRef = useRef<FlatList<SyncedLine>>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  // Measured row heights for exact offset scrolls (variable heights, so
  // there is deliberately no getItemLayout).
  const rowHeightsRef = useRef(new Map<number, number>());
  const containerHeightRef = useRef(0);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearResumeTimer = useCallback(() => {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  const handleContainerLayout = useCallback(
    (event: LayoutChangeEvent) => {
      containerHeightRef.current = event.nativeEvent.layout.height;
    },
    [],
  );

  const scrollToLine = useCallback((index: number, animated: boolean) => {
    if (index < 0) return;
    // Exact path: with every row up to and including the target measured
    // and the viewport height known, scrollToOffset lands the target's top
    // exactly at ACTIVE_LINE_VIEW_POSITION — no estimation jitter. Anything
    // unmeasured falls back to scrollToIndex.
    const containerHeight = containerHeightRef.current;
    const heights = rowHeightsRef.current;
    if (containerHeight > 0 && heights.has(index)) {
      let itemTop = CONTENT_PADDING_TOP;
      let measured = true;
      for (let i = 0; i < index; i++) {
        const height = heights.get(i);
        if (height == null) {
          measured = false;
          break;
        }
        itemTop += height;
      }
      if (measured) {
        listRef.current?.scrollToOffset({
          offset: Math.max(
            0,
            itemTop - ACTIVE_LINE_VIEW_POSITION * containerHeight,
          ),
          animated,
        });
        return;
      }
    }
    listRef.current?.scrollToIndex({
      index,
      viewPosition: ACTIVE_LINE_VIEW_POSITION,
      animated,
    });
  }, []);

  // Follow the active line while auto-scroll is engaged — including the
  // moment a resume re-engages it, so the pill tap jumps back immediately.
  useEffect(() => {
    if (autoScroll) scrollToLine(activeIndex, true);
  }, [activeIndex, autoScroll, scrollToLine]);

  const resumeAutoScroll = useCallback(() => {
    clearResumeTimer();
    setAutoScroll(true);
  }, [clearResumeTimer]);

  const scheduleAutoResume = useCallback(() => {
    clearResumeTimer();
    resumeTimerRef.current = setTimeout(() => {
      resumeTimerRef.current = null;
      setAutoScroll(true);
    }, AUTO_RESUME_MS);
  }, [clearResumeTimer]);

  const handleScrollBeginDrag = useCallback(() => {
    clearResumeTimer();
    setAutoScroll(false);
  }, [clearResumeTimer]);

  const handleLinePress = useCallback(
    (index: number) => {
      const line = lines[index];
      if (!line) return;
      resumeAutoScroll();
      onSelectLine(index);
      void seek(line.t / 1000);
    },
    [lines, onSelectLine, resumeAutoScroll, seek],
  );

  const handleRowLayout = useCallback((index: number, height: number) => {
    rowHeightsRef.current.set(index, height);
  }, []);

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      // The target is not mounted yet: jump to the measured offset (known
      // row heights, RN-measured average for the rest) so it mounts, then
      // retry the precise scroll once it exists.
      let offset = CONTENT_PADDING_TOP;
      for (let i = 0; i < info.index; i++) {
        offset += rowHeightsRef.current.get(i) ?? info.averageItemLength;
      }
      listRef.current?.scrollToOffset({ offset, animated: false });
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        scrollToLine(info.index, true);
      }, SCROLL_RETRY_MS);
    },
    [scrollToLine],
  );

  const keyExtractor = useCallback(
    (item: SyncedLine, index: number) => `${item.t}:${index}`,
    [],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: SyncedLine; index: number }) => (
      <LyricLineRow
        index={index}
        text={item.text}
        active={index === activeIndex}
        instant={!!reduceMotion}
        onLinePress={handleLinePress}
        onRowLayout={handleRowLayout}
      />
    ),
    [activeIndex, handleLinePress, handleRowLayout, reduceMotion],
  );

  const list = (
    <FlatList
      ref={listRef}
      data={lines}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      extraData={activeIndex}
      initialNumToRender={20}
      maxToRenderPerBatch={12}
      windowSize={9}
      contentContainerStyle={{
        paddingTop: CONTENT_PADDING_TOP,
        paddingBottom: CONTENT_PADDING_BOTTOM,
      }}
      showsVerticalScrollIndicator={false}
      onScrollBeginDrag={handleScrollBeginDrag}
      onScrollEndDrag={scheduleAutoResume}
      onMomentumScrollEnd={scheduleAutoResume}
      onScrollToIndexFailed={handleScrollToIndexFailed}
    />
  );

  return (
    <View className="flex-1" onLayout={handleContainerLayout}>
      {LYRICS_EDGE_FADE_ENABLED ? (
        <MaskedView
          style={{ flex: 1 }}
          maskElement={
            <LinearGradient
              style={{ flex: 1 }}
              colors={['transparent', 'black', 'black', 'transparent']}
              locations={[0, FADE_TOP_END, FADE_BOTTOM_START, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
            />
          }
        >
          {list}
        </MaskedView>
      ) : (
        list
      )}
      {!autoScroll && (
        <Animated.View
          entering={reduceMotion ? undefined : FadeIn.duration(200)}
          exiting={reduceMotion ? undefined : FadeOut.duration(200)}
          className="absolute bottom-4 self-center"
        >
          <Pressable
            onPress={resumeAutoScroll}
            accessibilityRole="button"
            accessibilityLabel="Back to current line"
            style={{ backgroundColor: accentColor }}
            className="rounded-full px-4 py-2"
          >
            <Text className="font-sans-medium text-[14px] text-black">
              Back to current
            </Text>
          </Pressable>
        </Animated.View>
      )}
    </View>
  );
}
