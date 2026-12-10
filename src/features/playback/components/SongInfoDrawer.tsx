import React, { useCallback } from 'react';
import { View, ScrollView, TouchableOpacity, Linking } from 'react-native';
import { Image } from 'expo-image';
import { Text } from '@/components/ui/text';
import { Calendar, Clock, Music, Globe, ExternalLink, Hash, Wrench } from 'lucide-react-native';
import { Icon } from '@/components/ui/icon';
import { useBottomSheet } from '@/features/drawer';
import { FixSongDrawer } from './FixSongDrawer';
import type { Song } from '../types';

interface SongInfoDrawerProps {
    song: Song;
}

function formatDuration(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatDate(date: Date | string): string {
    const d = new Date(date);
    return d.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    });
}

export const SongInfoDrawer = React.memo(({ song }: SongInfoDrawerProps) => {
    const { open } = useBottomSheet();
    const artistNames = song.artists?.map((a) => a.name).join(', ') ?? 'Unknown Artist';

    const details = [
        { icon: Calendar, label: 'Released', value: song.createdAt ? formatDate(song.createdAt) : null },
        { icon: Music, label: 'Album', value: song.albumName ?? null },
        { icon: Clock, label: 'Duration', value: formatDuration(song.duration) },
        { icon: Hash, label: 'Song ID', value: song.id },
        { icon: Globe, label: 'External ID', value: song.externalId ?? null },
    ].filter((d) => d.value !== null);

    // The drawer store holds a single content slot: open() while open swaps
    // the content in place (no stacking), so the fix form opens directly.
    const handleOpenSource = useCallback(() => {
        if (!song.youtubeId) return;
        void Linking.openURL(`https://music.youtube.com/watch?v=${song.youtubeId}`);
    }, [song.youtubeId]);

    const handleFixSong = useCallback(() => {
        open(<FixSongDrawer song={song} />, ['60%']);
    }, [open, song]);

    const actions = [
        ...(song.youtubeId
            ? [{ icon: ExternalLink, label: 'Source video', value: 'Open in YouTube Music', accent: false, onPress: handleOpenSource }]
            : []),
        { icon: Wrench, label: 'Audio', value: 'Wrong song? Fix it', accent: true, onPress: handleFixSong },
    ];

    return (
        <View className="pt-6 pb-12">
            {/* Header artwork */}
            <View className="items-center mb-8">
                <View className="w-56 h-56 rounded-2xl overflow-hidden bg-secondary/30 shadow-2xl mb-5">
                    {song.image ? (
                        <Image
                            source={{ uri: song.image }}
                            style={{ width: '100%', height: '100%' }}
                            contentFit="cover"
                        />
                    ) : (
                        <View className="flex-1 items-center justify-center bg-indigo-500/20">
                            <Icon as={Music} size={48} className="text-indigo-400" />
                        </View>
                    )}
                </View>

                <Text className="text-2xl text-foreground font-display text-center px-6 mb-1">
                    {song.trackName}
                </Text>
                <Text className="text-base text-muted-foreground text-center px-6">
                    {artistNames}
                </Text>
            </View>

            {/* Divider */}
            <View className="w-full border-b border-muted mb-6" />

            {/* Details list */}
            <ScrollView className="px-6" showsVerticalScrollIndicator={false}>
                {details.map((item) => (
                    <View
                        key={item.label}
                        className="flex-row items-center py-3.5 border-b border-muted/50"
                    >
                        <View className="w-10 h-10 rounded-full bg-secondary/40 items-center justify-center mr-4">
                            <Icon as={item.icon} size={18} className="text-amber-300" />
                        </View>
                        <View className="flex-1">
                            <Text className="text-xs text-muted-foreground font-sans-medium uppercase tracking-wider">
                                {item.label}
                            </Text>
                            <Text className="text-base text-foreground font-sans-medium mt-0.5">
                                {item.value}
                            </Text>
                        </View>
                    </View>
                ))}
                {actions.map((item, index) => (
                    <TouchableOpacity
                        key={item.label}
                        onPress={item.onPress}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={item.value}
                        className={`flex-row items-center py-3.5 ${index < actions.length - 1 ? 'border-b border-muted/50' : ''}`}
                    >
                        <View className="w-10 h-10 rounded-full bg-secondary/40 items-center justify-center mr-4">
                            <Icon as={item.icon} size={18} className="text-amber-300" />
                        </View>
                        <View className="flex-1">
                            <Text className="text-xs text-muted-foreground font-sans-medium uppercase tracking-wider">
                                {item.label}
                            </Text>
                            <Text className={`text-base font-sans-medium mt-0.5 ${item.accent ? 'text-amber-300' : 'text-foreground'}`}>
                                {item.value}
                            </Text>
                        </View>
                    </TouchableOpacity>
                ))}
            </ScrollView>
        </View>
    );
});

SongInfoDrawer.displayName = 'SongInfoDrawer';