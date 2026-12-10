// --------------------------------------------------------------------------
// Last-known native queue snapshot for the queue drawer.
//
// The drawer reads this synchronously on mount so first paint already shows
// the queue; the mount fetch then reconciles silently (same song sequence →
// no state change via hasSameQueueDisplaySequence). Seeds are display-only: taps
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

/**
 * Patch the cached active index after a track transition (skips while the
 * drawer was closed). The queue order is unchanged by a skip, so only the
 * index can go stale — no native read needed. No-op without a snapshot.
 */
export function patchCachedSnapshotIndex(activeIndex: number): void {
  if (snapshot) {
    snapshot = { queue: snapshot.queue, activeIndex };
  }
}

export function clearCachedQueueSnapshot(): void {
  snapshot = null;
}
