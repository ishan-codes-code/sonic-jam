import { toastImperative } from "@/features/Toast/utils/toastSingleton";
import { Share } from "react-native";
import {
  buildPlaylistShareUrl,
  isValidPlaylistShareId,
} from "./playlistShareLink";

/**
 * Share a published playlist link via the native share sheet.
 *
 * Takes the playlist's `shareId` (from the playlist object or the publish
 * PATCH response — never the backend UUID):
 *   {SHARE_LINK_BASE}/p/<shareId>
 */
export async function sharePlaylist({
  shareId,
  name,
}: {
  shareId: string;
  name: string;
}) {
  if (!isValidPlaylistShareId(shareId)) {
    toastImperative.show({
      type: "error",
      text1: "Invalid playlist link",
      visibilityTime: 4000,
    });
    return;
  }
  try {
    const url = buildPlaylistShareUrl(shareId);
    await Share.share({
      title: "Sonic",
      message: `Check out ${name} on Sonic 🎵\n${url}`,
      url, // mainly for iOS
    });
  } catch {
    toastImperative.show({
      type: "error",
      text1: "Something went wrong",
      visibilityTime: 4000,
    });
  }
}
