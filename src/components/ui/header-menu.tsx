import React from 'react';
import { useRouter } from 'expo-router';
import { MoreVertical, Settings, User } from 'lucide-react-native';
import * as DropdownMenuPrimitive from '@rn-primitives/dropdown-menu';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';

/** Tab the menu was opened from; carried as the `from` param so Back
 *  from Account/Settings returns to this tab (see lib/settingsBack). */
export type HeaderMenuOrigin = 'home' | 'search' | 'library';

interface HeaderMenuProps {
  from: HeaderMenuOrigin;
}

/**
 * Shared far-right header button for Home, Search and Library: a vertical
 * ellipsis opening a dropdown anchored to the button with Account and
 * Settings entries. Rendered through the app-wide PortalHost (already
 * mounted in the root layout).
 */
export function HeaderMenu({ from }: HeaderMenuProps) {
  const router = useRouter();

  return (
    <DropdownMenuPrimitive.Root>
      <DropdownMenuPrimitive.Trigger
        accessibilityRole="button"
        accessibilityLabel="Open account and settings menu"
        className="h-10 w-10 items-center justify-center rounded-full"
      >
        <Icon as={MoreVertical} size={22} className="text-foreground" />
      </DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-44 rounded-2xl border border-border bg-card p-1.5 shadow-lg shadow-black/50"
        >
          <DropdownMenuPrimitive.Item
            className="flex-row items-center gap-3 rounded-xl px-3 py-2.5 active:bg-white/5"
            onPress={() =>
              router.push({ pathname: '/settings/account', params: { from } })
            }
          >
            <Icon as={User} size={17} className="text-foreground" />
            <Text className="text-sm font-heading-medium text-foreground">
              Account
            </Text>
          </DropdownMenuPrimitive.Item>
          <DropdownMenuPrimitive.Item
            className="flex-row items-center gap-3 rounded-xl px-3 py-2.5 active:bg-white/5"
            onPress={() =>
              router.push({ pathname: '/settings', params: { from } })
            }
          >
            <Icon as={Settings} size={17} className="text-foreground" />
            <Text className="text-sm font-heading-medium text-foreground">
              Settings
            </Text>
          </DropdownMenuPrimitive.Item>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}
