import React, { useCallback, useRef, useState } from 'react';
import { BackHandler, ScrollView, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { ArrowLeft, Database, Music, Server, User as UserIcon, Users } from 'lucide-react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { resolveSettingsBackHref } from '@/lib/settingsBack';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { apiClient } from '@/api/apiClient';
import { useAuthStore } from '@/features/auth/store/authStore';
import {
  getAdminUsers,
  getSessionGeneration,
  isAdmin,
  pendingAdminUserCount,
  useServerStore,
} from '@/features/server';
import { SettingsRow } from '../components/SettingsRow';

export function SettingsScreen() {
  const router = useRouter();
  const serverUrl = useServerStore((s) => s.serverUrl);
  const user = useAuthStore((s) => s.user);
  const appVersion = Constants.expoConfig?.version ?? '0.0.0';
  // Pending-approval badge for the Users row: a count when above 0, null
  // otherwise (including every load failure — failures hide the badge
  // silently and never block Settings or toast).
  const [pendingCount, setPendingCount] = useState<number | null>(null);

  // Back returns to the tab this screen was opened from (the header menu
  // passes it as `from`). Plain router.back() cannot do this: the (tabs)
  // navigator's default backBehavior ('initialRoute') lands on Home. See
  // lib/settingsBack. Hardware back shares the handler (mirrors
  // CollectionScreen).
  const { from } = useLocalSearchParams<{ from: string }>();
  const goBack = useCallback(() => {
    router.navigate(resolveSettingsBackHref(from));
  }, [from, router]);
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        goBackRef.current();
        return true;
      });
      return () => subscription.remove();
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const focusGeneration = getSessionGeneration();
      const focusServerUrl = useServerStore.getState().serverUrl;
      const isFresh = () =>
        active &&
        getSessionGeneration() === focusGeneration &&
        useServerStore.getState().serverUrl === focusServerUrl;
      void (async () => {
        // Quiet role sync: a promotion/demotion updates the admin rows below
        // without a restart. refreshUser never logs out and never applies a
        // stale response, so this is safe to run on every focus.
        if (useAuthStore.getState().status === 'authenticated') {
          await useAuthStore.getState().refreshUser();
        }
        if (!isFresh()) return;
        if (!isAdmin(useAuthStore.getState().user)) {
          setPendingCount(null);
          return;
        }
        const result = await getAdminUsers(apiClient);
        if (!isFresh()) return;
        if (!result.ok) {
          setPendingCount(null);
          return;
        }
        const count = pendingAdminUserCount(result.users);
        setPendingCount(count > 0 ? count : null);
      })();
      return () => {
        active = false;
      };
    }, []),
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* Header */}
      <View className="flex-row items-center gap-4 px-5 pb-6 pt-3">
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Go back"
          activeOpacity={0.8}
          onPress={goBack}
          className="h-11 w-11 items-center justify-center rounded-xl border border-white/5 bg-card"
        >
          <Icon as={ArrowLeft} size={24} className="text-foreground" />
        </TouchableOpacity>
        <Text className="text-xl font-display text-foreground">Settings</Text>
      </View>

      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 24,
          paddingBottom: 110,
        }}
        showsVerticalScrollIndicator={false}
      >
        <Text className="mb-3 w-full text-[10px] font-heading-medium uppercase text-muted-foreground">
          General
        </Text>

        <SettingsRow
          icon={UserIcon}
          label="Account & Profile"
          description="Account details & sign out"
          onPress={() => router.push({ pathname: '/settings/account', params: { from: 'settings' } })}
        />

        <SettingsRow
          icon={Server}
          tone="amber"
          label="Server Management"
          description={serverUrl ?? 'Configure your server'}
          onPress={() => router.push({ pathname: '/settings/server', params: { from: 'settings' } })}
        />

        {isAdmin(user) ? (
          <SettingsRow
            icon={Database}
            label="Storage"
            description="Storage mode & credentials"
            onPress={() => router.push('/admin-storage')}
          />
        ) : null}

        {isAdmin(user) ? (
          <SettingsRow
            icon={Music}
            label="Manage Songs"
            description="Song files using storage"
            onPress={() => router.push('/admin-songs')}
          />
        ) : null}

        {isAdmin(user) ? (
          <SettingsRow
            icon={Users}
            label="Users"
            description="Approve members & manage admins"
            badge={pendingCount}
            onPress={() => router.push('/admin-users')}
          />
        ) : null}

        {/* Version */}
        <Text className="mt-10 text-center text-[10px] font-bold uppercase tracking-[3px] text-muted">
          SONIC v{appVersion}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
