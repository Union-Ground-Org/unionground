import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';
import { Body, Button, Card, Notice } from './ui';

// #17411: the second sign-in step ran out while a page was open. The page stays
// and says so; the button opens the ordinary code screen (mfa-challenge), and
// the person comes back to where they were. `onLeave` closes an open sheet first.
export function SecondStepNotice({ onLeave }: { onLeave?: () => void }) {
  const { retrySessionAuthentication, sessionRetryBusy } = useApp();
  const { t } = useNativeUi();
  const reason = t('Nothing new can load until you complete two-step verification. What you see may be out of date.');
  useAlertAnnouncement(reason);
  return (
    <Card>
      <Body>{reason}</Body>
      <Button label={t('Complete two-step verification')} variant="secondary" busy={sessionRetryBusy} disabled={sessionRetryBusy}
        onPress={() => { onLeave?.(); void retrySessionAuthentication(); }} />
    </Card>
  );
}

// In the chapter list: why the list on screen could not be read again.
export function ChapterListNotice({ failed, busy, onRetry, onLeave }: { failed: boolean; busy: boolean; onRetry: () => void; onLeave: () => void }) {
  const { secondStepNeeded } = useApp();
  const { t } = useNativeUi();
  if (secondStepNeeded) return <SecondStepNotice onLeave={onLeave} />;
  if (!failed) return null;
  return (
    <>
      <Notice accessibilityRole="alert">{t('Your campaign list could not be read again. What you see may be out of date.')}</Notice>
      <Button label={t('Try again')} variant="secondary" busy={busy} disabled={busy} onPress={onRetry} />
    </>
  );
}
