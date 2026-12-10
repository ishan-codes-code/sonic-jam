// --------------------------------------------------------------------------
// Last-known native queue snapshot for the queue drawer.
//
// The drawer reads this synchronously on mount so first paint already shows
// the queue; the mount fetch then reconciles silently (same song sequence →
// no state change via hasSameMediaIdSequence). Seeds are display-only: taps
// and removes always re-resolve against the live native queue, so a stale
// seed can never mis-act — at worst one frame of outdated rows.
//
// Session-owned state: cleared by usePlayer().stop() (logout, server switch)
// alongside the native queue and trackMap. Type-only import — erased at
// compile, so the node:test suite next to it runs dependency-free.
// --------------------------------------------------------------------------

import type { DrawerQueueItem } from './queueDrawerHelpers';

export interface QueueSnapshot {
  queue: DrawerQueueItem[];
  activeIndex: number;
}

let snapshot: QueueSnapshot | null = null;

export function getCachedQueueSnapshot(): QueueSnapshot | null {
  return snapshot;
}

export function setCachedQueueSnapshot(next: QueueSnapshot): void {
  snapshot = next;
}

export function clearCachedQueueSnapshot(): void {
  snapshot = null;
}
