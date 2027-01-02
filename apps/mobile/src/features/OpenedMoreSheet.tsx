import { View } from 'react-native';

import { BottomSheet } from '../components/BottomSheet';
import { Button } from '../components/ui';
import type { MoreChoice } from '../lib/moreMenu';
import { useNativeUi } from '../lib/useNativeUi';
import { spacing } from '../theme/tokens';

/** Android's More on an opened screen when it holds more than its dialog's three buttons. */
export default function OpenedMoreSheet({ choices, onClose }: { choices: readonly MoreChoice[]; onClose: () => void }) {
  const { t } = useNativeUi();
  return (
    <BottomSheet open title={t('More options')} onClose={onClose} testID="opened-more-sheet">
      <View style={{ gap: spacing.sm }}>
        {choices.map((choice) => (
          <Button key={choice.label} label={choice.label} variant={choice.destructive ? 'destructive' : 'secondary'}
            onPress={() => { onClose(); choice.run(); }} />
        ))}
      </View>
    </BottomSheet>
  );
}
