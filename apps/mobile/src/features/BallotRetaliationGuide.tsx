import { Body, Button } from '../components/ui';
import { useNativeUi } from '../lib/useNativeUi';
import { QA_RETALIATION_GUIDE_NATIVE_ROUTE } from '../../../../src/features/qa/retaliationGuide.js';

/**
 * #14158 (A5): a member about to cast a secret ballot can read
 * what the rights guide says about retaliation, under the page's secrecy
 * explanation, as the Collective actions list offers it before Join (#14439).
 * The guide is US-only, so the lines show only where it exists, and only while
 * the page has a ballot the member can still vote in. Member support shows the
 * same lines under who can read a member's records (#14158, A5).
 * A form in a sheet passes `leave`, which closes the sheet before the guide
 * opens and keeps what was typed.
 */
export function BallotRetaliationGuide({ show, leave = (go) => go() }: { show: boolean; leave?: (go: () => void) => void }) {
  const { regionalFormats, t } = useNativeUi();
  if (!show || regionalFormats?.country !== 'US') return null;
  return <>
    <Body muted>{t('The rights guide is general information, not legal advice.')}</Body>
    <Button label={t('Read what the rights guide says about retaliation')} variant="quiet" onPress={() => leave(() => {
      void import('expo-router')
        .then(({ router }) => router.push(QA_RETALIATION_GUIDE_NATIVE_ROUTE as never))
        .catch(() => undefined); // swallow-ok: the member stays on the ballot and can retry before casting.
    })} />
  </>;
}
