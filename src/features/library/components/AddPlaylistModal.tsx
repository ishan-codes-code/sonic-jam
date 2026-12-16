import React, { useState, useEffect } from 'react';
import { View, Switch, ActivityIndicator, Platform, KeyboardAvoidingView, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { Playlist } from '../types';
import {
  PLAYLIST_DESCRIPTION_MAX_LENGTH,
  PLAYLIST_NAME_MAX_LENGTH,
  getCharCounterText,
} from '../utils/playlistFormLimits';

interface AddPlaylistModalProps {
  visible: boolean;
  onCancel: () => void;
  /** Creates always land private — publishing is a separate share action. */
  onCreate?: (data: { name: string; description?: string }) => void;
  onUpdate?: (data: { name?: string; description?: string; isPublic?: boolean }) => void;
  isCreating?: boolean;
  isUpdating?: boolean;
  defaultName?: string;
  playlist?: Playlist | null;
}

export const AddPlaylistModal = ({
  visible,
  onCancel,
  onCreate,
  onUpdate,
  isCreating = false,
  isUpdating = false,
  defaultName = "My Playlist",
  playlist = null
}: AddPlaylistModalProps) => {
  const isEditMode = !!playlist;
  const isPending = isCreating || isUpdating;

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      if (playlist) {
        setName(playlist.name);
        setDescription(playlist.description ?? '');
        setIsPublic(playlist.isPublic);
      } else {
        setName(defaultName);
        setDescription('');
        setIsPublic(false);
      }
      setError(null);
    }
  }, [visible, playlist, defaultName]);

  const hasChanges = isEditMode
    ? name.trim() !== playlist.name ||
    description.trim() !== (playlist.description ?? '') ||
    isPublic !== playlist.isPublic
    : true;

  const handleSubmit = () => {
    if (!name.trim()) {
      setError('Playlist name is required');
      return;
    }

    if (isEditMode) {
      if (!hasChanges) {
        onCancel();
        return;
      }

      const updateData: { name?: string; description?: string; isPublic?: boolean } = {};
      const trimmedName = name.trim();
      const trimmedDesc = description.trim();
      const originalDesc = playlist.description ?? '';

      if (trimmedName !== playlist.name) {
        updateData.name = trimmedName;
      }
      if (trimmedDesc !== originalDesc) {
        updateData.description = trimmedDesc;
      }
      if (isPublic !== playlist.isPublic) {
        updateData.isPublic = isPublic;
      }

      if (onUpdate) {
        onUpdate(updateData);
      }
    } else {
      if (onCreate) {
        onCreate({
          name: name.trim(),
          description: description.trim() || undefined,
        });
      }
    }
  };

  // Same visual language as DeletePlaylistDialog: centered header, equal
  // footer buttons, card surface.
  const nameCounter = getCharCounterText(name.length, PLAYLIST_NAME_MAX_LENGTH);
  const descriptionCounter = getCharCounterText(
    description.length,
    PLAYLIST_DESCRIPTION_MAX_LENGTH,
  );
  // Both fields share border/radius/padding/focus; only the error state
  // differs (name is the only validated field).
  const fieldBorder = error ? 'border-destructive' : 'border-border/50 focus:border-amber-300';

  return (
    <AlertDialog open={visible} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent className="bg-card border-border max-w-[85%] rounded-2xl p-6 max-h-[92%]">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          className="w-full"
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <AlertDialogHeader className="items-center">
              <AlertDialogTitle className="text-xl font-display text-foreground text-center">
                {isEditMode ? 'Edit Playlist' : 'New Playlist'}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-muted-foreground font-heading text-sm text-center leading-relaxed mt-2">
                {isEditMode
                  ? 'Update your collection details.'
                  : 'Create a new collection for your favorite tracks.'}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <View className="gap-4 mt-6">
              <View className="gap-2">
                <View className="flex-row items-center justify-between">
                  <Text className="text-[10px] font-heading uppercase tracking-[2px] text-muted-foreground">Playlist Name</Text>
                  {nameCounter && (
                    <Text className="text-[10px] font-heading text-muted-foreground">{nameCounter}</Text>
                  )}
                </View>
                <Input
                  value={name}
                  onChangeText={(text) => {
                    setName(text);
                    if (text.trim()) setError(null);
                  }}
                  placeholder="My Awesome Playlist"
                  maxLength={PLAYLIST_NAME_MAX_LENGTH}
                  className={`h-12 rounded-xl px-4 ${fieldBorder}`}
                  autoFocus={!isEditMode}
                />
                {error && <Text className="text-destructive text-xs mt-1.5">{error}</Text>}
              </View>

              <View className="gap-2">
                <View className="flex-row items-center justify-between">
                  <Text className="text-[10px] font-heading uppercase tracking-[2px] text-muted-foreground">Description (Optional)</Text>
                  {descriptionCounter && (
                    <Text className="text-[10px] font-heading text-muted-foreground">{descriptionCounter}</Text>
                  )}
                </View>
                <Input
                  value={description}
                  onChangeText={setDescription}
                  placeholder="What's this playlist about?"
                  multiline
                  maxLength={PLAYLIST_DESCRIPTION_MAX_LENGTH}
                  className={`min-h-[96px] max-h-[160px] py-3 h-auto rounded-xl px-4 ${fieldBorder}`}
                  textAlignVertical="top"
                />
              </View>

              {isEditMode && !playlist.isSystem && (
                <View className="flex-row items-center gap-3 bg-accent/30 p-4 rounded-xl border border-border/50">
                  <View className="bg-amber-500/20 p-2 rounded-lg">
                    <Ionicons name="globe-outline" size={18} color="#fbbf24" />
                  </View>
                  <View className="flex-1">
                    <Text className="text-foreground text-sm font-sans-bold">Public link</Text>
                    <Text className="text-muted-foreground text-[10px] font-sans mt-0.5">Anyone with the link can view and save a copy</Text>
                  </View>
                  <Switch
                    value={isPublic}
                    onValueChange={setIsPublic}
                    trackColor={{ false: '#374151', true: '#fbbf24' }}
                    thumbColor={Platform.OS === 'ios' ? undefined : '#fff'}
                  />
                </View>
              )}
            </View>

            <AlertDialogFooter className="mt-8 gap-3 flex-row items-center justify-between">
              <AlertDialogCancel asChild disabled={isPending}>
                <Button
                  variant="outline"
                  className="flex-1 h-12 rounded-xl border-border/20"
                >
                  <Text className="text-foreground font-sans-bold text-sm">Cancel</Text>
                </Button>
              </AlertDialogCancel>
              <Button
                onPress={handleSubmit}
                disabled={isPending || !name.trim() || (isEditMode && !hasChanges)}
                className="flex-1 h-12 rounded-xl bg-amber-500 shadow-lg shadow-amber-500/20"
              >
                {isPending ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text className="text-white font-sans-bold text-sm">
                    {isEditMode ? 'Save' : 'Create'}
                  </Text>
                )}
              </Button>
            </AlertDialogFooter>
          </ScrollView>
        </KeyboardAvoidingView>
      </AlertDialogContent>
    </AlertDialog>
  );
};
