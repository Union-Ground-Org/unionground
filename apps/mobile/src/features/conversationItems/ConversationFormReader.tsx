import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BottomSheet } from '../../components/BottomSheet';
import { Text } from '../../components/Text';
import { Body, Button, Heading } from '../../components/ui';
import { MemberFileOpeningError } from '../../../../../src/lib/memberFileOpening.js';
import { deviceCalendarDay } from '../../lib/evidenceTimestamp';
import type { NativeUiKey, NativeUiText } from '../../lib/nativeUiCopy';
import { useNativeUi } from '../../lib/useNativeUi';
import { loadSharedFormForReading, loadTypedSignatureName, sentFormSignedAt, type FormAnswerValue, type FormField, type SharedFormReading } from '../../services/memberForms';
import { useApp } from '../../state/AppProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { spacing } from '../../theme/tokens';
import { typeface } from '../../theme/typeface';
import { useSessionViewerTimeZone } from '../../lib/useSessionViewerTimeZone';
import { sentSignatureText } from '../forms/sentFormSignature';

// #14123: Open form on a form's card in a conversation opens it here,
// read-only, inside the conversation and under the role the person wears now.
// The form is read again through its own permissions each time (the reference
// in the message grants nothing): a person who may no longer read it is told
// so, with Retry, and is never shown an edit, an approval or another role.

const FAILED: Record<'read' | 'refused' | 'unionless' | 'unrecorded', NativeUiKey> = {
  read: 'This form or its template could not be opened. Check your access and retry.',
  // #15959: the member's access history gets its entry first.
  refused: 'This form did not open, because you do not have access to it.',
  unionless: 'This form did not open, because no union is recorded for it. If the worker has not sent it yet, that happens when they send it. If you co-signed it, you can read it under Forms.',
  unrecorded: 'This form did not open, because the opening could not be written to the worker’s access history. Try again.',
};

/** `own`: opened from the person's own Forms list, where no conversation and no other role is involved. */
export function ConversationFormReader({ formID, own = false, onClose }: { formID: string; own?: boolean; onClose: () => void }) {
  const theme = useTheme();
  const { t, language, locale, regionalFormats } = useNativeUi();
  const { session } = useApp();
  const readerID = session?.user.id ?? '';
  const [reading, setReading] = useState<SharedFormReading | null>(null);
  const [failed, setFailed] = useState<false | 'read' | 'refused' | 'unionless' | 'unrecorded'>(false);
  // #15990: the typed name of the member's own signature, null for a drawn one;
  // undefined while it is being read, 'unread' when the server could not say.
  const [typedName, setTypedName] = useState<{ name: string | null } | 'unread' | undefined>();
  const [revision, setRevision] = useState(0);
  const { viewerZone } = useSessionViewerTimeZone();
  useEffect(() => {
    let active = true;
    setReading(null); setFailed(false); setTypedName(undefined);
    loadSharedFormForReading(formID, readerID, language, own)
      .then((next) => {
        if (!active) return;
        setReading(next);
        if (!own || !sentFormSignedAt(next.form)) return;
        loadTypedSignatureName(formID, readerID)
          .then((name) => { if (active) setTypedName(name === undefined ? 'unread' : { name }); })
          .catch(() => { if (active) setTypedName('unread'); });
      })
      .catch((error: unknown) => { if (active) setFailed(error instanceof MemberFileOpeningError ? error.reason : 'read'); });
    return () => { active = false; };
  }, [formID, readerID, language, revision, own]);
  const signature = own && reading
    ? sentSignatureText(reading.form, typeof typedName === 'object' ? typedName.name : null, { t, timeZone: viewerZone, locale, regionalFormats }) : null;
  return (
    <BottomSheet open title={reading?.template.label || t('Form')} onClose={onClose} testID="conversation-form-reader">
      <View style={styles.body}>
        <Body muted>{t(own ? 'Your answers as you sent them. They cannot be changed here.' : 'Read-only form. Your selected role stays the same.')}</Body>
        {signature ? <Body>{signature}</Body> : null}
        {signature && typedName === 'unread' ? <Body muted>{t('Whether the signature was drawn or typed could not be checked right now.')}</Body> : null}
        {failed ? (
          <View style={styles.body}>
            <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t(FAILED[failed])}</Body>
            {failed === 'refused' || failed === 'unionless' ? null : <Button label={t('Retry')} variant="secondary" onPress={() => setRevision((value) => value + 1)} />}
          </View>
        ) : !reading ? <Body muted>{t('Loading…')}</Body>
          : reading.answers === null ? <Body>{t('This form’s protected answers could not be opened here.')}</Body>
            : reading.template.steps.map((step, index) => (
              <View key={`${index}:${step.title}`} style={styles.step}>
                {step.title ? <Heading level={3}>{step.title}</Heading> : null}
                {step.fields.map((field) => (
                  <View key={field.key} accessible style={styles.field}>
                    <Text style={[styles.label, { color: theme.mutedForeground }]}>{field.label}</Text>
                    <Text style={[styles.value, { color: theme.foreground }]}>{answerText(field, reading.answers?.[field.key], t, locale)}</Text>
                  </View>
                ))}
              </View>
            ))}
      </View>
    </BottomSheet>
  );
}

/** One answer as the form showed it: the option's own words, a date as the review step writes it, Yes or No, or No answer. */
export function answerText(field: FormField, value: FormAnswerValue | undefined, t: NativeUiText, locale: string): string {
  const option = (choice: string) => field.options.find((item) => item.value === choice)?.label ?? choice;
  if (typeof value === 'boolean') return value ? t('Yes') : t('No answer choice');
  if (Array.isArray(value)) return value.length ? value.map(option).join(', ') : t('No answer');
  if (field.type === 'date' && typeof value === 'string' && value.trim()) return deviceCalendarDay(value, locale, { dateOnly: true }) ?? value;
  if (typeof value === 'string' && value.trim()) return field.type === 'select' || field.type === 'radio' ? option(value) : value;
  return t('No answer');
}

const styles = StyleSheet.create({
  body: { gap: spacing.sm },
  step: { gap: spacing.sm, paddingTop: spacing.sm },
  field: { gap: 2 },
  label: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  value: { fontSize: 16, lineHeight: 22 },
});
