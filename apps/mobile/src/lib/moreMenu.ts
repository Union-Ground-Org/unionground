import type { Ionicons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import { ActionSheetIOS, Alert, Platform, type AlertButton } from 'react-native';

import type { NativeUiText } from './nativeUiCopy';

// REQ-UNIONGROUND-PHONE-CONVERSATION-MUSE-LOOK-20261209 (#13576):
// what a pushed screen's More circle holds, shown as the platform's own
// menu (an action sheet on iPhone, a dialog on Android). Each choice keeps
// the step it had before it moved into More.
export type MoreChoice = { label: string; destructive?: boolean; run: () => void; /** Drawn where the choice is a row of the app's own sheet. */ icon?: ComponentProps<typeof Ionicons>['name'] };

export function openMoreMenu(t: NativeUiText, choices: readonly MoreChoice[]): void {
  if (!choices.length) return;
  if (Platform.OS === 'ios') {
    const destructive = choices.findIndex((choice) => choice.destructive);
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...choices.map((choice) => choice.label), t('Cancel')],
      cancelButtonIndex: choices.length,
      ...(destructive >= 0 ? { destructiveButtonIndex: destructive } : {}),
    }, (index) => choices[index]?.run());
    return;
  }
  const buttons: AlertButton[] = choices.map((choice) => ({ text: choice.label, style: choice.destructive ? 'destructive' : 'default', onPress: choice.run }));
  buttons.push({ text: t('Cancel'), style: 'cancel' });
  Alert.alert(t('More'), undefined, buttons);
}
