import HistoryScreen from "@/features/history/screens/HistoryScreen";
import React from "react";
import { View } from "react-native";

export default function RecentsTab() {
    // pt-12 clears the top-pinned TabHeader tab bar (see home/_layout.tsx).
    // HistoryScreen itself is unchanged.
    return (
        <View className="flex-1 pt-12">
            <HistoryScreen />
        </View>
    );
}
