import React from 'react';
import { View, Text, Modal, ActivityIndicator, Pressable } from 'react-native';
import { AnimatedPressable } from '@/components/AnimatedPressable';
import { Playlist } from '../types';

interface SharePlaylistDialogProps {
  playlist: Playlist | null;
  onClose: () => void;
  onConfirm: () => void;
  isSharing: boolean;
}

export const SharePlaylistDialog = ({
  playlist,
  onClose,
  onConfirm,
  isSharing,
}: SharePlaylistDialogProps) => {
  return (
    <Modal
      visible={!!playlist}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable
        className="flex-1 bg-black/70 justify-center items-center px-8"
        onPress={onClose}
      >
        <Pressable
          className="bg-card border border-border rounded-3xl p-6 w-full"
          onPress={(e) => e.stopPropagation()}
        >
          <Text className="text-foreground text-xl font-display text-center">
            Share playlist
          </Text>
          <Text className="text-muted-foreground text-sm text-center mt-3 leading-relaxed">
            Make this playlist public and share it?
          </Text>

          <View className="flex-row gap-3 mt-6">
            <AnimatedPressable
              onPress={onClose}
              disabled={isSharing}
              scaleTo={0.97}
              feedback="snappy"
              className="flex-1 h-12 rounded-full bg-secondary items-center justify-center"
            >
              <Text className="text-secondary-foreground font-semibold">Cancel</Text>
            </AnimatedPressable>
            <AnimatedPressable
              onPress={onConfirm}
              disabled={isSharing}
              scaleTo={0.97}
              feedback="snappy"
              className="flex-1 h-12 rounded-full bg-foreground items-center justify-center"
            >
              {isSharing ? (
                <ActivityIndicator size="small" className="text-background" />
              ) : (
                <Text className="text-background font-semibold">Make public & share</Text>
              )}
            </AnimatedPressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
};
