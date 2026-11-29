import { Redirect } from 'expo-router';
import { useAuthStore } from '@/features/auth/store/authStore';
import { AdminSongsScreen } from '@/features/server/screens/AdminSongsScreen';

/**
 * Admin-only route guard: a signed-in non-admin (including a missing role,
 * which always means non-admin) is bounced back to Settings. Other states
 * render the screen — AuthGuard owns unauthenticated routing, and the screen
 * itself reports a stale 403 (demoted mid-session) inline.
 *
 * A root-stack screen (not a tab): tab screens stay mounted, which would
 * keep a stale song list across visits — and tab-history back navigation
 * instead of Settings.
 */
export default function AdminSongsRoute() {
  const status = useAuthStore((s) => s.status);
  const role = useAuthStore((s) => s.user?.role);

  if (status === 'authenticated' && role !== 'admin') {
    return <Redirect href="/settings" />;
  }
  return <AdminSongsScreen />;
}
