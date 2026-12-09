import React, { useCallback } from 'react';
import { View, Pressable, Text, StyleSheet } from 'react-native';
import { useYtmSearchEnabled } from '../hooks/useYtmSearchEnabled';

// ─── Static styles — never re-created on render ───────────────────────────────
const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        gap: 8,
        paddingHorizontal: 16,
        paddingVertical: 8,
    },
    chip: {
        height: 32,
        borderRadius: 16,
        paddingHorizontal: 14,
        alignItems: 'center',
        justifyContent: 'center',
    },
    chipSelected: { backgroundColor: '#fbbf24' },
    chipUnselected: { backgroundColor: '#282828' },
    label: { fontSize: 13, fontWeight: '600' },
    labelSelected: { color: '#000000' },
    labelUnselected: { color: '#9ca3af' },
});

function SearchSourceChips() {
    const { ytmEnabled, setYtmEnabled } = useYtmSearchEnabled();

    const selectDefault = useCallback(() => setYtmEnabled(false), [setYtmEnabled]);
    const selectYtm = useCallback(() => setYtmEnabled(true), [setYtmEnabled]);

    return (
        <View style={styles.row}>
            <Pressable
                onPress={selectDefault}
                accessibilityRole="radio"
                accessibilityState={{ selected: !ytmEnabled }}
                accessibilityLabel="Search default source"
                style={({ pressed }) => [
                    styles.chip,
                    ytmEnabled ? styles.chipUnselected : styles.chipSelected,
                    { opacity: pressed ? 0.7 : 1 },
                ]}
            >
                <Text style={[styles.label, ytmEnabled ? styles.labelUnselected : styles.labelSelected]}>
                    Default
                </Text>
            </Pressable>
            <Pressable
                onPress={selectYtm}
                accessibilityRole="radio"
                accessibilityState={{ selected: ytmEnabled }}
                accessibilityLabel="Search YouTube Music"
                style={({ pressed }) => [
                    styles.chip,
                    ytmEnabled ? styles.chipSelected : styles.chipUnselected,
                    { opacity: pressed ? 0.7 : 1 },
                ]}
            >
                <Text style={[styles.label, ytmEnabled ? styles.labelSelected : styles.labelUnselected]}>
                    YouTube Music
                </Text>
            </Pressable>
        </View>
    );
}

export default React.memo(SearchSourceChips);
