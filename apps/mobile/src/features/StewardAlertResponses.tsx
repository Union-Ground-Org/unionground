import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { AccessibilityInfo, findNodeHandle, StyleSheet, View, type Text as NativeText } from 'react-native';

import { alertPairKey } from '../../../../src/features/memberSupport/authorization.js';
import { EMERGENCY_SCENARIOS } from '../../../../src/features/memberSupport/contract.js';
import { useRevealAboveKeyboard } from '../components/ScreenKeyboardReveal';
import { Body, Button, Card, Heading, StateMessage, StatusPill } from '../components/ui';
import { contentLanguageCopy } from '../lib/contentLanguage';
import { stewardAlertSent } from '../lib/stewardAlertTime';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';

export type StewardAlertEntry = {
  id: string; attemptId?: string | null; memberUserId?: string | null; memberLabel?: string | null; scenario: string; alertedAt: string | null; completedSteps: number[]; notes?: string | null;
};

// A pushed screen takes the screen reader to its title first; the alert's own
// heading comes once that has settled.
const FOCUS_AFTER_MS = 600;
// Android lays new rows out late, so the page looks again once it stands still.
const IN_SIGHT_LOOKS_MS: readonly number[] = [50, 500];

/**
 * The members waiting for a Steward, with Resolve alert. `openAlert` is the
 * alert the Steward pressed on Home or on a request: the page starts with it,
 * its member and what they wrote come before everything else, and the screen
 * reader goes there (#15838), once for each press: `reachedRef` keeps for
 * which alert it has, so coming back from another tab leaves it where it is.
 * When that alert is no longer open, a line says so first, so nobody reads one
 * member's words as another's; after the Steward's own Resolve alert the page
 * has said it already. `sought` is set by the banner on another tab: the list
 * may then stand above what is visible, so the page scrolls to it and the
 * screen reader goes to its first heading, once for each press (record 15752).
 */
export function StewardAlertResponses({ alerts, known = true, openAlert, reachedRef, sought, resolvedHere = false, disabled, busy, onResolve, failure }: {
  alerts: readonly StewardAlertEntry[]; known?: boolean; openAlert?: string; reachedRef?: RefObject<string | undefined>; sought?: RefObject<boolean>; resolvedHere?: boolean; disabled: boolean; busy: boolean; onResolve: (entry: Pick<StewardAlertEntry, 'id' | 'attemptId' | 'alertedAt'>) => void; failure?: (id: string) => ReactNode;
}) {
  const theme = useTheme();
  const { t, catalogLabel, language, regionalFormats } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const first = useRef<NativeText>(null);
  const leads = openAlert !== undefined;
  const rows = leads ? [...alerts].sort((a, b) => Number(b.id === openAlert) - Number(a.id === openAlert)) : alerts;
  const pressed = leads && rows[0]?.id === openAlert;
  const gone = known && leads && !pressed && !resolvedHere;
  const reach = gone || (leads && rows.length > 0);
  useEffect(() => {
    // The press of the banner takes the screen reader there itself, below.
    if (!reach || sought?.current || reachedRef?.current === openAlert) return undefined;
    const timer = setTimeout(() => {
      const node = first.current ? findNodeHandle(first.current) : null;
      if (!node) return;
      AccessibilityInfo.setAccessibilityFocus(node);
      if (reachedRef) reachedRef.current = openAlert;
    }, FOCUS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [reach, openAlert, reachedRef, sought]);
  const section = useRef<View>(null);
  const { bringIntoView } = useRevealAboveKeyboard();
  useEffect(() => {
    if (!sought?.current) return undefined;
    const looks = IN_SIGHT_LOOKS_MS.map((wait) => setTimeout(() => { bringIntoView(section.current); }, wait));
    const timer = setTimeout(() => {
      sought.current = false;
      const node = first.current ? findNodeHandle(first.current) : null;
      if (!node) return;
      AccessibilityInfo.setAccessibilityFocus(node);
      if (reachedRef) reachedRef.current = openAlert;
    }, FOCUS_AFTER_MS);
    return () => { looks.forEach(clearTimeout); clearTimeout(timer); };
  }, [bringIntoView, openAlert, reachedRef, sought]);
  return <View ref={section} collapsable={false} style={styles.section}>
    {gone ? <Heading level={3} focusRef={first}>{t(rows.length === 0 ? 'The alert you opened is no longer open.' : rows.length === 1
      ? 'The alert you opened is no longer open. This worker is still waiting.'
      : 'The alert you opened is no longer open. These workers are still waiting.')}</Heading>
      : pressed ? null : <Heading level={2} focusRef={first}>{t('Alerts needing a committee member response')}</Heading>}
    {rows.length === 0 ? known && <StateMessage title={t('No open alerts')} body={t('Worker alerts that need a response will appear here.')} /> : rows.map((entry, index) => {
      const scenario = EMERGENCY_SCENARIOS.find((item: { id: string }) => item.id === entry.scenario);
      const name = entry.memberLabel || t('Worker');
      const situation = scenario ? catalogLabel(scenario.label) : t('Not listed');
      const words = entry.notes ? <Body muted={!leads}>{contentLanguageCopy(t, language, entry.notes).prefix}{entry.notes}</Body> : null;
      // Record 12808 (ios-steward-033, android-steward-358): an open alert carries the
      // due stripe and says when it was raised, so a steward sees how long a
      // member has waited.
      const alertedWhen = stewardAlertSent(entry.alertedAt, viewerZone, language, regionalFormats);
      return <Card key={alertPairKey(entry)} accent={theme.statusDue}>
        {leads
          ? <><Heading level={3} focusRef={pressed && index === 0 ? first : undefined}>{name}</Heading><Body>{situation}</Body>{words ?? <Body muted>{t('No notes from the worker.')}</Body>}</>
          : <><Body muted>{name} · {situation}</Body><Heading level={3}>{t('Committee response requested')}</Heading></>}
        {alertedWhen ? <StatusPill label={t('Alerted {when}', { when: alertedWhen })} tone="due" /> : null}
        <Body>{t('{done} of {total} checklist steps saved.', { done: entry.completedSteps.length, total: scenario?.steps.length || 0 })}</Body>
        {leads ? null : words}
        <Button label={t('Resolve alert')} variant="secondary" disabled={disabled || busy} disabledReason={disabled ? t('An earlier change is not confirmed yet. Press Refresh first.') : t('Wait for the current action to finish.')} onPress={() => onResolve(entry)} />
        {failure?.(entry.id)}
      </Card>;
    })}
  </View>;
}

const styles = StyleSheet.create({ section: { gap: spacing.md } });
