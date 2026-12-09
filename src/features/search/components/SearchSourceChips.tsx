import React, { useCallback } from 'react';
import { View, Pressable, Text } from 'react-native';
import { useYtmSearchEnabled } from '../hooks/useYtmSearchEnabled';
import { cn } from '@/lib/utils';

// Colors + layout ride on className — the same pattern every working button
// in this app uses (bg via className, opacity-only style function). Full
// class names stay as static literals so NativeWind picks up both states:
// selected is always amber-400 (#fbbf24) with black text, unselected always
// #282828 with grey text.
const CHIP_BASE = 'h-8 rounded-full px-[14px] items-center justify-center';
const LABEL_BASE = 'text-[13px] font-semibold';

function SearchSourceChips() {
    const { ytmEnabled, setYtmEnabled } = useYtmSearchEnabled();

    const selectDefault = useCallback(() => setYtmEnabled(false), [setYtmEnabled]);
    const selectYtm = useCallback(() => setYtmEnabled(true), [setYtmEnabled]);

    const defaultSelected = !ytmEnabled;

    return (
        <View className="flex-row gap-2 px-4 py-2">
            <Pressable
                onPress={selectDefault}
                accessibilityRole="radio"
                accessibilityState={{ selected: defaultSelected }}
                accessibilityLabel="Search default source"
                className={cn(CHIP_BASE, defaultSelected ? 'bg-amber-400' : 'bg-[#282828]')}
                style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
            >
                <Text className={cn(LABEL_BASE, defaultSelected ? 'text-black' : 'text-[#9ca3af]')}>
                    Default
                </Text>
            </Pressable>
            <Pressable
                onPress={selectYtm}
                accessibilityRole="radio"
                accessibilityState={{ selected: ytmEnabled }}
                accessibilityLabel="Search YouTube Music"
                className={cn(CHIP_BASE, ytmEnabled ? 'bg-amber-400' : 'bg-[#282828]')}
                style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
            >
                <Text className={cn(LABEL_BASE, ytmEnabled ? 'text-black' : 'text-[#9ca3af]')}>
                    YouTube Music
                </Text>
            </Pressable>
        </View>
    );
}

export default React.memo(SearchSourceChips);
