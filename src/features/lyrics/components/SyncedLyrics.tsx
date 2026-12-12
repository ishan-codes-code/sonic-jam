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
  Easing,
  FadeIn,
  FadeOut,
  cancelAnimation,
  runOnJS,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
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
// Row opacity crossfade + programmatic-scroll glide (both UI thread).
const COLOR_TRANSITION_MS = 220;
const SCROLL_ANIM_DURATION_MS = 480;
const SCROLL_EASING = Easing.bezier(0.22, 1, 0.36, 1);
// Edge-fade mask stops: ~19% fade at the top, ~20% at the bottom.
const FADE_TOP_END = 0.19;
const FADE_BOTTOM_START = 0.8;
// Content padding: room for line 0 to center at 38% clear of the top fade,
// and for the last lines to clear the bottom fade and the resume pill.
const CONTENT_PADDING_TOP = 72;
const CONTENT_PADDING_BOTTOM = 140;
// Breathing room for a failed scroll target to mount before the retry.
const SCROLL_RETRY_MS = 100;

// 26sp semibold-ish display cut at a 1.4 line height (26 × 1.4 ≈ 36).
const LYRIC_TEXT_STYLE = {
  fontSize: 26,
  lineHeight: 36,
  textAlign: 'left',
} as const;

type LyricLineRowProps = {
  index: number;
  text: string;
  /** Active line index on the UI thread — updates never re-render rows. */
  activeIndexSV: SharedValue<number>;
  /** Reduce motion: opacity flips instantly instead of crossfading. */
  instant: boolean;
  onLinePress: (index: number) => void;
  onRowLayout: (index: number, height: number) => void;
};

/**
 * One memoized lyric row. Active styling runs entirely on the UI thread:
 * a derived is-active flag drives a 220ms opacity crossfade (instant under
 * reduce motion) with zero React re-renders when the active line moves.
 * No scale transform — glyphs stay razor-sharp and never re-rasterize
 * during scroll.
 */
const LyricLineRow = memo(function LyricLineRow({
  index,
  text,
  activeIndexSV,
  instant,
  onLinePress,
  onRowLayout,
}: LyricLineRowProps) {
  // Mount at the settled opacity: no flash on first paint.
  const opacity = useSharedValue(
    index === activeIndexSV.value
      ? LYRICS_ACTIVE_OPACITY
      : LYRICS_INACTIVE_OPACITY,
  );
  const isActiveDV = useDerivedValue(
    () => activeIndexSV.value === index,
    [activeIndexSV, index],
  );

  useAnimatedReaction(
    () => isActiveDV.value,
    (isActive, wasActive) => {
      if (isActive !== wasActive) {
        const target = isActive
          ? LYRICS_ACTIVE_OPACITY
          : LYRICS_INACTIVE_OPACITY;
        opacity.value = instant
          ? target
          : withTiming(target, { duration: COLOR_TRANSITION_MS });
      }
    },
    [isActiveDV, instant, opacity],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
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
  /** Lyrics view visibility: reopening snaps to the current line. */
  visible: boolean;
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
  visible,
  onSelectLine,
  accentColor,
}: SyncedLyricsProps) {
  const { seek } = usePlayer();
  const reduceMotion = useReducedMotion();
  const listRef = useAnimatedRef<FlatList<SyncedLine>>();
  const [autoScroll, setAutoScroll] = useState(true);
  // Active index mirrored onto the UI thread: row styling and scroll
  // follow it without a single cell re-render.
  const activeIndexSV = useSharedValue(activeIndex);
  useEffect(() => {
    activeIndexSV.value = activeIndex;
  }, [activeIndex, activeIndexSV]);
  // Programmatic-scroll driver: scrollAnim is applied frame-by-frame via
  // scrollTo while isProgrammaticScroll holds; a finger drag cancels it.
  const currentScrollY = useSharedValue(0);
  const scrollAnim = useSharedValue(0);
  const isProgrammaticScroll = useSharedValue(false);
  const hasSettledRef = useRef(false);
  const prevVisibleRef = useRef(visible);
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

  /**
   * Move the list so `index` sits at ACTIVE_LINE_VIEW_POSITION. Measured
   * path drives scrollTo on the UI thread (snap when `snap`, else a 480ms
   * eased glide from the current offset); anything unmeasured falls back
   * to scrollToIndex.
   */
  const requestScrollToLine = useCallback(
    (index: number, snap: boolean) => {
      if (index < 0) return;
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
          const targetOffset = Math.max(
            0,
            itemTop - ACTIVE_LINE_VIEW_POSITION * containerHeight,
          );
          if (snap || reduceMotion) {
            isProgrammaticScroll.value = false;
            cancelAnimation(scrollAnim);
            scrollAnim.value = targetOffset;
            currentScrollY.value = targetOffset;
            scrollTo(listRef, 0, targetOffset, false);
          } else {
            scrollAnim.value = currentScrollY.value;
            isProgrammaticScroll.value = true;
            scrollAnim.value = withTiming(targetOffset, {
              duration: SCROLL_ANIM_DURATION_MS,
              easing: SCROLL_EASING,
            });
          }
          return;
        }
      }
      (listRef.current as unknown as FlatList<SyncedLine> | null)?.scrollToIndex(
        {
          index,
          viewPosition: ACTIVE_LINE_VIEW_POSITION,
          animated: !snap,
        },
      );
    },
    [currentScrollY, isProgrammaticScroll, listRef, reduceMotion, scrollAnim],
  );

  // Follow the active line while auto-scroll is engaged. The first settle
  // (mount, or reopening after visible flips false → true) snaps without
  // animation so opening mid-song never whips down from line 0 during the
  // crossfade; later advances glide.
  useEffect(() => {
    const becameVisible = visible && !prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (!visible || !autoScroll || activeIndex < 0) return;
    const snap = becameVisible || !hasSettledRef.current;
    requestScrollToLine(activeIndex, snap);
    hasSettledRef.current = true;
  }, [activeIndex, autoScroll, visible, requestScrollToLine]);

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

  // UI-thread scroll tracking + drag interrupt: a finger drag cancels any
  // programmatic glide on frame 0 (no fighting), then hands off to JS state.
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      currentScrollY.value = event.contentOffset.y;
    },
    // Reanimated v4 names the UI-thread drag event `onBeginDrag`.
    onBeginDrag: () => {
      isProgrammaticScroll.value = false;
      cancelAnimation(scrollAnim);
      runOnJS(handleScrollBeginDrag)();
    },
  });

  // Apply the animated offset to the list while a programmatic glide runs.
  useAnimatedReaction(
    () => scrollAnim.value,
    (current) => {
      if (isProgrammaticScroll.value) {
        scrollTo(listRef, 0, current, false);
      }
    },
    [isProgrammaticScroll, listRef, scrollAnim],
  );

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
      (listRef.current as unknown as FlatList<SyncedLine> | null)?.scrollToOffset(
        { offset, animated: false },
      );
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        requestScrollToLine(info.index, false);
      }, SCROLL_RETRY_MS);
    },
    [listRef, requestScrollToLine],
  );

  const keyExtractor = useCallback(
    (item: SyncedLine, index: number) => `${item.t}:${index}`,
    [],
  );

  // No activeIndex dep and no extraData: cells never re-render when the
  // active line moves — styling follows the shared value on the UI thread.
  const renderItem = useCallback(
    ({ item, index }: { item: SyncedLine; index: number }) => (
      <LyricLineRow
        index={index}
        text={item.text}
        activeIndexSV={activeIndexSV}
        instant={!!reduceMotion}
        onLinePress={handleLinePress}
        onRowLayout={handleRowLayout}
      />
    ),
    [activeIndexSV, handleLinePress, handleRowLayout, reduceMotion],
  );

  const list = (
    <Animated.FlatList
      ref={listRef}
      data={lines}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      initialNumToRender={20}
      maxToRenderPerBatch={12}
      windowSize={9}
      contentContainerStyle={{
        paddingTop: CONTENT_PADDING_TOP,
        paddingBottom: CONTENT_PADDING_BOTTOM,
      }}
      showsVerticalScrollIndicator={false}
      onScroll={scrollHandler}
      scrollEventThrottle={16}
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
