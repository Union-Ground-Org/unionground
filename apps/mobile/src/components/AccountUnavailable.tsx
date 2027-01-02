import { useNativeUi } from '../lib/useNativeUi';
import { StateMessage } from './ui';
import { HomeAccountButton as Button } from '../features/HomeAccountButton';

// The Account screen's fail-closed state when the dashboard is missing while
// the session is still live. It retries in place with the same user refresh
// Home offers (UX-UG-NATIVE-ACCOUNT-DETAILS-NO-RETRY-20261018).
export function AccountUnavailable({ refreshing, onRetry }: { refreshing: boolean; onRetry: () => void }) {
  const { t } = useNativeUi();
  return (
    <StateMessage
      title={t('Account details unavailable')}
      body={t('You’re still signed in. Try again here, or sign out below.')}
      action={<Button label={t(refreshing ? 'Retrying…' : 'Try again')} busy={refreshing} disabled={refreshing} onPress={onRetry} />}
    />
  );
}
