import React from 'react';
import { TouchableOpacity, View } from 'react-native';
import { MicVocal } from 'lucide-react-native';
import { STATE_DOT_STYLE } from '@/features/playback/components/PlayerControls';
import { useLyricsViewStore } from '../store/useLyricsViewStore';

/**
 * Full-player footer toggle for the lyrics view. Same 48px target as its
 * footer siblings; when on, the accent color plus the shared active-state
 * dot (reused from PlayerControls, never duplicated).
 */
export function LyricsToggleButton({ accentColor }: { accentColor: string }) {
  const visible = useLyricsViewStore((s) => s.visible);
  const toggle = useLyricsViewStore((s) => s.toggle);

  return (
    <TouchableOpacity
      className="h-12 w-12 items-center justify-center"
      activeOpacity={0.6}
      onPress={toggle}
      accessibilityRole="button"
      accessibilityLabel="Lyrics"
      accessibilityState={{ selected: visible }}
    >
      <MicVocal
        size={22}
        color={visible ? accentColor : 'white'}
        opacity={visible ? 1 : 0.6}
      />
      {visible ? (
        <View style={[STATE_DOT_STYLE, { backgroundColor: accentColor }]} />
      ) : null}
    </TouchableOpacity>
  );
}
