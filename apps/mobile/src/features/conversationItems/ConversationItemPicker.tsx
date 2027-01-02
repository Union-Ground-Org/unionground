import { useEffect, useRef, useState, type RefObject } from 'react';
import { Pressable, StyleSheet, View, type View as NativeView } from 'react-native';

import { BottomSheet } from '../../components/BottomSheet';
import { Text, TextInput } from '../../components/Text';
import { Body, Button } from '../../components/ui';
import type { ConversationItemsApi, NamedItem, NamedItemKind, NamedItemPage } from '../../lib/conversationNamedItems';
import { useNativeUi } from '../../lib/useNativeUi';
import { useTheme } from '../../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../../theme/tokens';
import { typeface } from '../../theme/typeface';

// #14123: + in a conversation's message
// field opens this searchable list of the tasks and saved forms the person may
// open, with All, Tasks and Forms. A person whose worn role does not open
// tasks gets forms only, so no task kind is offered that would show nothing.
// Each search, kind or page is one read; an answer to an earlier one is
// dropped, and a failed read says so with Retry.

const EMPTY: NamedItemPage = { items: [], nextCursor: null };

export function ConversationItemPicker({ open, api, mayOpenTasks, onPick, onClose, onClosed, returnFocusRef }: {
  open: boolean;
  api: ConversationItemsApi | null;
  mayOpenTasks: boolean;
  onPick: (item: NamedItem) => void;
  onClose: () => void;
  onClosed?: () => void;
  returnFocusRef?: RefObject<NativeView | null>;
}) {
  const theme = useTheme();
  const { t, language } = useNativeUi();
  const kinds: (NamedItemKind | null)[] = mayOpenTasks ? [null, 'task', 'form'] : ['form'];
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<NamedItemKind | null>(mayOpenTasks ? null : 'form');
  const [page, setPage] = useState<NamedItemPage>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const epoch = useRef(0);
  const shownKind = kinds.includes(kind) ? kind : kinds[0] ?? 'form';
  const load = async (cursor: string | null, append: boolean) => {
    if (!api) return;
    const request = ++epoch.current;
    setLoading(true); setFailed(false);
    try {
      const next = await api.items({ query: query.trim(), kind: shownKind, cursor, language });
      if (request !== epoch.current) return;
      setPage((previous) => ({ items: append ? [...previous.items, ...next.items] : next.items, nextCursor: next.nextCursor }));
    } catch {
      if (request !== epoch.current) return;
      if (!append) setPage(EMPTY);
      setFailed(true);
    } finally {
      if (request === epoch.current) setLoading(false);
    }
  };
  useEffect(() => {
    if (!open) return undefined;
    setPage(EMPTY);
    void load(null, false);
    return () => { epoch.current += 1; };
    // The search, the kind, the language and the calls own this read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, api, query, shownKind, language, revision]);
  const kindWord = (value: NamedItemKind | null) => (value === 'task' ? t('Tasks') : value === 'form' ? t('Forms') : t('All'));
  return (
    <BottomSheet open={open} title={t('Choose a task or form')} onClose={onClose} onClosed={onClosed} returnFocusRef={returnFocusRef} testID="conversation-item-picker">
      <View style={styles.body}>
        <TextInput
          accessibilityLabel={t('Search tasks and forms')}
          placeholder={t('Search tasks and forms')}
          placeholderTextColor={theme.quietForeground}
          value={query}
          maxLength={100}
          onChangeText={setQuery}
          keyboardAppearance={theme.appearance}
          selectionColor={theme.primary}
          style={[styles.search, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
        />
        {kinds.length > 1 ? (
          <View accessibilityRole="radiogroup" accessibilityLabel={t('Choose a task or form')} style={styles.kinds}>
            {kinds.map((value) => <Button key={value ?? 'all'} label={kindWord(value)} selected={shownKind === value} variant="quiet" onPress={() => setKind(value)} fitWords />)}
          </View>
        ) : null}
        {loading && page.items.length === 0 ? <Body muted accessibilityRole="text">{t('Loading…')}</Body> : null}
        {failed ? (
          <View style={styles.failure}>
            <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t('These items could not be loaded. Retry to check your current access.')}</Body>
            <Button label={t('Retry')} variant="secondary" onPress={() => setRevision((value) => value + 1)} />
          </View>
        ) : null}
        {!loading && !failed && page.items.length === 0 ? <Body muted>{t('No matching tasks or forms.')}</Body> : null}
        {page.items.map((item) => (
          <Pressable
            key={`${item.kind}:${item.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${item.kind === 'task' ? t('Task') : t('Form')}, ${item.title}`}
            onPress={() => { onPick(item); onClose(); }}
            style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.muted : theme.card }]}
          >
            <Text style={[styles.rowKind, { color: theme.mutedForeground }]}>{item.kind === 'task' ? t('Task') : t('Form')}</Text>
            <Text style={[styles.rowTitle, { color: theme.cardForeground }]}>{item.title}</Text>
          </Pressable>
        ))}
        {page.nextCursor && !failed ? <Button label={t('Show more')} variant="secondary" busy={loading} onPress={() => { void load(page.nextCursor, true); }} /> : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.sm },
  search: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16, lineHeight: 22 },
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  failure: { gap: spacing.xs },
  row: { minHeight: minimumTouchTarget, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, justifyContent: 'center' },
  rowKind: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  rowTitle: { fontSize: 16, lineHeight: 21, ...typeface.controlStrong },
});
