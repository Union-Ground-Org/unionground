import { useNativeUi } from "../lib/useNativeUi";
import { useState, useSyncExternalStore } from 'react';

import { useHomeWidgetScope } from '../components/HomeWidgetGate';
import { Body, Card, Heading, Notice } from '../components/ui';
import { HomeAccountButton as Button } from './HomeAccountButton';
import type { NativeUiKey } from '../lib/nativeUiCopy';
import { homeWidgets, homeWidgetsAvailable, readHomeWidgetSnapshot } from '../services/homeWidgets';
import { HomeWidgetError, type HomeWidgetScope } from '../services/homeWidgetSnapshot';
import { usePhoneFeatureReleased } from '../services/phoneFeatureRelease';
import { useApp } from '../state/AppProvider';

export function HomeWidgetSharingCard() {
  const { t } = useNativeUi();
  const scope = useHomeWidgetScope();
  const { session, error, refreshing, sessionRestrictionPending, locked, privacyCovered, signOutBusy } = useApp();
  const enabled = useSyncExternalStore(homeWidgets.subscribe, homeWidgets.enabled, () => false);
  const [operation, setOperation] = useState<'sharing' | 'refresh' | null>(null);
  const [notice, setNotice] = useState<NativeUiKey | null>(null);
  // #12991: held until the widgets and shortcuts are released.
  const released = usePhoneFeatureReleased('phone_widgets_and_shortcuts');
  if (!released || !scope || !homeWidgetsAvailable) return null;
  const updating = operation !== null || refreshing || sessionRestrictionPending || signOutBusy;
  const unavailable = !session || Boolean(error) || locked || privacyCovered;
  const unavailableReason = operation === 'sharing' ? t('Updating widget sharing…')
    : operation === 'refresh' ? t('Refreshing widget counts…')
    : signOutBusy ? t('Signing out…')
    : refreshing ? t('Refreshing account…')
    : sessionRestrictionPending || privacyCovered
    ? t("Checking your secure session…")
    : locked ? t("Union Ground is locked") : t("Account details unavailable");

  async function refreshCounts(currentSession: NonNullable<typeof session>, currentScope: HomeWidgetScope, success: NativeUiKey) {
    try {
      const updated = await homeWidgets.refresh(currentScope, () => readHomeWidgetSnapshot(currentSession, currentScope));
      setNotice(updated ? success : 'The widget refresh was interrupted. Try again.');
    } catch (failure) {
      setNotice(failure instanceof HomeWidgetError && failure.reason === 'device'
        ? 'The app couldn’t confirm that the widget on this device was updated. Try refreshing again.'
        : 'The app couldn’t load the widget counts. Try refreshing them again.');
    }
  }

  async function change() {
    if (updating || unavailable || !scope || !session) return;
    setOperation('sharing');
    setNotice(null);
    let widgetCleared = false;
    try {
      if (enabled) {
        await homeWidgets.disable();
        widgetCleared = true;
        // Turning sharing off also retires consent; retain the authorized scope
        // so a later deliberate enable can start a new generation.
        await homeWidgets.setScope(scope);
        setNotice('Widget sharing is off.');
      } else {
        await homeWidgets.setScope(scope);
        if (!await homeWidgets.enable(scope)) {
          setNotice('Open your workspace and try sharing widget counts again.');
          return;
        }
        await refreshCounts(session, scope, 'Counts refreshed. Add Today or Unread messages from your home-screen widget picker.');
      }
    } catch (failure) {
      if (enabled) {
        // disable() stops app sharing before it asks the device to clear the
        // widget. Re-preparing the scope cannot undo a confirmed stop.
        setNotice(widgetCleared ? 'Widget sharing is off.' : 'Sharing is off in the app. We couldn’t confirm that the widget was cleared.');
      } else {
        setNotice(failure instanceof HomeWidgetError && failure.reason === 'workspace'
          ? 'Open your workspace and try sharing widget counts again.'
          : 'Widget sharing could not start on this device. Try again.');
      }
    } finally { setOperation(null); }
  }
  return <Card>
    <Heading level={2}>{t("Home-screen widgets")}</Heading>
    <Body>{t("Share only Today and unread inbox counts with this device’s home screen. Anyone who can see your home screen can see these counts.")}</Body>
    <Body>{t("Your phone may keep an older widget image briefly after counts expire or sharing stops.")}</Body>
    <Body muted>{t("Counts expire after five minutes or at midnight. Open the app to refresh. Sharing starts off after a cold launch, sign-out, or campaign change. No message text or names are shared.")}</Body>
    <Button label={operation === 'sharing' ? t("Updating widgets…") : enabled ? t("Stop sharing widget counts") : t("Share widget counts on this device")} busy={operation === 'sharing'} disabled={updating || unavailable} disabledReason={unavailableReason} onPress={() => { void change(); }} />
    {enabled ? <Button label={t("Refresh widget counts")} busy={operation === 'refresh'} disabled={updating || unavailable} disabledReason={unavailableReason} onPress={() => {
      if (updating || unavailable || !scope || !session) return;
      setOperation('refresh');
      setNotice(null);
      void refreshCounts(session, scope, 'Widget counts refreshed.')
        .finally(() => setOperation(null));
    }} /> : null}
    {notice ? <Notice>{t(notice)}</Notice> : null}
  </Card>;
}
