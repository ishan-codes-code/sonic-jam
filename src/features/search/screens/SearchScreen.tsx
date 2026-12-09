import React from 'react';
import { View, Pressable, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Search, User } from 'lucide-react-native';
import { Text } from '@/components/ui/text';
import { SearchScreenState } from '../types';
import ExploreGenres from '../components/ExploreGenres';
import { ProfileAvatar } from '@/features/profile/components';


function SearchScreen({ searchFocus, setSearchFocus }: SearchScreenState) {
    return (
        <SafeAreaView className="flex-1 bg-background">
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
                {/* Header Top Row */}
                <View className="px-4 pt-2 pb-6 flex-row items-center justify-between">
                    <View className="flex-row items-center gap-2">
                        <ProfileAvatar size={36} />

                        <Text variant="h1" className="text-2xl font-display text-foreground">Search</Text>
                    </View>
                </View>

                {/* Fake Search Bar Button */}
                <View className="px-4 pb-6">
                    <Pressable
                        onPress={() => setSearchFocus(true)}
                        accessibilityRole="search"
                        accessibilityLabel="Search songs"
                        className="flex-row items-center bg-white rounded-md h-14 px-4 shadow-sm"
                        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
                    >
                        <Search size={24} color="#18181b" strokeWidth={2.5} className="mr-3" />
                        <Text className="text-[#18181b] text-[17px] font-semibold font-sans">
                            What do you want to listen to?
                        </Text>
                    </Pressable>
                </View>


                {/* Dynamic Genre Grid */}
                <ExploreGenres />

            </ScrollView>
        </SafeAreaView>
    );
}

// setSearchFocus is a stable setState fn; searchFocus flips when the overlay
// shows/hides but this screen never reads it, so ignore it to keep the
// genre grid from re-rendering.
export default React.memo(SearchScreen, (prev, next) => prev.setSearchFocus === next.setSearchFocus);
