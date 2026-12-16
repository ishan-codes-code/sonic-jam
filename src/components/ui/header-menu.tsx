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

/**
 * Shared far-right header button for Home, Search and Library: a vertical
 * ellipsis opening a dropdown anchored to the button with Account and
 * Settings entries. Built on the styled dropdown-menu wrapper (which
 * renders through the app-wide PortalHost inside a full-screen overlay,
 * so an outside tap closes it).
 */
export function HeaderMenu() {
  const router = useRouter();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        accessibilityRole="button"
        accessibilityLabel="Open account and settings menu"
        // items-end puts the glyph's right edge on the trigger's right edge,
        // which every host header places at the shared 16px (px-4) content
        // margin — the ellipsis aligns with the Search input and Library
        // layout icons below instead of floating 9px inward. The 40px box
        // stays the touch target; hitSlop widens it past 44px.
        hitSlop={{ top: 4, bottom: 4, left: 8, right: 4 }}
        className="h-10 w-10 items-end justify-center rounded-full"
      >
        <Icon as={MoreVertical} size={22} className="text-foreground" />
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
