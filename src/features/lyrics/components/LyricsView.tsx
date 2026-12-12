import { isAxiosError } from 'axios';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { isBackendSongId, useLyrics } from '../hooks/useLyrics';
import { useLyricsViewStore } from '../store/useLyricsViewStore';
import type { SyncedLine } from '../types';
import { ActiveLineTracker } from './ActiveLineTracker';
import {
  LyricsEmptyState,
  LyricsErrorState,
  LyricsInstrumentalState,
  LyricsLoadingState,
} from './LyricsStates';
import { PlainLyrics } from './PlainLyrics';
import { SyncedLyrics } from './SyncedLyrics';

// Stable empty-list identity for the no-synced-branches (the tracker only
// mounts when real lines exist, so this never drives a lookup).
const NO_LINES: SyncedLine[] = [];

// After a tap-to-seek, stale progress polls (up to one 250ms tick old) must
// not snap the active line back before the seek lands.
const SEEK_SETTLE_MS = 400;

type LyricsViewProps = {
  songId: string;
  accentColor: string;
};

/**
 * Lyrics container for the full-player hero: picks the synced list, the
 * plain text, or a state message. Holds the active line index (the tracker
 * updates it only when the line actually moves, so the list never
 * re-renders per progress tick). Fetches only while the view is open.
 */
export function LyricsView({ songId, accentColor }: LyricsViewProps) {
  // PlayerScreen mounts this only while the view is open; reading the flag
  // as well keeps "nothing is fetched while closed" true regardless.
  const visible = useLyricsViewStore((s) => s.visible);
  const { data, isLoading, isError, error, refetch } = useLyrics(
    songId,
    visible,
  );
  const [activeIndex, setActiveIndex] = useState(-1);
  const seekSettleUntilRef = useRef(0);

  // New song: restart before the first line. The keyed list below remounts
  // at the top, which is the animation-free scroll-to-top.
  useEffect(() => {
    setActiveIndex(-1);
    seekSettleUntilRef.current = 0;
  }, [songId]);

  const handleRetry = useCallback(() => {
    void refetch();
  }, [refetch]);

  // Tap-to-seek: move the highlight immediately and hold the tracker off
  // for one settle window so a stale poll cannot snap it back.
  const handleSelectLine = useCallback((index: number) => {
    seekSettleUntilRef.current = Date.now() + SEEK_SETTLE_MS;
    setActiveIndex(index);
  }, []);

  // Optimistic `temp_…` track still resolving: no fetch fired (useLyrics
  // gates on the backend id), show the loading skeleton until it resolves.
  if (!isBackendSongId(songId)) return <LyricsLoadingState />;

  if (isLoading) return <LyricsLoadingState />;

  if (isError || !data) {
    // Unknown song reads as no-lyrics (retrying a 404 cannot help); every
    // other failure — including transient 503s — offers a retry. Neither
    // toasts: requestPolicy silences this endpoint globally.
    if (error && isAxiosError(error) && error.response?.status === 404) {
      return <LyricsEmptyState />;
    }
    if (isError) return <LyricsErrorState onRetry={handleRetry} />;
    return null;
  }

  const lines = data.synced ?? NO_LINES;
  if (lines.length > 0) {
    return (
      <View className="flex-1">
        {/* Tracker mounts only while visible: the crossfaded hero keeps
            this view mounted underneath artwork, and a hidden view must
            not poll progress or move the active index. */}
        {visible && (
          <ActiveLineTracker
            lines={lines}
            onChange={setActiveIndex}
            seekSettleUntilRef={seekSettleUntilRef}
          />
        )}
        <SyncedLyrics
          key={songId}
          lines={lines}
          activeIndex={activeIndex}
          visible={visible}
          onSelectLine={handleSelectLine}
          accentColor={accentColor}
        />
      </View>
    );
  }
  if (data.plain) return <PlainLyrics text={data.plain} />;
  if (data.status === 'instrumental') return <LyricsInstrumentalState />;
  return <LyricsEmptyState />;
}
