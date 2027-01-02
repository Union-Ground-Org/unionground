import { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/Text';

import { DockedActions } from '../components/KeyboardActionDock';
import { useKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { LengthCounter } from '../components/LengthCounter';
import { Body, Heading } from '../components/ui';
import { PressableScale } from '../components/PressableScale';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { nativeChapterText } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { useMemberChapterLabel } from '../services/memberSwitches';
import { WorkFilterPresets, workFilterArchiveKey, WORK_FILTER_LIMIT, WORK_FILTER_NAME_LIMIT } from '../services/workFilterPresets';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';
/** Mounted with the exact scope as its React key; no previous scope can paint here. */
export function WorkFilterPresetsCard({ scope, query, onQuery }: { scope: string; query: string; onQuery: (query: string) => void }) {
  const { catalogLabel, language, t } = useNativeUi();
  const chapterTerm = useMemberChapterLabel(language === 'en');
  const theme = useTheme();
  const [store] = useState(() => new WorkFilterPresets(scope));
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [name, setName] = useState('');
  const nameHint = t('Up to {count} characters. Pasted text beyond the limit is cut.', { count: WORK_FILTER_NAME_LIMIT });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const nameReveal = useKeyboardRevealBlocks()('name', { dock: true });
  const message = state.message ? catalogLabel(state.message) : null;
  const announce = useAccessibilityAnnouncementQueue(scope);
  useEffect(() => { void store.load(); }, [store]);
  useEffect(() => { if (message) return announce(message); }, [message, announce]);
  const save = async () => {
    if (await store.change(renaming ? 'rename' : 'save', name, query, renaming ?? '')) {
      setName(''); setRenaming(null);
    }
  };
  const nameActions = <>
    <WorkFilterButton label={t(state.saving ? 'Saving filter…' : renaming ? 'Save new name' : 'Save current filter')}
      disabled={!state.ready || state.saving} disabledReason={state.saving ? t('Saving filter…') : state.message ? t('Retry saved filters') : t('Loading saved filters…')} onPress={() => { void save(); }} />
    {renaming ? <WorkFilterButton label={t('Cancel rename')} onPress={() => { setName(''); setRenaming(null); }} /> : null}
  </>;
  return <View style={styles.group}>
    <Heading level={3}>{t('Saved filters · {count}/{limit}', { count: state.presets.length, limit: WORK_FILTER_LIMIT })}</Heading>
    <Body muted>{nativeChapterText(t('Personal to this account and campaign on this device. Apply a filter to the current campaign list.'), chapterTerm, language)}</Body>
    <View accessibilityRole="radiogroup" accessibilityLabel={nativeChapterText(t('Saved campaign-work filters'), chapterTerm, language)}>
    {state.presets.map((preset) => {
      const selected = query.trim().toLowerCase() === preset.query.toLowerCase();
      return <View key={preset.name} style={styles.group}>
        <WorkFilterButton label={t(selected ? 'Selected: {name}' : 'Apply {name}', { name: preset.name })} selected={selected}
          onPress={() => onQuery(preset.query)} />
        <View style={styles.actions}>
          <WorkFilterButton label={t('Rename {name}', { name: preset.name })} pending={state.saving}
            onPress={() => { setName(preset.name); setRenaming(preset.name); }} />
          <WorkFilterButton label={t('Archive {name}', { name: preset.name })} pending={state.saving}
            onPress={() => { void store.change('archive', preset.name).then((saved) => {
              if (saved && renaming === preset.name) { setName(''); setRenaming(null); }
            }); }} />
        </View>
      </View>;
    })}
    </View>
    {/* #12809 (ios-advisor-364, ios-admin-346): a bold field label that
        names the field as screen readers do, an example in the empty field,
        and the 1 pt outline of the other text fields on the page. */}
    <Text style={[styles.label, { color: theme.foreground }]}>{renaming ? t('New name for {name}', { name: renaming }) : t('Saved filter name')}</Text>
    {/* The limit line is read before typing, above the field (#10653). The
        field then lifts its own block, Save and the outcome included, above
        the keyboard: iOS lifts only the focused field, and with the limit
        line between them Save stayed under the keyboard (#11056). The block
        starts at the field so that at the largest text size it still fits
        between the page's top and the keyboard. */}
    <Body muted>{nameHint}</Body>
    <View {...nameReveal.block} style={styles.group}>
    <TextInput accessibilityLabel={renaming ? t('New name for {name}', { name: renaming }) : t('Saved filter name')}
      accessibilityHint={nameHint}
      keyboardAppearance={theme.appearance}
      placeholder={renaming ? undefined : t('For example, {value}', { value: t('Overdue') })} placeholderTextColor={theme.quietForeground}
      value={name} onChangeText={setName} maxLength={WORK_FILTER_NAME_LIMIT} editable={!state.saving}
      ref={nameReveal.field.ref} onFocus={() => { setFocused(true); nameReveal.field.onFocus(); }} onBlur={() => { setFocused(false); nameReveal.field.onBlur(); }}
      style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: focused ? theme.ring : theme.border }]} />
    <LengthCounter value={name} max={WORK_FILTER_NAME_LIMIT} />
    {/* #11096: when the page cannot lift these clear of the keyboard, they
        dock on its top edge and these copies are hidden from screen readers. */}
    <View {...nameReveal.hiddenWhileDocked} style={styles.group}>{nameActions}</View>
    <DockedActions docked={nameReveal.docked}>{nameActions}</DockedActions>
    {!state.ready && !state.message ? <Body muted>{t('Loading saved filters…')}</Body> : null}
    {!state.ready && state.message ? <WorkFilterButton label={t('Retry saved filters')} onPress={() => { void store.load(); }} /> : null}
    {message ? <Body accessibilityRole="alert">{message}</Body> : null}
    </View>
    {state.ready ? <>
      <WorkFilterButton label={t(archiveOpen ? 'Hide archived filters' : 'Show archived filters')}
        onPress={() => { setArchiveOpen((open) => !open); setRemoving(null); }} />
      {archiveOpen ? <View style={styles.group}>
        <Heading level={3}>{t('Archived filters')}</Heading>
        <Body muted>{t('Space for archived filters on this device is limited. You can permanently delete an archived filter to make room.')}</Body>
        {state.archived.length === 0 ? <Body muted>{t('No archived filters.')}</Body> : null}
        {state.archived.map((preset) => {
          const key = workFilterArchiveKey(preset);
          const duplicateName = state.archived.some((other) => other !== preset && other.name === preset.name);
          return <View key={key} style={styles.group}>
            <Body>{duplicateName ? t('{name} (search: {query})', preset) : preset.name}</Body>
            {removing === key ? <>
              <Body accessibilityRole="alert">{t(duplicateName
                ? 'Permanently delete {name}: {query}? This filter cannot be restored afterward.'
                : 'Permanently delete {name}? This filter cannot be restored afterward.', preset)}</Body>
              <View style={styles.actions}>
                <WorkFilterButton label={t('Cancel')} onPress={() => setRemoving(null)} />
                <WorkFilterButton label={t('Confirm permanent deletion')} pending={state.saving}
                  onPress={() => { void store.change('purge', preset.name, preset.query).then((saved) => {
                    if (saved) setRemoving((current) => current === key ? null : current);
                  }); }} />
              </View>
            </> : <View style={styles.actions}>
              <WorkFilterButton label={t(duplicateName ? 'Restore filter {name}: {query}' : 'Restore filter {name}', preset)} pending={state.saving}
                onPress={() => { void store.change('restore', preset.name, preset.query); }} />
              <WorkFilterButton label={t(duplicateName ? 'Permanently delete {name}: {query}' : 'Permanently delete {name}', preset)} pending={state.saving}
                onPress={() => setRemoving(key)} />
            </View>}
          </View>;
        })}
      </View> : null}
    </> : null}
  </View>;
}

export function WorkFilterButton({ label, disabled = false, disabledReason, pending = false, selected, onPress }: {
  label: string; disabled?: boolean; disabledReason?: string; pending?: boolean; selected?: boolean; onPress: () => void;
}) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const announce = useAccessibilityAnnouncementQueue(label);
  const blocked = disabled || pending;
  const reason = blocked ? disabledReason ?? t('Wait for the current action to finish.') : '';
  const background = blocked ? theme.muted : selected ? theme.primary : theme.secondary;
  const foreground = blocked ? theme.mutedForeground : selected ? theme.primaryForeground : theme.secondaryForeground;
  // Focus ring comes from the shared PressableScale (#14602) so Android never
  // draws a second border ring inside the 3dp outer outline.
  return <><PressableScale accessibilityRole={selected === undefined ? 'button' : 'radio'}
    accessibilityLabel={label} accessibilityState={{ selected, disabled: blocked, busy: pending }} accessibilityHint={reason || undefined}
    onPress={blocked ? () => announce(reason) : onPress}
    style={[styles.button, { backgroundColor: background, borderColor: theme.border }]}>
    <Text style={[styles.buttonText, { color: foreground }]}>{label}</Text>
  </PressableScale>
    {reason ? <Body muted>{reason}</Body> : null}
  </>;
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
  button: { minHeight: minimumTouchTarget, minWidth: minimumTouchTarget, borderWidth: 2,
    borderRadius: radii.md, padding: spacing.sm, justifyContent: 'center', alignItems: 'center' },
  buttonText: { fontSize: 16, ...typeface.control },
});
