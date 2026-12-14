import React, { useCallback, useRef, useState } from 'react';
import { ScrollView, View, TouchableOpacity, BackHandler } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LogOut, ArrowLeft } from 'lucide-react-native';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { resolveSettingsBackHref } from '@/lib/settingsBack';
import { Icon } from '@/components/ui/icon';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import AnimatedPressable from '@/components/AnimatedPressable';

export function ProfileScreen() {
  const { user, logout } = useAuth();
  const [signOutOpen, setSignOutOpen] = useState(false);

  const router = useRouter();

  // Back returns to wherever Account was opened from: the header menu
  // passes the origin tab as `from`, Settings passes 'settings'. Plain
  // router.back() lands on Home under the (tabs) default backBehavior.
  // See lib/settingsBack. Hardware back shares the handler.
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

  const initial = (user?.name?.trim().charAt(0) || '?').toUpperCase();

  const handleSignOut = useCallback(() => {
    setSignOutOpen(false);
    void logout();
  }, [logout]);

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
        <Text className="text-xl font-display text-foreground">Account</Text>
      </View>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 110, alignItems: 'center' }}
        showsVerticalScrollIndicator={false}
      >
        {/* Avatar initial */}
        <View className="mb-[18px] h-[120px] w-[120px] items-center justify-center rounded-full border border-muted bg-accent/20">
          <Text className="text-[44px] font-display text-amber-300">{initial}</Text>
        </View>

        {/* User info */}
        <Text className="mb-1 text-center text-[22px] font-display  text-foreground">
          {user?.name || 'Sonic User'}
        </Text>
        <Text className="mb-10 font-heading text-center text-[13px] text-muted-foreground">
          {user?.email || 'user@sonicjam.io'}
        </Text>

        {/* Sign out (confirmation first) */}
        <AnimatedPressable
          onPress={() => setSignOutOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          className="flex-row items-center gap-2.5"
          feedback="timing"
          pressedOpacity={0.75}
          scaleTo={0.98}
        >
          <Icon as={LogOut} className='text-red-600' size={16} strokeWidth={2} />
          <Text className="text-[14px] font-bold text-red-600">
            Sign Out
          </Text>
        </AnimatedPressable>
      </ScrollView>

      <ConfirmDialog
        open={signOutOpen}
        title="Sign out"
        description="You'll be signed out on this device and need to sign in again."
        confirmLabel="Sign out"
        destructive
        onOpenChange={(dialogOpen) => {
          if (!dialogOpen) setSignOutOpen(false);
        }}
        onConfirm={handleSignOut}
      />
    </SafeAreaView>
  );
}
