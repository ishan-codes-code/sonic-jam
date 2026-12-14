import React from 'react';
import { useRouter } from 'expo-router';
import { MoreVertical, Settings, User } from 'lucide-react-native';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
 * Settings entries. Built on the styled dropdown-menu wrapper (which
 * renders through the app-wide PortalHost inside a full-screen overlay,
 * so an outside tap closes it).
 */
export function HeaderMenu({ from }: HeaderMenuProps) {
  const router = useRouter();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        accessibilityRole="button"
        accessibilityLabel="Open account and settings menu"
        className="h-10 w-10 items-center justify-center rounded-full"
      >
        <Icon as={MoreVertical} size={22} className="text-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6}>
        <DropdownMenuItem
          onPress={() =>
            router.push({ pathname: '/settings/account', params: { from } })
          }
        >
          <Icon as={User} size={17} className="text-foreground" />
          <Text className="text-sm font-heading-medium text-foreground">
            Account
          </Text>
        </DropdownMenuItem>
        <DropdownMenuItem
          onPress={() =>
            router.push({ pathname: '/settings', params: { from } })
          }
        >
          <Icon as={Settings} size={17} className="text-foreground" />
          <Text className="text-sm font-heading-medium text-foreground">
            Settings
          </Text>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
