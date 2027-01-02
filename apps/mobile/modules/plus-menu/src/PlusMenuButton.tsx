import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType } from 'react';
import { Platform, type ColorValue, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';

export type PlusMenuNativeChoice = {
  id: string;
  title: string;
  subtitle?: string;
  systemImage?: string;
  section?: string;
};

export type PlusMenuButtonProps = {
  choices: readonly PlusMenuNativeChoice[];
  /** The button's spoken name. */
  label: string;
  /** Words beside + when the accessory has room for them. */
  title?: string;
  tint?: ColorValue;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  onSelectChoice: (event: NativeSyntheticEvent<{ id: string }>) => void;
  onMenuOpenChange?: (event: NativeSyntheticEvent<{ open: boolean }>) => void;
};

// A JavaScript update that reaches a build made before this module existed
// finds no native view; the caller then draws its own column instead.
const nativeView: ComponentType<PlusMenuButtonProps> | null = Platform.OS === 'ios' && requireOptionalNativeModule('PlusMenu')
  ? requireNativeView<PlusMenuButtonProps>('PlusMenu')
  : null;

/** iPhone's + with the system menu, or null where this build has none. */
export const PlusMenuButton = nativeView;
