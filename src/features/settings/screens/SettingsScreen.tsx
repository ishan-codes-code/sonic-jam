import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, ScrollView, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import {
  ArrowLeft,
  Code,
  Database,
  HardDrive,
  Info,
  Music,
  Server,
  Trash2,
  Users,
} from 'lucide-react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  parseSettingsOriginTab,
  resolveSettingsBackHref,
} from '@/lib/settingsBack';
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
import { usePlayer } from '@/features/playback/hooks/usePlayer';
import { usePlaybackStore } from '@/features/playback/store/usePlaybackStore';
import {
  getStoredCacheSizeBytes,
  setStoredCacheSizeBytes,
} from '@/features/playback/services/cacheSizeStorage';
import {
  DEFAULT_CACHE_SIZE_BYTES,
  formatCacheSize,
  type CacheSizeBytes,
} from '@/features/playback/utils/cacheSize';
import { useToast } from '@/features/Toast/hooks/useToast';
import { useBottomSheet } from '@/features/drawer';
import TrackPlayer, { RepeatMode } from '@rntp/player';
import { SettingsRow } from '../components/SettingsRow';
import { SettingsSection } from '../components/SettingsSection';
import { CacheSizePicker } from '../components/CacheSizePicker';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

export function SettingsScreen() {
  const router = useRouter();
  const serverUrl = useServerStore((s) => s.serverUrl);
  const user = useAuthStore((s) => s.user);
  const appVersion = Constants.expoConfig?.version ?? '0.0.0';
  const { stop } = usePlayer();
  const toast = useToast();
  const { open, close } = useBottomSheet();
  // Pending-approval badge for the Users row: a count when above 0, null
  // otherwise (including every load failure — failures hide the badge
  // silently and never block Settings or toast).
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [cacheSize, setCacheSize] = useState<CacheSizeBytes>(
    DEFAULT_CACHE_SIZE_BYTES,
  );
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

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
  // This screen's origin tab, handed down to child screens (Server, Meet
  // the dev) so their Back restores it as this screen's `from` instead of
  // dropping it (see lib/settingsBack).
  const originTab = parseSettingsOriginTab(from) ?? 'home';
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

  useEffect(() => {
    void getStoredCacheSizeBytes().then(setCacheSize);
  }, []);

  // stop() resets the UI repeat mode to off; the native player's mode is
  // the truth, so mirror it back into the store (same mapping
  // PlaybackSync uses).
  const syncRepeatModeFromNative = useCallback(async () => {
    try {
      const nativeMode = await TrackPlayer.getRepeatMode();
      usePlaybackStore.getState().setRepeatMode(
        nativeMode === RepeatMode.One
          ? 'track'
          : nativeMode === RepeatMode.All
            ? 'queue'
            : 'off',
      );
    } catch {
      // No live native player to mirror; stop() already reset the UI to off.
    }
  }, []);

  // Selecting a size only saves the per-device preference; the native
  // player is not rebuilt here. @rntp/player 5.13 (Android) builds its
  // SimpleCache once in the playback service's onCreate from the stored
  // PlayerConfig, and destroy() + setupPlayer() does not guarantee the
  // service (or its old cache size) is replaced in-process, so the toast
  // says the size applies after the app is fully closed instead of
  // claiming it applied live. playerSetup reads the saved size on the
  // next cold setup.
  const handleSelectCacheSize = useCallback(
    async (next: CacheSizeBytes) => {
      close();
      if (next === cacheSize) return;
      try {
        await setStoredCacheSizeBytes(next);
      } catch {
        toast.error('Could not save cache size');
        return;
      }
      setCacheSize(next);
      toast.show(
        'Cache size saved. Applies after the app is fully closed.',
        'info',
      );
    },
    [cacheSize, close, toast],
  );

  const openCacheSizePicker = useCallback(() => {
    open(
      <CacheSizePicker
        value={cacheSize}
        onSelect={(bytes) => {
          void handleSelectCacheSize(bytes);
        }}
      />,
    );
  }, [open, cacheSize, handleSelectCacheSize]);

  const handleClearCache = useCallback(() => {
    setClearConfirmOpen(false);
    // Native clearCache deletes every cache key on a background thread with
    // no player coordination, so clearing under a live reader can break
    // the current song. Owner-approved flow: full stop() reset first
    // (stops playback, clears the queue), then clear.
    stop();
    TrackPlayer.clearCache();
    void syncRepeatModeFromNative();
    toast.success('Cache cleared');
  }, [stop, syncRepeatModeFromNative, toast]);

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
        <SettingsSection label="Playback">
          <SettingsRow
            icon={HardDrive}
            label="Cache size"
            description={formatCacheSize(cacheSize)}
            onPress={openCacheSizePicker}
          />
          <SettingsRow
            icon={Trash2}
            label="Clear cache"
            showChevron={false}
            onPress={() => setClearConfirmOpen(true)}
          />
        </SettingsSection>

        <SettingsSection label="Server">
          <SettingsRow
            icon={Server}
            tone="amber"
            label="Server Management"
            description={serverUrl ?? 'Configure your server'}
            onPress={() =>
              router.push({
                pathname: '/settings/server',
                params: { from: originTab },
              })
            }
          />
        </SettingsSection>

        {isAdmin(user) ? (
          <SettingsSection label="Admin">
            <SettingsRow
              icon={Database}
              label="Storage"
              description="Storage mode & credentials"
              onPress={() => router.push('/admin-storage')}
            />
            <SettingsRow
              icon={Music}
              label="Manage Songs"
              description="Song files using storage"
              onPress={() => router.push('/admin-songs')}
            />
            <SettingsRow
              icon={Users}
              label="Users"
              description="Approve members & manage admins"
              badge={pendingCount}
              onPress={() => router.push('/admin-users')}
            />
          </SettingsSection>
        ) : null}

        <SettingsSection label="About">
          <SettingsRow
            icon={Code}
            label="Meet the dev"
            description="Built with love & too much coffee"
            onPress={() =>
              router.push({
                pathname: '/about/developers',
                params: { from: originTab },
              })
            }
          />
          <SettingsRow
            icon={Info}
            label="App version"
            description={`v${appVersion}`}
          />
        </SettingsSection>
      </ScrollView>

      {/* Clear-cache confirmation */}
      <ConfirmDialog
        open={clearConfirmOpen}
        title="Clear cache"
        description="This stops playback and clears the queue, then deletes the cached audio."
        confirmLabel="Clear cache"
        destructive
        onOpenChange={(dialogOpen) => {
          if (!dialogOpen) setClearConfirmOpen(false);
        }}
        onConfirm={handleClearCache}
      />
    </SafeAreaView>
  );
}
