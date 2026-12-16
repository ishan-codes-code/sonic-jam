import { playlistSystemRedirect } from '@/features/library/utils/playlistShareLink';

/**
 * Map playlist system links onto the shared-preview route: sonic://
 * custom-scheme links (`sonic://playlist/<id>`) and bare /playlist/<id>
 * paths redirect to /p/<id>. Every other path passes through unchanged —
 * https /p/ links already route directly via the intent filter. Never
 * throws (errors here may crash the app — see the expo-router
 * `redirectSystemPath` contract).
 */
export function redirectSystemPath({
  path,
}: {
  path: string;
  initial: boolean;
}): string {
  try {
    return playlistSystemRedirect(path) ?? path;
  } catch {
    return path;
  }
}
