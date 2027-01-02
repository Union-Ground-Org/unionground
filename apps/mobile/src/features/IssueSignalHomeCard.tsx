// REQ-UG-ISSUE-INTELLIGENCE-SIGNALS-20261001: the member issue banner on
// Home (old components/issue-threads/issue-thread-banner.tsx plus the
// guidance boost). It renders nothing unless the server returns an active,
// privacy-floored family for the member's organization. On a failed read
// the slot says what could not load and leaves the rest of Home usable.

import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/Text';

import { Body, Card, Heading, Notice } from '../components/ui';
import { HomeAccountButton as Button } from './HomeAccountButton';
import { issueSignalCopy, normalizeMemberIssueSignals, paySignalCopy, readPayFamilies, type PayFamily, type MemberIssueSignal } from '../lib/issueIntelligence';
import { withReadDeadline } from '../lib/readDeadline';
import { isAuthoritativeReadRefusal } from '../lib/readRefusal';
import { useNativeUi } from '../lib/useNativeUi';
import { useFailedReadRetry } from '../lib/workspaceReading';
import { haptics } from '../services/haptics';
import { loadMobileMemberIssueSignals } from '../services/supabase';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';

const failureCopy = {
  en: { message: 'Issue patterns could not be loaded.', retry: 'Try again' },
  es: { message: 'No se pudieron cargar los patrones.', retry: 'Intentar de nuevo' },
};

export function IssueSignalHomeCard({ refreshKey }: { refreshKey: unknown }) {
  const theme = useTheme();
  const router = useRouter();
  const { language, t, catalogLabel } = useNativeUi();
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ key: unknown; attempt: number; signal: MemberIssueSignal | null; pay: PayFamily[]; failed: boolean } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const check = useFailedReadRetry(read?.failed ?? false);

  useEffect(() => {
    let active = true;
    void withReadDeadline(loadMobileMemberIssueSignals())
      .then((payload) => {
        if (active) setRead({ key: refreshKey, attempt, signal: normalizeMemberIssueSignals(payload)[0] ?? null, pay: readPayFamilies(payload, 'member'), failed: false });
      })
      .catch((error: unknown) => {
        if (active) setRead({ key: refreshKey, attempt, signal: null, pay: [], failed: !isAuthoritativeReadRefusal(error) });
      });
    return () => { active = false; };
  }, [refreshKey, attempt, check]);

  const current = read?.key === refreshKey ? read : null;
  if (current?.failed) {
    const copy = failureCopy[language];
    return (
      <View style={styles.section}>
        <Notice>{copy.message}</Notice>
        <Button label={copy.retry} variant="secondary" busy={current.attempt !== attempt}
          onPress={() => setAttempt((value) => value === current.attempt ? value + 1 : value)} />
      </View>
    );
  }
  const signal = current?.signal;
  const patterns = current?.pay.map((family) => <Body key={family}>{paySignalCopy[language][family].title}</Body>);
  if (!signal) return patterns?.length ? <View style={styles.section}>
    <Heading level={2}>{t('Relevant right now')}</Heading><Card>{patterns}</Card>
  </View> : null;
  const copy = issueSignalCopy(signal, catalogLabel);
  const labels = { kicker: t('Relevant right now'), whyNow: t('Why this matters now'), hideDetails: t('Hide details') };
  return (
    <View style={styles.section}>
      <Heading level={2}>{labels.kicker}</Heading>
      <Card>
        <Text style={[styles.headline, { color: theme.foreground }]}>{copy.headline}</Text>
        <Body muted>{copy.reason}</Body>
        {patterns}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? labels.hideDetails : labels.whyNow}
          accessibilityState={{ expanded }}
          onPress={() => { void haptics.select(); setExpanded((value) => !value); }}
          style={({ pressed }) => [styles.toggle, { borderColor: theme.border, opacity: pressed ? 0.7 : 1 }]}
        >
          <Text style={[styles.toggleLabel, { color: theme.primary }]}>{expanded ? labels.hideDetails : labels.whyNow}</Text>
        </Pressable>
        {expanded ? (
          <View style={styles.details}>
            <Body>{copy.whatItIs}</Body>
            <Body muted>{copy.whyItMatters}</Body>
            {copy.guidance.map((link) => (
              <Pressable
                key={link.kind}
                accessibilityRole="button"
                accessibilityLabel={`${link.title}. ${link.description}`}
                onPress={() => { void haptics.select(); router.push(link.route as Href); }}
                style={({ pressed }) => [styles.link, { borderColor: theme.border, backgroundColor: theme.card, opacity: pressed ? 0.7 : 1 }]}
              >
                <View style={styles.linkCopy}>
                  <Text style={[styles.linkTitle, { color: theme.foreground }]}>{link.title}</Text>
                  <Body muted>{link.description}</Body>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.mutedForeground} accessibilityElementsHidden />
              </Pressable>
            ))}
          </View>
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  headline: { fontSize: 17, lineHeight: 23, ...typeface.heading },
  toggle: { alignSelf: 'flex-start', minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.md, borderWidth: 1, borderRadius: radii.md, marginTop: spacing.xs },
  toggleLabel: { fontSize: 16, ...typeface.controlStrong },
  details: { gap: spacing.sm, marginTop: spacing.xs },
  link: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, borderWidth: 1, borderRadius: radii.md },
  linkCopy: { flex: 1, gap: 2 },
  linkTitle: { fontSize: 16, ...typeface.controlStrong },
});
