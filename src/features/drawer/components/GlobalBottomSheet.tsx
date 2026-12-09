import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { BackHandler, Dimensions } from 'react-native';
import BottomSheet, { BottomSheetView, BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import { useDrawerStore } from '../store/drawerStore';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

const BottomSheetWithLayout = BottomSheet as unknown as React.ComponentType<
  React.ComponentProps<typeof BottomSheet> & { onLayout?: () => void }
>;

// Constant gorhom props hoisted so every prop is referentially stable across
// renders (the store clearing `content` after close still re-renders, but
// gorhom no longer sees new config objects).
const SHEET_CONTAINER_STYLE = { zIndex: 9999, elevation: 9999 };
const SHEET_BACKGROUND_STYLE = { backgroundColor: "#0a0a0a" };
const SHEET_HANDLE_STYLE = { backgroundColor: "#a1a1aa" };
const SHEET_ANIMATION_CONFIGS = {
  damping: 32,
  stiffness: 300,
  mass: 0.5,
  overshootClamping: true,
  restDisplacementThreshold: 0.01,
  restSpeedThreshold: 0.01,
} as unknown as React.ComponentProps<typeof BottomSheet>['animationConfigs'];

export const GlobalBottomSheet = () => {
  const sheetRef = useRef<BottomSheet>(null);
  const isMounted = useRef(false);
  const content = useDrawerStore((s) => s.content);
  const snapPoint = useDrawerStore((s) => s.snapPoint);
  const close = useDrawerStore((s) => s.close);
  const isOpen = useDrawerStore((s) => s.isOpen);

  useEffect(() => {
    if (!isMounted.current) {
      isMounted.current = true;
      return;
    }

    if (isOpen) {
      sheetRef.current?.snapToIndex(0);
    } else {
      sheetRef.current?.close();
    }
  }, [isOpen, snapPoint]);

  // Handle hardware back button
  useEffect(() => {
    const onBackPress = () => {
      if (isOpen) {
        close();
        return true;
      }
      return false;
    };

    const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => subscription.remove();
  }, [isOpen, close]);

  const renderBackdrop = useCallback(
    (props: any) => (
      <BottomSheetBackdrop
        {...props}
        disappearsOnIndex={-1}
        appearsOnIndex={0}
        opacity={0.6}
        pressBehavior="close"
      />
    ),
    []
  );

  const handleSheetChange = useCallback((index: number) => {
    if (index === -1) {
      close();
    }
  }, [close]);

  const handleLayout = useCallback(() => {
    isMounted.current = true;
  }, []);

  const snapPoints = useMemo(
    () => (snapPoint !== undefined ? (Array.isArray(snapPoint) ? snapPoint : [snapPoint]) : undefined),
    [snapPoint],
  );

  return (
    <BottomSheetWithLayout
      ref={sheetRef}
      index={-1}
      onLayout={handleLayout}
      containerStyle={SHEET_CONTAINER_STYLE}
      snapPoints={snapPoints}
      enableDynamicSizing={snapPoint === undefined}
      maxDynamicContentSize={SCREEN_HEIGHT * 0.9}
      enablePanDownToClose
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      backgroundStyle={SHEET_BACKGROUND_STYLE}
      handleIndicatorStyle={SHEET_HANDLE_STYLE}
      backdropComponent={renderBackdrop}
      animationConfigs={SHEET_ANIMATION_CONFIGS}
      onChange={handleSheetChange}
    >
      {snapPoint === undefined ? (
        <BottomSheetView>
          {content}
        </BottomSheetView>
      ) : (
        content
      )}
    </BottomSheetWithLayout>
  );
};
