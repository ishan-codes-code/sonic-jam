import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
    View,
    FlatList,
    ActivityIndicator,
    TouchableOpacity,
    TextInput,
    ListRenderItemInfo,
    StyleSheet,
    Keyboard,
    Switch,
    Platform,
    InteractionManager,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X, ArrowLeft, Music } from 'lucide-react-native';
import { Text } from '@/components/ui/text';
import { useSearchQuery } from '../hooks/useSearchQuery';
import { useRecentSongs } from '../hooks/useRecentSongs';
import { useYtmSearchEnabled } from '../hooks/useYtmSearchEnabled';
import { buildPlayPayload } from '../utils/playPayload';
import { getListArtworkUrl } from '../utils/artwork';
import { Image as ExpoImage } from 'expo-image';
import { HistorySongCard } from '@/features/history/components/HistorySongCard';
import { SearchScreenState, CleanedSearchResult } from '../types';
import type { PlaySongMetadata } from '@/features/playback/types';
import SongListCard from '../../../components/RemoteSongListCard';
import { Icon } from '@/components/ui/icon';
import { usePlayer } from '@/features/playback';

// ─── Fixed item height — must match SongListCard exactly ──────────────────────
const ITEM_HEIGHT = 64;

// ─── Static styles — never re-created on render ───────────────────────────────
const styles = StyleSheet.create({
    listContent: { paddingBottom: 20 },
});

export default function SearchFocusScreen({ searchFocus, setSearchFocus }: SearchScreenState) {
    const [localQuery, setLocalQuery] = useState('');
    const [contentReady, setContentReady] = useState(false);
    const inputRef = useRef<TextInput>(null);
    const { ytmEnabled, setYtmEnabled } = useYtmSearchEnabled();
    const { data: results = [], isLoading, error } = useSearchQuery(localQuery, ytmEnabled ? 'ytm' : 'itunes');
    const { recentSongs, addSong, removeSong, clearRecent } = useRecentSongs();
    const { play, playNext, addToQueue } = usePlayer();

    const handleSongPlay = useCallback((song: CleanedSearchResult) => {
        addSong(song);
        play(buildPlayPayload(song));
    }, [addSong, play]);

    // Stable per-screen queue handlers for the rows (rows must not call
    // usePlayer() themselves).
    const handlePlayNext = useCallback((payload: PlaySongMetadata) => {
        void playNext(payload);
    }, [playNext]);

    const handleAddToQueue = useCallback((payload: PlaySongMetadata) => {
        void addToQueue(payload);
    }, [addToQueue]);

    // The useSearchQuery hook handles debouncing internally.
    const handleQueryChange = useCallback((text: string) => {
        setLocalQuery(text);
    }, []);

    const handleClear = useCallback(() => setLocalQuery(''), []);
    const handleCancel = useCallback(() => setSearchFocus(false), [setSearchFocus]);
    const handleSubmit = useCallback(() => {
        Keyboard.dismiss();
    }, []);

    // Open: focus the input after interactions settle so the keyboard doesn't
    // jank the first frame (TextInput.focus is the cross-platform call that
    // autoFocus uses internally). Close: reset the query (same as the old
    // unmount) and blur the input.
    useEffect(() => {
        if (!searchFocus) {
            setLocalQuery('');
            inputRef.current?.blur();
            return;
        }
        const task = InteractionManager.runAfterInteractions(() => {
            inputRef.current?.focus();
        });
        return () => task.cancel();
    }, [searchFocus]);

    // Render the results/recent lists one tick after becoming visible so the
    // first frame is only the header + toggle. While hidden, only the cheap
    // shell below (header + toggle) renders.
    useEffect(() => {
        if (!searchFocus) {
            setContentReady(false);
            return;
        }
        const id = requestAnimationFrame(() => setContentReady(true));
        return () => cancelAnimationFrame(id);
    }, [searchFocus]);

    // Prefetch list-size artwork when results arrive so the first scroll does
    // not decode images on the fly. Fire and forget; errors ignored.
    useEffect(() => {
        const urls = results
            .map((item) => getListArtworkUrl(item.artwork))
            .filter((uri): uri is string => !!uri);
        if (urls.length > 0) {
            void ExpoImage.prefetch(urls, 'memory-disk').catch(() => { });
        }
    }, [results]);

    // ─── FlatList callbacks — all stable, zero inline arrows in JSX ───────────
    const keyExtractor = useCallback((item: CleanedSearchResult) => item.id, []);

    const getItemLayout = useCallback((_: any, index: number) => ({
        length: ITEM_HEIGHT,
        offset: ITEM_HEIGHT * index,
        index,
    }), []);

    const renderItem = useCallback(({ item }: ListRenderItemInfo<CleanedSearchResult>) => (
        <SongListCard
            song={item}
            onPress={() => handleSongPlay(item)}
            onPlayNext={handlePlayNext}
            onAddToQueue={handleAddToQueue}
        />
    ), [handleSongPlay, handlePlayNext, handleAddToQueue]);

    const renderRecentItem = useCallback(({ item }: ListRenderItemInfo<CleanedSearchResult>) => (
        <HistorySongCard
            song={item}
            onPress={() => handleSongPlay(item)}
            onRemove={() => removeSong(item.id)}
        />
    ), [handleSongPlay, removeSong]);

    return (
        <SafeAreaView className="flex-1 bg-background">
            {/* ── Search Header ──────────────────────────────────────────────── */}
            <View className="flex-row items-center gap-3">
                <View className="flex-1 flex-row items-center bg-[#282828] h-12 px-4 ">
                    <TouchableOpacity onPress={handleCancel} activeOpacity={0.7}>
                        <Icon as={ArrowLeft} color="#9ca3af" className='h-6 w-6' />
                    </TouchableOpacity>
                    <TextInput
                        ref={inputRef}
                        value={localQuery}
                        onChangeText={handleQueryChange}
                        placeholder="Search Songs..."
                        placeholderTextColor="#9ca3af"
                        className="flex-1 text-white text-md h-full px-2"
                        keyboardType="default"
                        returnKeyType="search"
                        autoCorrect={false}
                        autoCapitalize="none"
                        onSubmitEditing={handleSubmit}
                    />
                    {localQuery.length > 0 && (
                        <TouchableOpacity
                            onPress={handleClear}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                            <X size={16} color="#9ca3af" />
                        </TouchableOpacity>
                    )}
                </View>
            </View>

            {/* ── Search source toggle ───────────────────────────────────────── */}
            <View className="flex-row items-center justify-between px-4 py-2">
                <Text className="text-sm text-muted-foreground">YouTube Music</Text>
                <Switch
                    value={ytmEnabled}
                    onValueChange={setYtmEnabled}
                    trackColor={{ false: '#374151', true: '#fbbf24' }}
                    thumbColor={Platform.OS === 'ios' ? undefined : '#fff'}
                />
            </View>

            {/* ── Content ────────────────────────────────────────────────────── */}
            <View className="flex-1">
                {contentReady && (
                    <>
                {isLoading && results.length === 0 ? (
                    <View className="flex-1 items-center pt-20 px-6">
                        <ActivityIndicator size="large" color="#FFD54F" />
                        <Text className="mt-4 text-muted-foreground text-center">Scanning the internet for your next 3-day obsession...</Text>
                    </View>

                ) : error ? (
                    <View className="flex-1 items-center justify-center pt-10">
                        <Text className="text-destructive text-center mb-2">
                            Something broke. Probably not your fault. Probably.
                        </Text>
                        <Text className="text-muted-foreground text-center text-sm px-4">
                            {error instanceof Error ? error.message : 'An unknown error occurred'}
                        </Text>
                    </View>

                ) : results.length > 0 ? (
                    <FlatList<CleanedSearchResult>
                        data={results}
                        keyExtractor={keyExtractor}
                        renderItem={renderItem}
                        getItemLayout={getItemLayout}
                        showsVerticalScrollIndicator={false}
                        contentContainerStyle={styles.listContent}
                        keyboardDismissMode="on-drag"
                        keyboardShouldPersistTaps="handled"
                        initialNumToRender={25}
                        removeClippedSubviews={false}
                        overScrollMode="never"
                    />

                ) : localQuery.trim().length > 0 && !isLoading ? (
                    <View className="flex-1 items-center pt-20 px-6">
                        <Text className="text-lg font-medium text-foreground mb-2 text-center"> Your next 3-day obsession escaped our grasp.</Text>
                        <Text className="text-muted-foreground text-center">
                            We couldn't find anything for "{localQuery}".
                        </Text>
                    </View>

                ) : (
                    <>
                        {recentSongs.length > 0 ? (
                            <View className="flex-1 pt-4">
                                <View className="flex-row items-center justify-between mb-2 px-4">
                                    <Text className="text-lg font-display text-foreground">Recent songs</Text>
                                    <TouchableOpacity onPress={clearRecent} activeOpacity={0.7}>
                                        <Text className="text-sm text-primary font-heading">Clear all</Text>
                                    </TouchableOpacity>
                                </View>

                                <FlatList
                                    data={recentSongs}
                                    keyExtractor={keyExtractor}
                                    renderItem={renderRecentItem}
                                    showsVerticalScrollIndicator={false}
                                    initialNumToRender={20}
                                    removeClippedSubviews={false}
                                />
                            </View>
                        ) : (
                            <View className="flex-1 items-center justify-center px-6">
                                <View className="w-16 h-16 bg-[#282828] rounded-full items-center justify-center mb-4">
                                    <Icon as={Music} className="text-muted-foreground w-8 h-8" />
                                </View>
                                <Text className="text-lg font-medium text-foreground mb-2">No recent songs</Text>
                                <Text className="text-muted-foreground text-center text-sm">
                                    Songs you search and play will appear here.
                                </Text>
                            </View>
                        )}
                    </>
                )}
                    </>
                )}
            </View>
        </SafeAreaView>
    );
}