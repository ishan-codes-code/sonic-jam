import { create } from "zustand";
import React from "react";

interface DrawerState {
  isOpen: boolean;
  content: React.ReactNode | null;
  snapPoint: string | number | (string | number)[] | undefined;
  open: (content: React.ReactNode, snapPoint?: string | number | (string | number)[]) => void;
  close: () => void;
  /**
   * Close only if `content` is still the displayed content (reference
   * equality). For async completions (e.g. FixSongDrawer POST success) that
   * must not dismiss replacement content the user navigated to meanwhile.
   */
  closeIfContent: (content: React.ReactNode) => void;
}

let closeTimer: ReturnType<typeof setTimeout> | null = null;

export const useDrawerStore = create<DrawerState>((set, get) => ({
  isOpen: false,
  content: null,
  snapPoint: undefined,
  open: (content, snapPoint) => {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    set({ isOpen: true, content, snapPoint });
  },
  close: () => {
    if (closeTimer) {
      clearTimeout(closeTimer);
    }
    set({ isOpen: false });
    closeTimer = setTimeout(() => {
      set({ content: null, snapPoint: undefined });
      closeTimer = null;
    }, 350);
  },
  closeIfContent: (content) => {
    if (get().content === content) {
      get().close();
    }
  },
}));
