import { Tabs } from 'expo-router';
import type { BottomTabBarProps, BottomTabNavigationOptions } from '@react-navigation/bottom-tabs';
import { Easing, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import TabHeader from '@/features/home/components/TabHeader';

// Feed/Recents live in a bottom-tabs navigator so both screens stay mounted
// (scroll + state survive a switch) instead of the old Stack + replace,
// which remounted the feed on every tab change. TabHeader is the tab bar,
// pinned to the top; scenes pad below it (see home/index.tsx, recents.tsx).
// `backBehavior: 'firstRoute'` sends Android back on Recents to Feed.

type BottomTabSceneStyleInterpolator = NonNullable<BottomTabNavigationOptions['sceneStyleInterpolator']>;

// Short opacity-only fade (no slide): the switch should feel instant.
const TAB_FADE_SPEC = {
    animation: 'timing',
    config: { duration: 180, easing: Easing.bezier(0.16, 1, 0.3, 1) },
} as const;

const fadeSceneStyleInterpolator: BottomTabSceneStyleInterpolator = ({ current }) => ({
    sceneStyle: {
        opacity: current.progress.interpolate({
            inputRange: [-1, 0, 1],
            outputRange: [0, 1, 0],
            extrapolate: 'clamp',
        }),
    },
});

// ─── Top tab bar (TabHeader, visually unchanged) ──────────────────────────────

function HomeTopTabBar({ state, navigation }: BottomTabBarProps) {
    const activeRoute = state.routes[state.index]?.name;
    const value = activeRoute === 'recents' ? 'recents' : 'feed';

    const handleTabChange = (val: string) => {
        const routeName = val === 'recents' ? 'recents' : 'index';
        const route = state.routes.find((r) => r.name === routeName);
        if (!route) return;
        const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
        });
        if (activeRoute !== routeName && !event.defaultPrevented) {
            navigation.navigate(routeName);
        }
    };

    return (
        <View
            className="absolute top-0 left-0 right-0 z-10"
            pointerEvents="box-none"
        >
            <View className="px-4 pt-2">
                <TabHeader value={value} setValue={handleTabChange} />
            </View>
        </View>
    );
}

// ─── Layout ───────────────────────────────────────────────────────────────────

export default function HomeLayout() {
    return (
        <SafeAreaView className="flex-1 bg-background" edges={['top']}>
            <View className="flex-1">
                <Tabs
                    tabBar={(props) => <HomeTopTabBar {...props} />}
                    initialRouteName="index"
                    backBehavior="firstRoute"
                    screenOptions={{
                        headerShown: false,
                        lazy: true,
                        freezeOnBlur: false,
                        transitionSpec: TAB_FADE_SPEC,
                        sceneStyleInterpolator: fadeSceneStyleInterpolator,
                    }}
                >
                    <Tabs.Screen name="index" options={{ title: 'Feed' }} />
                    <Tabs.Screen name="recents" options={{ title: 'Recents' }} />
                </Tabs>
            </View>
        </SafeAreaView>
    );
}
