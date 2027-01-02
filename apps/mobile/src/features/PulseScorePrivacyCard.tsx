import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Body, Card, Heading } from '../components/ui';
import { HomeAccountButton as Button } from './HomeAccountButton';
import { SwitchControl } from '../components/SwitchControl';
import { DisabledStateBoundary } from '../components/DisabledStateBoundary';
import { loadPulseScorePreference, savePulseScorePreference } from '../services/stewardPulse';
import { useApp } from '../state/AppProvider';
import { useNativeUi } from '../lib/useNativeUi';
import { minimumTouchTarget, spacing } from '../theme/tokens';

export function PulseScorePrivacyCard() {
  const { mode, session, sessionRestricted } = useApp();
  return <ScorePreference key={`${mode}:${session?.user.id}:${sessionRestricted}`} />;
}

function ScorePreference() {
  const { mode, session, sessionRestricted } = useApp();
  const { t } = useNativeUi();
  const userID = session?.user.id;
  const [value, setValue] = useState<boolean | null>(mode === 'preview' ? true : null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (mode !== 'authenticated' || !userID || sessionRestricted) return;
    let active = true;
    setValue(null); setFailed(false);
    void loadPulseScorePreference(userID).then((visible) => { if (active) setValue(visible); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt, mode, sessionRestricted, userID]);
  if ((mode !== 'authenticated' && mode !== 'preview') || sessionRestricted) return null;
  async function save(visible: boolean) {
    if (mode === 'preview') { setValue(visible); return; }
    if (!userID || busy || value === null) return;
    setBusy(true); setFailed(false);
    try { const saved = await savePulseScorePreference(userID, visible); if (mounted.current) setValue(saved); }
    catch { if (mounted.current) setFailed(true); }
    finally { if (mounted.current) setBusy(false); }
  }
  return <Card>
    <Heading level={2}>{t('Pulse privacy')}</Heading>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: minimumTouchTarget }}>
      <View style={{ flex: 1 }}><Body>{t('Share my score with the committee')}</Body></View>
      <DisabledStateBoundary disabled={value === null || busy} accessibilityRole="switch" accessibilityLabel={t(busy ? 'Share my score with the committee, saving' : 'Share my score with the committee, preference unavailable')} checked={value === true}>
        <SwitchControl accessibilityLabel={t('Share my score with the committee')} disabled={value === null} busy={busy} value={value === true} onValueChange={(visible) => { void save(visible); }} />
      </DisabledStateBoundary>
    </View>
    <Body muted>{t('On by default. Turning it off hides your score, its parts and last activity from staff who can see your name. Your name stays visible to covering committee members; campaign leads, Advisors, Admins and the campaign chair see named workers only in campaigns of 25 or fewer active workers.')}</Body>
    <Body muted>{t('An issue past its deadline can still show as Urgent, because it comes from the issue, not your score.')}</Body>
    {value === null && !failed ? <Body muted>{t('Loading your saved preference…')}</Body> : null}
    {failed ? <><Body>{t(value === null ? 'Your preference could not be loaded. Your saved choice has not changed.' : 'Your preference could not be saved. Your saved choice has not changed.')}</Body><Button label={t('Retry score preference')} variant="secondary" onPress={() => setAttempt((previous) => previous + 1)} /></> : null}
  </Card>;
}
