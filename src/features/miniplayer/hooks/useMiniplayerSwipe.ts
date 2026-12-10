import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { usePlaybackStore } from "@/features/playback";
import { useSkipNextState } from "@/features/playback/hooks/useSkipNextState";
import { useSkipPreviousState } from "@/features/playback/hooks/useSkipPreviousState";

// Swipe left (negative X) = next, swipe right (positive X) = previous.
type SwipeDirection = -1 | 1;

// Commit once the drag passes a quarter of the card width, or the release
// flings past the velocity threshold (same value as the song-row swipe).
const COMMIT_FRACTION = 0.25;
const VELOCITY_THRESHOLD = 800;
// Unavailable direction: damped drag capped well short of the commit
// distance, so it can only ever rubber-band.
const RUBBER_BAND_FACTOR = 0.25;
const RUBBER_BAND_MAX = 72;
// Pan takes over after 12px horizontal; 12px vertical fails it so taps and
// vertical scrolls still work.
const TAP_SLOP = 12;
// Swap timing (no springs on the content swap): accelerate out, decelerate
// in. Springs are only for the snap-back (same preset as the song-row swipe).
const SLIDE_OUT_MS = 200;
const SLIDE_IN_MS = 250;
const SNAP_BACK_SPRING = { damping: 20, stiffness: 300, mass: 0.6 } as const;
// No track change this long after a commit means the skip landed nowhere
// (failed, or resolved to the same track): slide the content back instead of
// stranding it off-screen.
const SWAP_TIMEOUT_MS = 1200;
// How far the content fades while dragged (1 = opaque at rest).
const CONTENT_FADE = 0.35;

type UseMiniplayerSwipeArgs = {
  skipToNext: () => void;
  skipToPrevious: () => void;
};

/**
 * Horizontal swipe on the miniplayer content row: left = next, right =
 * previous. The artwork + text follow the finger with a slight fade while
 * the controls stay put; on commit the old content slides out, the track
 * changes, and the new content slides in from the opposite side. All motion
 * runs on the UI thread — the only JS hops are gesture begin/end (to pause
 * the marquee) and the commit itself.
 */
export function useMiniplayerSwipe({
  skipToNext,
  skipToPrevious,
}: UseMiniplayerSwipeArgs) {
  const songId = usePlaybackStore((s) => s.currentSong?.id);
  const skipNextState = useSkipNextState();
  const skipPreviousState = useSkipPreviousState();
  const [gestureActive, setGestureActive] = useState(false);

  const translateX = useSharedValue(0);
  const cardWidthSV = useSharedValue(0);
  const canNextSV = useSharedValue(true);
  const canPrevSV = useSharedValue(true);
  const swapPendingSV = useSharedValue(false);
  const gestureActiveSV = useSharedValue(false);

  // Render-time mirror into shared values: the worklet reads these, so
  // availability flips never re-create the gesture.
  canNextSV.value = skipNextState === "enabled";
  canPrevSV.value = skipPreviousState === "enabled";

  // Set by the commit, consumed by the first track change after it. Any other
  // change (auto-advance, tapping a song elsewhere) leaves it at 0 and skips
  // the slide-in.
  const pendingDirRef = useRef<0 | SwipeDirection>(0);
  const prevSongIdRef = useRef<string | null | undefined>(undefined);
  const swapTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleCommit = useCallback(
    (dir: SwipeDirection) => {
      pendingDirRef.current = dir;
      if (dir < 0) skipToNext();
      else skipToPrevious();
      if (swapTimeoutRef.current) clearTimeout(swapTimeoutRef.current);
      swapTimeoutRef.current = setTimeout(() => {
        swapTimeoutRef.current = null;
        pendingDirRef.current = 0;
        swapPendingSV.value = false;
        translateX.value = withTiming(0, {
          duration: SLIDE_IN_MS,
          easing: Easing.out(Easing.quad),
        });
      }, SWAP_TIMEOUT_MS);
    },
    [skipToNext, skipToPrevious, swapPendingSV, translateX],
  );

  // The track changed after our commit: park the new content off-screen on
  // the opposite side, then slide it in. The old content already slid fully
  // out, so no frame ever paints stale content at rest.
  useEffect(() => {
    const prev = prevSongIdRef.current;
    prevSongIdRef.current = songId ?? null;
    if (prev === undefined) return;
    if (prev === (songId ?? null)) return;
    const dir = pendingDirRef.current;
    if (dir === 0) return;
    pendingDirRef.current = 0;
    if (swapTimeoutRef.current) {
      clearTimeout(swapTimeoutRef.current);
      swapTimeoutRef.current = null;
    }
    swapPendingSV.value = false;
    const width = cardWidthSV.value;
    if (width <= 0) {
      translateX.value = 0;
      return;
    }
    translateX.value = -dir * width;
    translateX.value = withTiming(0, {
      duration: SLIDE_IN_MS,
      easing: Easing.out(Easing.quad),
    });
  }, [songId, cardWidthSV, swapPendingSV, translateX]);

  useEffect(
    () => () => {
      if (swapTimeoutRef.current) clearTimeout(swapTimeoutRef.current);
    },
    [],
  );

  const onCardLayout = useCallback(
    (event: LayoutChangeEvent) => {
      cardWidthSV.value = event.nativeEvent.layout.width;
    },
    [cardWidthSV],
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-TAP_SLOP, TAP_SLOP])
        .failOffsetY([-TAP_SLOP, TAP_SLOP])
        .onStart(() => {
          "worklet";
          gestureActiveSV.value = true;
          runOnJS(setGestureActive)(true);
        })
        .onUpdate((event) => {
          "worklet";
          // A swap animation owns the content until the track lands; a new
          // gesture during the window is ignored, never fought with.
          if (swapPendingSV.value) return;
          const tx = event.translationX;
          const canGo = tx < 0 ? canNextSV.value : canPrevSV.value;
          if (canGo) {
            translateX.value = tx;
          } else {
            const damped = tx * RUBBER_BAND_FACTOR;
            translateX.value = Math.max(
              -RUBBER_BAND_MAX,
              Math.min(RUBBER_BAND_MAX, damped),
            );
          }
        })
        .onEnd((event, success) => {
          "worklet";
          if (swapPendingSV.value) return;
          if (!success) {
            translateX.value = withSpring(0, SNAP_BACK_SPRING);
            return;
          }
          const tx = event.translationX;
          const vx = event.velocityX;
          const width = cardWidthSV.value;
          const dir: SwipeDirection =
            tx < 0 || (tx === 0 && vx < 0) ? -1 : 1;
          const canGo = dir < 0 ? canNextSV.value : canPrevSV.value;
          const farEnough =
            width > 0 && Math.abs(tx) > width * COMMIT_FRACTION;
          // The fling must agree with the drag direction: a drag one way
          // released with opposite velocity never commits.
          const fastEnough =
            Math.abs(vx) > VELOCITY_THRESHOLD &&
            (vx < 0 ? -1 : 1) === dir;
          if (width > 0 && canGo && (farEnough || fastEnough)) {
            swapPendingSV.value = true;
            translateX.value = withTiming(
              dir * width,
              { duration: SLIDE_OUT_MS, easing: Easing.in(Easing.quad) },
              (finished) => {
                "worklet";
                if (finished) runOnJS(handleCommit)(dir);
              },
            );
          } else {
            translateX.value = withSpring(0, {
              ...SNAP_BACK_SPRING,
              velocity: vx,
            });
          }
        })
        .onFinalize(() => {
          "worklet";
          // Guarded so plain taps (which never activate the pan) cost no
          // JS hop and never disturb the marquee.
          if (gestureActiveSV.value) {
            gestureActiveSV.value = false;
            runOnJS(setGestureActive)(false);
          }
        }),
    [
      canNextSV,
      canPrevSV,
      cardWidthSV,
      gestureActiveSV,
      handleCommit,
      swapPendingSV,
      translateX,
    ],
  );

  const swipeStyle = useAnimatedStyle(() => {
    "worklet";
    const tx = translateX.value;
    // Idle fast path: no transform, no layer, exactly like the static row.
    if (tx === 0) return {};
    const width = cardWidthSV.value;
    const progress =
      width > 0 ? Math.min(Math.abs(tx) / width, 1) : 0;
    return {
      transform: [{ translateX: tx }],
      opacity: 1 - progress * CONTENT_FADE,
    };
  });

  return { pan, swipeStyle, gestureActive, onCardLayout };
}
