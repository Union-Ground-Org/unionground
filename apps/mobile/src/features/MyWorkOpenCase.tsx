import { useRouter } from 'expo-router';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { Body, Button, Card } from '../components/ui';
import { memberCaseFilingScope, namesOwnCase, OPEN_CASE_LINK } from '../lib/memberCaseFilingAccess';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';

/**
 * Open a case on My work's Cases (#15869): one sentence and the button, which
 * opens the form on My cases. Drawn only for whoever may open their own case.
 */
export function MyWorkOpenCase({ card, words, action }: Record<'card' | 'words' | 'action', StyleProp<ViewStyle>>) {
  const { t } = useNativeUi();
  const router = useRouter();
  const app = useApp();
  if (!memberCaseFilingScope(app)) return null;
  return (
    <Card style={card}>
      <View style={words}><Body>{t('Say what happened, and check who can see it before you send it.')}</Body></View>
      <View style={action}>
        <Button testID="my-work-open-case" label={t(namesOwnCase(app.authorizedRoles) ? 'Open your own issue' : 'Open an issue')} fitWords onPress={() => router.navigate(OPEN_CASE_LINK)} />
      </View>
    </Card>
  );
}
