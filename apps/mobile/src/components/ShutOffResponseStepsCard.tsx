import { StyleSheet, View } from 'react-native';
import { Body, Button, Card, Heading } from './ui';
import { Text } from './Text';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { SHUT_OFF_RESPONSE_STEPS } from '../../../../src/lib/shutOffLegalThreat.js';
import type { NativeLanguage } from '../lib/nativeUiCopy';

export function ShutOffResponseStepsCard({
  language,
  onOpenMessages,
}: {
  language: NativeLanguage;
  onOpenMessages?: () => void;
}) {
  const theme = useTheme();
  const copy = SHUT_OFF_RESPONSE_STEPS[language === 'es' ? 'es' : 'en'];
  return (
    <Card>
      <Heading level={3}>{copy.heading}</Heading>
      <Body muted>{copy.intro}</Body>
      <View style={styles.steps}>
        {copy.steps.map((step, index) => (
          <View key={step.title} style={styles.stepRow}>
            <Text style={[styles.stepNumber, { color: theme.primary }]}>{index + 1}.</Text>
            <View style={styles.stepCopy}>
              <Text style={[styles.stepTitle, { color: theme.foreground }]}>{step.title}</Text>
              <Body muted>{step.detail}</Body>
            </View>
          </View>
        ))}
      </View>
      {onOpenMessages ? (
        <Button label={copy.messageSteward} variant="secondary" onPress={onOpenMessages} />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  steps: { gap: spacing.sm },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  stepNumber: { fontSize: 15, lineHeight: 22, ...typeface.controlStrong, minWidth: 18 },
  stepCopy: { flex: 1, gap: 2 },
  stepTitle: { fontSize: 15, lineHeight: 21, ...typeface.controlStrong },
});
