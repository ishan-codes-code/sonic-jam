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
import { usePlayer } from '@/features/playback/hooks/usePlayer';
import { usePlaybackStore } from '@/features/playback/store/usePlaybackStore';
import { recreatePlayer } from '@/features/playback/services/playerSetup';
import {
  getStoredCacheSizeBytes,
  setStoredCacheSizeBytes,
} from '@/features/playback/services/cacheSizeStorage';
import {
  DEFAULT_CACHE_SIZE_BYTES,
  cacheSizeApplyAction,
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
  // Picked size awaiting the stop-playback confirmation (null = no dialog).
  const [pendingCacheSize, setPendingCacheSize] =
    useState<CacheSizeBytes | null>(null);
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

  // stop() resets the UI repeat mode to off; after a recreate the native
  // player's mode is the truth, so mirror it back into the store (same
  // mapping PlaybackSync uses).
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

  // Applies a picked size through the full stop() session reset, then
  // recreatePlayer() (which re-reads the persisted size). Native note:
  // @rntp/player 5.13 (Android) builds its SimpleCache once in the playback
  // service's onCreate from the stored PlayerConfig, and destroy() only
  // releases the controller — the service, with its old cache size, may
  // survive the recreate in the same process. A new size is therefore not
  // guaranteed live until the app is fully closed, and the toast says so
  // instead of claiming it applied.
  const applyCacheSize = useCallback(
    async (next: CacheSizeBytes) => {
      await setStoredCacheSizeBytes(next);
      setCacheSize(next);
      stop();
      await recreatePlayer();
      await syncRepeatModeFromNative();
      toast.show(
        'Cache size saved. Applies after the app is fully closed.',
        'info',
      );
    },
    [stop, syncRepeatModeFromNative, toast],
  );

  const handleSelectCacheSize = useCallback(
    async (next: CacheSizeBytes) => {
      close();
      if (next === cacheSize) return;
      let queueLength = 0;
      try {
        queueLength = (await TrackPlayer.getQueue()).length;
      } catch {
        queueLength = 0;
      }
      const playback = usePlaybackStore.getState();
      const isLoading =
        playback.status === 'loading' || playback.pendingJobId !== null;
      if (cacheSizeApplyAction({ queueLength, isLoading }) === 'confirm') {
        setPendingCacheSize(next);
        return;
      }
      await applyCacheSize(next);
    },
    [cacheSize, close, applyCacheSize],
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

  const handleConfirmCacheSize = useCallback(() => {
    const next = pendingCacheSize;
    setPendingCacheSize(null);
    if (next) {
      void applyCacheSize(next);
    }
  }, [pendingCacheSize, applyCacheSize]);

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
                params: { from: 'settings' },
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
                params: { from: 'settings' },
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

      {/* Cache-size change confirmation (only when playback is active) */}
      <ConfirmDialog
        open={pendingCacheSize !== null}
        title="Change cache size"
        description="This stops playback and clears the queue."
        confirmLabel="Change"
        onOpenChange={(dialogOpen) => {
          if (!dialogOpen) setPendingCacheSize(null);
        }}
        onConfirm={handleConfirmCacheSize}
      />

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
