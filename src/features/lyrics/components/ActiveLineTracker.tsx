import { useEffect, useRef } from 'react';
import { useProgress } from '@rntp/player';
import { findActiveLineIndex } from '../utils/findActiveLineIndex';
import type { SyncedLine } from '../types';

/**
 * Lead time added to the playback position before the line lookup, so the
 * upcoming line highlights slightly early and masks the poll latency.
 */
export const LEAD_MS = 200;

type ActiveLineTrackerProps = {
  lines: SyncedLine[];
  onChange: (index: number) => void;
  /**
   * Seek-settle window (ms timestamp, owned by LyricsView): while active,
   * computed indices from stale pre-seek polls are dropped without
   * advancing the last-reported index, so a tap-to-seek can never snap
   * back to the previous line. The effect re-runs on every poll tick, so
   * the first tick after the window reports the settled index.
   */
  seekSettleUntilRef?: { current: number };
};

/**
 * Null-rendering leaf that follows the active synced line. Polls progress
 * at 0.25s (`useProgress` takes seconds and reports position in seconds —
 * PlayerSeek uses the same hook at 1s; see the v5 typings) and calls
 * `onChange` only when the computed index changes, so the list never
 * re-renders per tick — only when the active line actually moves.
 */
export function ActiveLineTracker({
  lines,
  onChange,
  seekSettleUntilRef,
}: ActiveLineTrackerProps) {
  const { position } = useProgress(0.25);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const prevIndexRef = useRef(-1);

  const index = findActiveLineIndex(lines, position * 1000, LEAD_MS);

  // `position` in the deps re-runs this on every poll tick (250ms — cheap):
  // during a seek-settle window the stale index is dropped WITHOUT
  // advancing prevIndexRef, and the first tick after the window reports
  // the settled index even if it equals the last suppressed one.
  useEffect(() => {
    if (seekSettleUntilRef && Date.now() < seekSettleUntilRef.current) {
      return;
    }
    if (index !== prevIndexRef.current) {
      prevIndexRef.current = index;
      onChangeRef.current(index);
    }
  }, [index, position, seekSettleUntilRef]);

  return null;
}
