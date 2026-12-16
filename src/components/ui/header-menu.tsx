import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { LogOut, MoreVertical, Settings, User } from 'lucide-react-native';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useAuth } from '@/features/auth';

/**
 * Shared far-right header button for Home, Search and Library: a vertical
 * ellipsis opening a dropdown anchored to the button with Account,
 * Settings and Sign out entries. Built on the styled dropdown-menu
 * wrapper (which renders through the app-wide PortalHost inside a
 * full-screen overlay, so an outside tap closes it). Sign out asks for
 * confirmation first, mirroring ProfileScreen.
 */
export function HeaderMenu() {
  const router = useRouter();
  const { logout } = useAuth();
  const [signOutOpen, setSignOutOpen] = useState(false);

  // The item press closes the dropdown (closeOnPress); the dialog opens
  // in its place.
  const handleSignOutPress = useCallback(() => {
    setSignOutOpen(true);
  }, []);

  const handleSignOut = useCallback(() => {
    setSignOutOpen(false);
    void logout();
  }, [logout]);

  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger
        accessibilityRole="button"
        accessibilityLabel="Open account and settings menu"
        // Every host header places the trigger's right edge on the shared
        // 16px (px-4) content margin. The visible dots are the centre of
        // the 22px glyph box, so items-end alone still leaves them 11px
        // inside that line — the wrapper's -11px right margin pulls the
        // box half its width past the trigger edge and lands the dots
        // column on the line (the Search input's right edge, the Library
        // layout icons' edge) on Home, Search and Library alike. The
        // margin rides on a plain View, not the icon's style (which
        // passes through NativeWind cssInterop). The 40px trigger box —
        // dropdown anchor and touch target, widened by hitSlop — does
        // not move.
        hitSlop={{ top: 4, bottom: 4, left: 8, right: 4 }}
        className="h-10 w-10 items-end justify-center rounded-full"
      >
        <View className="-mr-[11px]">
          <Icon as={MoreVertical} size={22} className="text-foreground" />
        </View>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6}>
        <DropdownMenuItem
          onPress={() =>
            router.push('/settings/account')
          }
        >
          <Icon as={User} size={17} className="text-foreground" />
          <Text className="text-sm font-heading-medium text-foreground">
            Account
          </Text>
        </DropdownMenuItem>
        <DropdownMenuItem
          onPress={() =>
            router.push('/settings')
          }
        >
          <Icon as={Settings} size={17} className="text-foreground" />
          <Text className="text-sm font-heading-medium text-foreground">
            Settings
          </Text>
        </DropdownMenuItem>
        <DropdownMenuItem onPress={handleSignOutPress}>
          <Icon as={LogOut} size={17} className="text-red-500" />
          <Text className="text-sm font-heading-medium text-red-500">
            Sign out
          </Text>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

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
    </>
  );
}
