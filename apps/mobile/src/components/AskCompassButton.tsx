import { useNativeUi } from "../lib/useNativeUi";
import { useRouter } from 'expo-router';

import { haptics } from '../services/haptics';
import { Button } from './ui';

/** origin names the screen it sits on, so full Compass offers only suggestions that fit it (#14107). */
export function AskCompassButton({ origin }: { origin?: string }) {
  const { t } = useNativeUi();
  const router = useRouter();
  return <Button label={t("Ask the Guide")} onPress={() => { void haptics.select(); router.push(origin ? { pathname: '/compass', params: { from: origin } } : '/compass'); }} />;
}
