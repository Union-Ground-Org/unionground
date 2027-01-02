import { Card, Heading } from '../../components/ui';
import { useNativeUi } from '../../lib/useNativeUi';
import { useApp } from '../../state/AppProvider';
import { NativeGuidePractice } from '../guideLayers/NativeGuidePractice';

export function GettingStartedDemoPractice() {
  const { mode, liveSampleBackend, sampleHat, session } = useApp();
  const { t } = useNativeUi();
  if (mode !== 'authenticated' || !liveSampleBackend || sampleHat !== 'member') return null;
  return (
    <Card>
      <Heading level={2} fitWords>{t('Getting started')}</Heading>
      <NativeGuidePractice
        key={session?.user.id}
        kind="gettingStarted"
        allowed="guideEngine.fg.member.canRights"
        disallowed="guideEngine.fg.member.neverPost"
      />
    </Card>
  );
}
