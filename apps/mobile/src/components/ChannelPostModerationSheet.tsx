// Native sheets and inline views for removing and reporting channel posts and
// topic titles (#15919, #16430).
// Every sheet asks once before a removal, keeps typed words on a refusal or a
// lost connection, states limits before they are tripped, and works at largest
// text in English and Spanish with VoiceOver and TalkBack.

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  CASE_REMOVAL_REASONS,
  REMOVAL_REASON_LIMIT,
  REPORT_CATEGORIES,
  STAFF_REMOVAL,
  channelModerationRefusalKey,
  channelModerationText,
  validateOptionalReportNote,
  validateRemovalReason,
  type CaseRemovalReason,
  type ChannelModerationCopyKey,
  type ChannelPostRemovalInfo,
  type ChannelTitleRemovalInfo,
  type ReportCategory,
} from '../lib/channelModerationCopy';
import { useClosedSheetWords } from '../lib/closedSheetWords';
import { defineRetainedSurface } from '../lib/resumeDraftHolder';
import { useNativeGroupClock } from '../lib/useNativeGroupClock';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { BottomSheet } from './BottomSheet';
import { Text, TextInput } from './Text';
import { Body, Button, Notice } from './ui';

// Closing the sheet (Back, a drag, a tap outside, Close) used to drop the
// reason and the report note. They wait here, for this one post, until the
// removal or report is sent (#16430).
type RemovalWords = { reason: string; code: CaseRemovalReason | '' };
type ReportWords = { category: ReportCategory | ''; note: string };
const removalWordsSurface = defineRetainedSurface<RemovalWords>('channel-post-removal');
const reportWordsSurface = defineRetainedSurface<ReportWords>('channel-post-report');

function formatLimitNumber(value: number, language: 'en' | 'es'): string {
  return value.toLocaleString(language === 'es' ? 'es-US' : 'en-US');
}

function TitleRemovalCheckbox({
  checked,
  busy,
  label,
  onToggle,
}: {
  checked: boolean;
  busy: boolean;
  label: string;
  onToggle: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: busy }}
      onPress={() => { if (!busy) onToggle(); }}
      style={({ pressed }) => [
        styles.checkboxRow,
        { borderColor: checked ? theme.primary : theme.border, backgroundColor: pressed ? theme.muted : theme.card },
      ]}
    >
      <Ionicons
        name={checked ? 'checkbox' : 'square-outline'}
        size={22}
        color={checked ? theme.primary : theme.mutedForeground}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <Text style={[styles.checkboxLabel, { color: theme.foreground }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * Confirmation sheet for a member taking back their own post (#16430).
 * Asks once because the words cannot be brought back.
 */
export function RemoveOwnPostSheet({
  open,
  canRemoveTitle,
  onClose,
  onConfirm,
}: {
  open: boolean;
  canRemoveTitle: boolean;
  onClose: () => void;
  onConfirm: (withTitle: boolean) => Promise<void>;
}) {
  const { language } = useNativeUi();
  const m = (key: ChannelModerationCopyKey, vars?: Record<string, string | number>) => channelModerationText(language, key, vars);
  const [withTitle, setWithTitle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ChannelModerationCopyKey | null>(null);
  const working = useRef(false);

  useEffect(() => {
    if (!open) return;
    setWithTitle(false);
    setBusy(false);
    setFailure(null);
    working.current = false;
  }, [open]);

  async function submit() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await onConfirm(canRemoveTitle && withTitle);
      onClose();
    } catch (error) {
      setFailure(channelModerationRefusalKey(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const retryable = failure === 'refused.unconfirmed' || failure === 'refused.failed';
  return (
    <BottomSheet
      open={open}
      title={m('removeOwn')}
      onClose={() => { if (!busy) onClose(); }}
      testID="remove-own-post-sheet"
      footer={
        <View style={styles.footerButtons}>
          <Button
            label={retryable ? m('tryAgain') : m('removeOwn')}
            variant="danger"
            busy={busy}
            onPress={() => { void submit(); }}
            testID="remove-own-post-confirm"
          />
          <Button
            label={m('cancel')}
            variant="secondary"
            disabled={busy}
            disabledReason={m('working')}
            onPress={onClose}
          />
        </View>
      }
    >
      <Body>{m('removeOwnAsk')}</Body>
      {canRemoveTitle ? (
        <TitleRemovalCheckbox
          checked={withTitle}
          busy={busy}
          label={m('withTitle')}
          onToggle={() => setWithTitle((current) => !current)}
        />
      ) : null}
      {failure ? <Notice accessibilityRole="alert">{m(failure)}</Notice> : null}
    </BottomSheet>
  );
}

/**
 * Staff removal sheet for a channel post or a topic's title (#16430).
 * Regular thread: written reason (up to 1,000 characters), shown to the author.
 * Case conversation: one of three private-information choices, no text box.
 */
export function RemoveChannelPostSheet({
  open,
  what = 'post',
  postId,
  caseThread,
  canRemoveTitle = false,
  onClose,
  onRemove,
}: {
  open: boolean;
  what?: 'post' | 'title';
  postId: string;
  caseThread: boolean;
  canRemoveTitle?: boolean;
  onClose: () => void;
  onRemove: (choice: { code: string; reason: string | null; withTitle: boolean }) => Promise<void>;
}) {
  const theme = useTheme();
  const { language } = useNativeUi();
  const m = (key: ChannelModerationCopyKey, vars?: Record<string, string | number>) => channelModerationText(language, key, vars);
  const [kept, changeKept] = useClosedSheetWords(removalWordsSurface, postId, 'chapter');
  const reason = kept?.reason ?? '';
  const code = kept?.code ?? '';
  const [withTitle, setWithTitle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ChannelModerationCopyKey | null>(null);
  const working = useRef(false);

  useEffect(() => {
    if (!open) return;
    setWithTitle(false);
    setBusy(false);
    setFailure(null);
    working.current = false;
  }, [open]);

  const isTitle = what === 'title';
  const written = validateRemovalReason(reason);
  const ready = caseThread ? Boolean(code) : written.ok;
  const limit = formatLimitNumber(REMOVAL_REASON_LIMIT, language);
  const count = formatLimitNumber([...reason].length, language);
  const disabledReason = caseThread
    ? m(isTitle ? 'topicTitle.caseReasonRequired' : 'caseReasonRequired')
    : m('reasonRequired', { limit });

  async function submit() {
    if (!ready || working.current) return;
    working.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await onRemove({
        code: caseThread ? code : STAFF_REMOVAL,
        reason: caseThread ? null : (written.ok ? written.value : null),
        withTitle: canRemoveTitle && withTitle,
      });
      changeKept(() => null);
      onClose();
    } catch (error) {
      setFailure(channelModerationRefusalKey(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const retryable = failure === 'refused.unconfirmed' || failure === 'refused.failed';
  return (
    <BottomSheet
      open={open}
      title={m(isTitle ? 'topicTitle.ask' : 'removeTitle')}
      onClose={() => { if (!busy) onClose(); }}
      testID={isTitle ? 'remove-channel-title-sheet' : 'remove-channel-post-sheet'}
      footer={
        <View style={styles.footerButtons}>
          <Button
            label={retryable ? m('tryAgain') : m(isTitle ? 'topicTitle.remove' : 'remove')}
            variant="danger"
            busy={busy}
            disabled={!ready}
            disabledReason={disabledReason}
            onPress={() => { void submit(); }}
            testID={isTitle ? 'remove-channel-title-confirm' : 'remove-channel-post-confirm'}
          />
          <Button
            label={m('cancel')}
            variant="secondary"
            disabled={busy}
            disabledReason={m('working')}
            onPress={onClose}
          />
        </View>
      }
    >
      <Body muted>{m(caseThread ? 'caseHelp' : isTitle ? 'topicTitle.help' : 'removeHelp')}</Body>
      {caseThread ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.label, { color: theme.foreground }]}>
            {m(isTitle ? 'topicTitle.caseReason' : 'caseReason')}
          </Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={m(isTitle ? 'topicTitle.caseReason' : 'caseReason')} style={styles.choices}>
            {CASE_REMOVAL_REASONS.map((option) => (
              <Button
                key={option}
                label={m(`code.${option}`)}
                variant="secondary"
                accessibilityRole="radio"
                selected={code === option}
                fitWords
                keepPill
                disabled={busy}
                disabledReason={m('working')}
                onPress={() => { changeKept((now) => ({ reason: now?.reason ?? '', code: option })); setFailure(null); }}
              />
            ))}
          </View>
        </View>
      ) : (
        <View style={styles.section}>
          <Text style={[styles.label, { color: theme.foreground }]}>{m('reason')}</Text>
          <TextInput
            accessibilityLabel={m('reason')}
            multiline
            value={reason}
            editable={!busy}
            onChangeText={(value) => { changeKept((now) => ({ reason: value, code: now?.code ?? '' })); setFailure(null); }}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            style={[styles.textarea, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
            testID="channel-removal-reason-input"
          />
          <Text style={[styles.limitLine, { color: [...reason].length > REMOVAL_REASON_LIMIT ? theme.destructive : theme.mutedForeground }]}>
            {m('reasonLimit', { count, limit })}
          </Text>
        </View>
      )}
      {canRemoveTitle ? (
        <TitleRemovalCheckbox
          checked={withTitle}
          busy={busy}
          label={m('withTitle')}
          onToggle={() => setWithTitle((current) => !current)}
        />
      ) : null}
      {failure ? <Notice accessibilityRole="alert">{m(failure)}</Notice> : null}
    </BottomSheet>
  );
}

/**
 * Report sheet for any channel post a reader can read (#16430).
 * States who will read the report before sending; keeps inputs on failure.
 */
export function ReportChannelPostSheet({
  open,
  postId,
  caseThread,
  onClose,
  onReport,
}: {
  open: boolean;
  postId: string;
  caseThread: boolean;
  onClose: () => void;
  onReport: (choice: { category: ReportCategory; note: string | null }) => Promise<void>;
}) {
  const theme = useTheme();
  const { language } = useNativeUi();
  const m = (key: ChannelModerationCopyKey, vars?: Record<string, string | number>) => channelModerationText(language, key, vars);
  const [kept, changeKept] = useClosedSheetWords(reportWordsSurface, postId, 'chapter');
  const category = kept?.category ?? '';
  const note = kept?.note ?? '';
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ChannelModerationCopyKey | null>(null);
  const working = useRef(false);

  useEffect(() => {
    if (!open) return;
    setBusy(false);
    setFailure(null);
    working.current = false;
  }, [open]);

  const written = validateOptionalReportNote(note);
  const ready = Boolean(category) && written.ok;
  const limit = formatLimitNumber(REMOVAL_REASON_LIMIT, language);
  const count = formatLimitNumber([...note].length, language);
  const disabledReason = !category
    ? m('reportWhatRequired')
    : m('noteInvalid', { limit });

  async function submit() {
    if (!category || !written.ok || working.current) return;
    working.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await onReport({ category, note: written.value });
      changeKept(() => null);
      onClose();
    } catch (error) {
      setFailure(channelModerationRefusalKey(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const retryable = failure === 'refused.unconfirmed' || failure === 'refused.failed';
  return (
    <BottomSheet
      open={open}
      title={m('reportTitle')}
      onClose={() => { if (!busy) onClose(); }}
      testID="report-channel-post-sheet"
      footer={
        <View style={styles.footerButtons}>
          <Button
            label={retryable ? m('tryAgain') : m('reportSend')}
            variant="primary"
            busy={busy}
            disabled={!ready}
            disabledReason={disabledReason}
            onPress={() => { void submit(); }}
            testID="report-channel-post-submit"
          />
          <Button
            label={m('cancel')}
            variant="secondary"
            disabled={busy}
            disabledReason={m('working')}
            onPress={onClose}
          />
        </View>
      }
    >
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.label, { color: theme.foreground }]}>{m('reportWhat')}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={m('reportWhat')} style={styles.choices}>
          {REPORT_CATEGORIES.map((option) => (
            <Button
              key={option}
              label={m(`category.${option}`)}
              variant="secondary"
              accessibilityRole="radio"
              selected={category === option}
              fitWords
              keepPill
              disabled={busy}
              disabledReason={m('working')}
              onPress={() => { changeKept((now) => ({ category: option, note: now?.note ?? '' })); setFailure(null); }}
            />
          ))}
        </View>
      </View>
      <View style={styles.section}>
        <Text style={[styles.label, { color: theme.foreground }]}>{m('reportNote')}</Text>
        <TextInput
          accessibilityLabel={m('reportNote')}
          multiline
          value={note}
          editable={!busy}
          onChangeText={(value) => { changeKept((now) => ({ category: now?.category ?? '', note: value })); setFailure(null); }}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          style={[styles.textarea, styles.noteArea, { backgroundColor: theme.input, borderColor: theme.border, color: theme.foreground }]}
          testID="channel-report-note-input"
        />
        <Text style={[styles.limitLine, { color: [...note].length > REMOVAL_REASON_LIMIT ? theme.destructive : theme.mutedForeground }]}>
          {m('noteLimit', { count, limit })}
        </Text>
      </View>
      <Body muted>{m(caseThread ? 'reportReadersCase' : 'reportReaders')}</Body>
      {failure ? <Notice accessibilityRole="alert">{m(failure)}</Notice> : null}
    </BottomSheet>
  );
}

/** Resolves the human-readable removal reason when the server gave one to this reader. */
export function removalReasonWords(
  language: 'en' | 'es',
  removal: ChannelPostRemovalInfo | ChannelTitleRemovalInfo | null | undefined,
): string {
  if (!removal) return '';
  if (removal.reason && removal.reason.trim()) return removal.reason.trim();
  if ((CASE_REMOVAL_REASONS as readonly string[]).includes(removal.code)) {
    return channelModerationText(language, `code.${removal.code as CaseRemovalReason}`);
  }
  return '';
}

/**
 * The place of a removed channel post: its sentence and date for everybody,
 * and the reason only when the server gave it (author or chapter staff).
 */
export function RemovedChannelPostView({
  removedAt,
  removal = null,
}: {
  removedAt: string;
  removal?: ChannelPostRemovalInfo | null;
}) {
  const theme = useTheme();
  const { language } = useNativeUi();
  const { formatMoment } = useNativeGroupClock();
  const when = formatMoment(removedAt);
  const reason = removalReasonWords(language, removal);
  const line = when
    ? `${channelModerationText(language, 'removed')} · ${when}`
    : channelModerationText(language, 'removed');
  return (
    <View accessible accessibilityRole="text" style={styles.removedBlock}>
      <Text style={[styles.removedLine, { color: theme.mutedForeground }]}>{line}</Text>
      {reason ? (
        <Text style={[styles.removedReason, { color: theme.foreground }]}>
          {channelModerationText(language, 'removedReason', { reason })}
        </Text>
      ) : null}
    </View>
  );
}

/** Under a removed topic title: confirmation when removed now, and why for starter/staff. */
export function RemovedTopicTitleNote({
  removedNow = false,
  removal = null,
}: {
  removedNow?: boolean;
  removal?: ChannelTitleRemovalInfo | null;
}) {
  const theme = useTheme();
  const { language } = useNativeUi();
  const reason = removalReasonWords(language, removal);
  if (!removedNow && !reason) return null;
  return (
    <View style={styles.removedBlock}>
      {removedNow ? (
        <Text accessibilityLiveRegion="polite" style={[styles.removedLine, { color: theme.mutedForeground }]}>
          {channelModerationText(language, 'topicTitle.removed')}
        </Text>
      ) : null}
      {reason ? (
        <Text style={[styles.removedReason, { color: theme.foreground }]}>
          {channelModerationText(language, 'removedReason', { reason })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  choices: { gap: spacing.xs },
  textarea: {
    minHeight: 96,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    fontSize: 16,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
  noteArea: { minHeight: 72 },
  limitLine: { fontSize: 13, lineHeight: 18, ...typeface.body },
  checkboxRow: {
    minHeight: minimumTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  checkboxLabel: { flex: 1, fontSize: 15, lineHeight: 21, ...typeface.control },
  footerButtons: { gap: spacing.sm },
  removedBlock: { gap: spacing.xs, paddingVertical: spacing.xs },
  removedLine: { fontSize: 15, lineHeight: 21, ...typeface.body, fontStyle: 'italic' },
  removedReason: { fontSize: 14, lineHeight: 20, ...typeface.bodyMedium },
});
