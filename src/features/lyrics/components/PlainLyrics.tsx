import React from 'react';
import { ScrollView, Text } from 'react-native';

/**
 * Unsynced lyrics: plain scrollable text with a muted caption. No highlight,
 * no seek — there are no timestamps to follow.
 */
export function PlainLyrics({ text }: { text: string }) {
  return (
    <ScrollView
      className="flex-1 px-7"
      contentContainerStyle={{ paddingTop: 16, paddingBottom: 64 }}
    >
      <Text className="font-sans-medium text-[13px] text-white/50">
        {"Lyrics aren't synced"}
      </Text>
      <Text className="mt-3 font-sans text-[20px] leading-[30px] text-white/85">
        {text}
      </Text>
    </ScrollView>
  );
}
