import { ListHalf } from '../../src/components/ListHalf';
import WorkScreen from '../../src/features/WorkScreen';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { useApp } from '../../src/state/AppProvider';

export default function WorkTab() {
  const { t } = useNativeUi();
  const { dashboard, sessionRestricted } = useApp();
  return (
    <ListHalf icon="briefcase-outline" hint={dashboard && !sessionRestricted ? t('Open something from My work\nand it shows here.') : null}>
      <WorkScreen />
    </ListHalf>
  );
}
