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
};

/**
 * Null-rendering leaf that follows the active synced line. Polls progress
 * at 0.25s (`useProgress` takes seconds and reports position in seconds —
 * PlayerSeek uses the same hook at 1s; see the v5 typings) and calls
 * `onChange` only when the computed index changes, so the list never
 * re-renders per tick — only when the active line actually moves.
 */
export function ActiveLineTracker({ lines, onChange }: ActiveLineTrackerProps) {
  const { position } = useProgress(0.25);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const prevIndexRef = useRef(-1);

  const index = findActiveLineIndex(lines, position * 1000, LEAD_MS);

  useEffect(() => {
    if (index !== prevIndexRef.current) {
      prevIndexRef.current = index;
      onChangeRef.current(index);
    }
  }, [index]);

  return null;
}
