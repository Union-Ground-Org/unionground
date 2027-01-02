import { createContext, useContext } from 'react';
import { Button, StateMessage } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';

// The provider owns the failed read, but each screen owns its safe area
// and scroll view. Keep the retry in that flow even if Pulse itself fails.
export const SavedChartRetry = createContext<(() => void) | null>(null);

export function SavedChartRecovery() {
  const retry = useContext(SavedChartRetry);
  const { t } = useNativeUi();
  if (!retry) return null;
  return <StateMessage fitWords title={t('Saved charts could not load')} body={t('Saved charts didn’t load. Try again.')}
    action={<Button fitWords keepPill label={t('Retry saved charts')} onPress={retry} />} />;
}
