import { Stack } from "expo-router";


export default function SearchLayout() {

    return (
        <Stack
            screenOptions={{
                headerShown: false,
                animation: 'fade',
                animationDuration: 200,
            }}
        >
            <Stack.Screen name="index" />
            <Stack.Screen name="[genre]" options={{ animation: 'slide_from_right' }} />
        </Stack>
    );
}