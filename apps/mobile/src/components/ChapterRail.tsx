import { ReasonedPressable } from './ReasonedPressable';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Animated, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Modal } from './AdaptiveModal';
import { Text, TextInput } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { channelStore } from '../data/demoChannels';
import { chapterOfficeLabels } from '../lib/chapterAdministrationCopy';
import { LIVE_STAFF_ROLE_LABELS } from '../lib/hatFunctions';
import { unconfirmedMessagesWait, unsentWordsWait } from '../lib/leftWords';
import { useReduceMotion } from '../lib/reduceMotion';
import { haptics } from '../services/haptics';
import { useApp } from '../state/AppProvider';
import { useNativeUi } from '../lib/useNativeUi';
import { overlayDim } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget } from '../theme/tokens';
import { ChapterListNotice } from './ChapterListNotice';
import { SwipeDownKeyboardDismiss } from './SwipeDownKeyboardDismiss';

import { typeface } from '../theme/typeface';
// The redesign's Discord-style campaign switcher: an organizer may support
// several campaigns, shown as rounded-square rail tiles, then a white panel
// with who's online and channel shortcuts. Seeded demo data, like
// src/data/demoChannels.ts: the codes follow PREVIEW_CHAPTERS in
// src/data/preview.ts, and every campaign is fictional.
const RAIL_WIDTH = 330;

const CHAPTERS = [
  { key: 'hbv', label: 'HBV', selected: true },
  { key: 'nct', label: 'NCT' },
  { key: 'mdc', label: 'MDC' },
];

const PEOPLE = [
  { init: 'MR', name: 'Maria', on: true },
  { init: 'DW', name: 'Dana', on: true },
  { init: 'AC', name: 'Aisha', on: true },
  { init: 'JB', name: 'Jerome', on: false },
];

const PREVIEW_SWATCHES = [
  ['primary', 'primaryForeground'],
  ['compass', 'compassForeground'],
  ['accent', 'accentForeground'],
  ['secondary', 'secondaryForeground'],
] as const;

const LIVE_RAIL_ES = {
  'Your campaigns': 'Tus campañas',
  'Switching checks your access and loads this campaign’s records.': 'Al cambiar de campaña, se verifica tu acceso y se cargan los registros de la campaña elegida.',
  'Search campaigns': 'Buscar campañas',
  'No matching campaign': 'No se encontró ninguna campaña',
  'Only active memberships are searchable here.': 'Aquí solo puedes buscar campañas donde tienes una membresía activa.',
  'No active campaign membership': 'Sin membresía activa en una campaña',
  'You’re not in a campaign yet. Your organization’s Admin can add you to one.': 'Aún no perteneces a una campaña. Quien sea Administrador/a de tu organización puede agregarte a una.',
  'Jump to a channel…': 'Ir a un canal…',
  'ONLINE NOW': 'EN LÍNEA AHORA',
  CHANNELS: 'CANALES',
  'No channels match that search': 'Ningún canal coincide con esa búsqueda',
  'Clear the search to see every channel your role can open.': 'Borra la búsqueda para ver todos los canales que tu rol puede abrir.',
  'Invites are managed by campaign Admins': 'Las invitaciones las gestiona quien sea Administrador/a de la campaña',
  // Record 14689, area 4: the rail badge's name for a screen reader.
  '{chapter} campaign': 'Campaña {chapter}',
  current: 'actual',
  'preview only. Sign in to switch campaigns': 'solo vista previa. Inicia sesión para cambiar de campaña',
  'wait while the campaign changes': 'espera mientras cambia la campaña',
  'Current campaign': 'Campaña actual',
  'Recent campaign': 'Campaña reciente',
  'Your campaign': 'Tu campaña',
  'current campaign': 'campaña actual',
  'switch campaign': 'cambiar a esta campaña',
  "We couldn't switch to that campaign. Refresh your campaign list and try again.": 'No pudimos cambiar a esa campaña. Actualiza la lista de campañas e inténtalo de nuevo.',
  'We couldn\'t change the campaign pin. Refresh your campaign list and try again.': 'No pudimos cambiar la campaña fijada. Actualiza la lista de campañas e inténtalo de nuevo.',
  'You have words you did not send.': 'Tienes palabras que no enviaste.',
  'If you switch, they are gone.': 'Si cambias de campaña, se pierden.',
  'If you switch, they are gone. So is a message we have not confirmed yet.': 'Si cambias de campaña, se pierden. También se pierde un mensaje que aún no hemos confirmado.',
  'We have not confirmed yet that a message of yours was sent.': 'Aún no hemos confirmado que se envió un mensaje tuyo.',
  'If you switch, this phone no longer keeps it. Check its chat first.': 'Si cambias de campaña, este teléfono ya no lo guarda. Revisa antes la conversación.',
  'Switching refreshes every role and record for that campaign.': 'Al cambiar se actualizan todos los roles y registros de esa campaña.',
  'This account currently belongs to one campaign. Additional active campaign memberships will appear here automatically.': 'Esta cuenta pertenece por ahora a una campaña. Otras campañas activas aparecerán aquí automáticamente.',
  'Harborview Care United': 'Harborview Care United',
  Stay: 'Quedarme',
  Switch: 'Cambiar',
  Pin: 'Fijar',
  Unpin: 'Desfijar',
  'This account currently belongs to one campaign. Additional active memberships will appear here automatically.': 'Esta cuenta pertenece a una sola campaña. Si te agregan a otras campañas, aparecerán aquí automáticamente.',
};

export function ChapterRail({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const theme = useTheme();
  const { catalogLabel, language, t } = useNativeUi();
  const liveLabel = (text: keyof typeof LIVE_RAIL_ES) => language === 'es' ? LIVE_RAIL_ES[text] : text;
  const reduceMotion = useReduceMotion();
  const { chapterMemberships, mode, previewHat, resumeDraftReads, refreshChapterMemberships, setChapterPinned, switchChapter } = useApp();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [busyChapter, setBusyChapter] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [listRead, setListRead] = useState<'ready' | 'failed' | 'reading again'>('ready');
  const newestListRead = useRef(0);
  useSyncExternalStore(channelStore.subscribe, channelStore.getVersion);
  const shift = useRef(new Animated.Value(-RAIL_WIDTH)).current;
  const scrim = useRef(new Animated.Value(0)).current;
  const refreshMembershipsRef = useRef(refreshChapterMemberships);

  useEffect(() => {
    refreshMembershipsRef.current = refreshChapterMemberships;
  }, [refreshChapterMemberships]);

  // A list that could not be read stays as it is, and the rail says so.
  const readList = useCallback(() => {
    const read = ++newestListRead.current;
    const settle = (next: 'ready' | 'failed') => { if (read === newestListRead.current) setListRead(next); };
    setListRead((now) => (now === 'ready' ? now : 'reading again'));
    refreshMembershipsRef.current().then(() => settle('ready'), () => settle('failed'));
  }, []);

  useEffect(() => {
    // Opening the rail re-reads the active memberships: a campaign revoked
    // since the last dashboard load must not appear as switchable or pinnable.
    // Publishing that read changes the provider callback; keep the opening
    // keyed on visibility and mode so its own result cannot start another read.
    if (!open || mode !== 'authenticated') return;
    readList();
  }, [mode, open, readList]);

  useEffect(() => {
    const destination = open ? 0 : -RAIL_WIDTH;
    if (reduceMotion) {
      shift.setValue(destination);
      scrim.setValue(open ? 1 : 0);
      return;
    }
    Animated.parallel([
      Animated.timing(shift, { toValue: destination, duration: 260, useNativeDriver: true }),
      Animated.timing(scrim, { toValue: open ? 1 : 0, duration: 240, useNativeDriver: true }),
    ]).start();
  }, [open, reduceMotion, scrim, shift]);

  const allChannels = channelStore.channels().filter((channel) => previewHat !== 'member' || !channel.locked);
  const visibleChannels = allChannels
    .filter((channel) => channel.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const unreadMessages = allChannels.reduce((total, channel) => total + channel.unread, 0);
  const live = mode === 'authenticated';
  const liveChapters = chapterMemberships.filter((chapter) => (
    chapter.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    || (chapter.region ?? '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  ));
  const previewChapters = CHAPTERS.map((chapter, index) => {
    const [backgroundToken, foregroundToken] = PREVIEW_SWATCHES[index]!;
    return {
      ...chapter,
      background: theme[backgroundToken],
      foreground: theme[foregroundToken],
    };
  });
  const previewPeople = PEOPLE.map((person, index) => {
    const [backgroundToken, foregroundToken] = PREVIEW_SWATCHES[index]!;
    return {
      ...person,
      background: theme[backgroundToken],
      foreground: theme[foregroundToken],
    };
  });
  const railChapters = live
    ? chapterMemberships.map((chapter) => ({
      key: chapter.chapterID,
      label: chapter.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase().slice(0, 3) || 'PSG',
      background: chapter.selected ? theme.primary : theme.secondary,
      foreground: chapter.selected ? theme.primaryForeground : theme.secondaryForeground,
      selected: chapter.selected,
    }))
    : previewChapters;

  async function chooseChapter(chapterID: string) {
    setBusyChapter(chapterID);
    setActionError(null);
    try {
      await switchChapter(chapterID);
      onClose();
    } catch {
      // A refusal usually means the membership is no longer active (revoked
      // mid-session). Re-read the authorized list so the stale row leaves the
      // rail now instead of at the next cold start.
      readList();
      setActionError(liveLabel("We couldn't switch to that campaign. Refresh your campaign list and try again."));
    } finally {
      setBusyChapter(null);
    }
  }

  // Half-written messages, and sent ones that were never confirmed, belong to
  // the open union and end with it (resumeDraftHolder.ts), so the person is
  // asked before they are lost. The question names no chat and no words.
  function askChapter(chapterID: string) {
    const unsent = unsentWordsWait();
    const unconfirmed = unconfirmedMessagesWait();
    if (!unsent && !unconfirmed) { void chooseChapter(chapterID); return; }
    Alert.alert(liveLabel(unsent ? 'You have words you did not send.' : 'We have not confirmed yet that a message of yours was sent.'),
      liveLabel(!unsent ? 'If you switch, this phone no longer keeps it. Check its chat first.'
        : unconfirmed ? 'If you switch, they are gone. So is a message we have not confirmed yet.' : 'If you switch, they are gone.'), [
      { text: liveLabel('Stay'), style: 'cancel' },
      { text: liveLabel('Switch'), style: 'destructive', onPress: () => { void chooseChapter(chapterID); } },
    ]);
  }

  async function togglePin(chapterID: string, pinned: boolean) {
    setBusyChapter(chapterID);
    setActionError(null);
    try {
      await setChapterPinned(chapterID, !pinned);
    } catch {
      // A refused pin means the membership is no longer active; re-read the
      // list so the row leaves the rail like a refused switch does.
      readList();
      setActionError(liveLabel("We couldn't change the campaign pin. Refresh your campaign list and try again."));
    } finally {
      setBusyChapter(null);
    }
  }

  return (
    <Modal visible={open} transparent animationType="none" onRequestClose={onClose}>
      <SwipeDownKeyboardDismiss>
        {/* A11Y-UG-NATIVE-CHAPTER-RAIL-CLOSE-IGNORES-ASSISTIVE-PRESS-20261111:
            the only close control used to be the full-screen dimmed backdrop.
            VoiceOver and TalkBack activate an element at its centre, which
            the rail panel covers, so an assistive press never reached it.
            The backdrop is now touch-only; the visible Close button in the
            panel is the accessible way out, the iPhone escape gesture closes
            the rail, and Android Back still does (onRequestClose). */}
        <View style={styles.overlay} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: scrim }]}>
          <Pressable accessible={false} importantForAccessibility="no" style={[StyleSheet.absoluteFill, styles.scrim]} onPress={onClose} />
        </Animated.View>
        <Animated.View style={[styles.railwrap, { transform: [{ translateX: shift }] }]}>
          <View style={[styles.rail, { paddingTop: insets.top + 10, backgroundColor: theme.muted }]}>
            {railChapters.map((chapter) => {
              // Preview tiles are seeded demo campaigns: switching needs a signed-in
              // session, so they are disabled (not inert buttons) and a
              // non-current one says so, with a dashed frame as the visual cue.
              const previewOnly = !live && !chapter.selected;
              const inert = !live || chapter.selected === true || busyChapter !== null;
              return (
                // blocked-control: the label names why (current chapter, a chapter change in progress, or preview only with sign in to switch); the dashed frame marks a preview tile
                <Pressable
                  key={chapter.key}
                  accessibilityRole="button"
                  // Record 14723: a function replacement, so "$&" or "$1" in a chapter name stays as typed.
                  accessibilityLabel={[liveLabel('{chapter} campaign').replace('{chapter}', () => chapter.label), chapter.selected ? liveLabel('current') : previewOnly ? liveLabel('preview only. Sign in to switch campaigns') : busyChapter !== null ? liveLabel('wait while the campaign changes') : null].filter(Boolean).join(', ')}
                  accessibilityState={{ disabled: inert, selected: chapter.selected === true }}
                  disabled={inert}
                  onPress={() => { if (live) askChapter(chapter.key); }}
                  style={[styles.ritemFrame, chapter.selected ? { borderColor: theme.primary } : previewOnly ? { borderColor: theme.border, borderStyle: 'dashed' } : null]}
                >
                  <View style={[styles.ritem, { backgroundColor: chapter.background, borderColor: theme.primary }]}>
                    <Text style={[styles.ritemText, { color: chapter.foreground }]}>{chapter.label}</Text>
                    {chapter.selected && unreadMessages > 0 ? (
                      <View style={[styles.rbadge, { backgroundColor: theme.destructive, borderColor: theme.muted }]}><Text style={[styles.rbadgeText, { color: theme.destructiveForeground }]}>{unreadMessages}</Text></View>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
            {!live ? (
              <View accessible accessibilityLabel={t('Additional fictional campaigns appear after onboarding')} style={[styles.radd, { backgroundColor: theme.card }]}>
                <Ionicons name="business-outline" size={19} color={theme.primary} />
              </View>
            ) : null}
          </View>
          <View style={[styles.panel, { backgroundColor: theme.card }]}>
            <ScrollView contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 20 }} showsVerticalScrollIndicator={false}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('Close campaign rail')}
                onPress={onClose}
                style={styles.closeButton}
              >
                <Ionicons name="close" size={22} color={theme.cardForeground} />
              </Pressable>
              {live ? (
                <>
                  <View style={styles.panelTitleRow}>
                    <View>
                      <Text style={[styles.panelTitle, { color: theme.cardForeground }]}>{liveLabel('Your campaigns')}</Text>
                      <Text style={[styles.liveSub, { color: theme.mutedForeground }]}>{liveLabel('Switching refreshes every role and record for that campaign.')}</Text>
                    </View>
                  </View>
                  {/* Another read may have confirmed the list since. */}
                  <ChapterListNotice failed={listRead !== 'ready' && resumeDraftReads?.memberships !== true} busy={listRead === 'reading again'} onRetry={readList} onLeave={onClose} />
                  {busyChapter !== null ? <Text style={{ color: theme.mutedForeground }}>{t('Wait for the current action to finish.')}</Text> : null}
                  {chapterMemberships.length > 1 ? (
                    <View style={[styles.search, { backgroundColor: theme.secondary }]}>
                      <Ionicons name="search" size={15} color={theme.mutedForeground} />
                      <TextInput
                        accessibilityLabel={t('Search your campaigns')}
                        keyboardAppearance={theme.appearance}
                        placeholder={liveLabel('Search campaigns')}
                        placeholderTextColor={theme.quietForeground}
                        value={query}
                        onChangeText={setQuery}
                        style={[styles.searchInput, { color: theme.foreground }]}
                      />
                    </View>
                  ) : null}
                  {actionError ? <Text accessibilityRole="alert" style={[styles.error, { color: theme.destructiveForeground, backgroundColor: theme.destructive }]}>{actionError}</Text> : null}
                  {chapterMemberships.length === 0 ? (
                    <View style={[styles.liveEmpty, { backgroundColor: theme.secondary }]}>
                      <Ionicons name="shield-outline" size={24} color={theme.mutedForeground} />
                      <Text style={[styles.liveEmptyTitle, { color: theme.foreground }]}>{liveLabel('No active campaign membership')}</Text>
                      <Text style={[styles.liveSub, { color: theme.mutedForeground }]}>{liveLabel('You’re not in a campaign yet. Your organization’s Admin can add you to one.')}</Text>
                    </View>
                  ) : liveChapters.length === 0 ? (
                    <View style={[styles.liveEmpty, { backgroundColor: theme.secondary }]}>
                      <Text style={[styles.liveEmptyTitle, { color: theme.foreground }]}>{liveLabel('No matching campaign')}</Text>
                      <Text style={[styles.liveSub, { color: theme.mutedForeground }]}>{liveLabel('Only active memberships are searchable here.')}</Text>
                    </View>
                  ) : (
                    liveChapters.map((chapter) => (
                      <View key={chapter.chapterID} style={[styles.liveChapter, { borderBottomColor: theme.border }, chapter.selected ? [styles.liveChapterSelected, { backgroundColor: theme.secondary }] : null]}>
                        <ReasonedPressable
                          accessibilityRole="button"
                          accessibilityLabel={`${chapter.name}, ${liveLabel(chapter.selected ? 'current campaign' : 'switch campaign')}`}
                          disabled={chapter.selected || busyChapter !== null} disabledReason={chapter.selected ? liveLabel('Current campaign') : t('Wait for the current action to finish.')} reasonShown
                          onPress={() => askChapter(chapter.chapterID)}
                          style={styles.liveChapterMain}
                        >
                          <View style={[styles.liveMark, { backgroundColor: chapter.selected ? theme.primary : theme.muted }]}>
                            <Text style={[styles.liveMarkText, { color: chapter.selected ? theme.primaryForeground : theme.mutedForeground }]}>
                              {chapter.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase().slice(0, 3) || 'PSG'}
                            </Text>
                          </View>
                          <View style={styles.liveChapterCopy}>
                            <Text style={[styles.liveChapterName, { color: theme.foreground }]}>{chapter.name}</Text>
                            <Text style={[styles.liveSub, { color: theme.mutedForeground }]} numberOfLines={2}>
                              {liveLabel(chapter.selected ? 'Current campaign' : chapter.lastSelectedAt ? 'Recent campaign' : 'Your campaign')}
                              {chapter.region ? ` · ${chapter.region}` : ''}
                            </Text>
                            <Text style={[styles.roleLine, { color: theme.primary }]}>{[...chapter.roles.map((role) => catalogLabel(LIVE_STAFF_ROLE_LABELS[role])), ...chapterOfficeLabels(chapter, language)].join(' · ') || t('Worker')}</Text>
                          </View>
                        </ReasonedPressable>
                        <ReasonedPressable
                          accessibilityRole="button"
                          accessibilityLabel={`${liveLabel(chapter.pinned ? 'Unpin' : 'Pin')} ${chapter.name}`}
                          disabled={busyChapter !== null} disabledReason={t('Wait for the current action to finish.')} reasonShown
                          hitSlop={8}
                          onPress={() => void togglePin(chapter.chapterID, chapter.pinned)}
                          style={styles.pinButton}
                        >
                          <Ionicons name={chapter.pinned ? 'star' : 'star-outline'} size={20} color={chapter.pinned ? theme.primary : theme.mutedForeground} />
                        </ReasonedPressable>
                      </View>
                    ))
                  )}
                  {chapterMemberships.length === 1 ? (
                    <Text style={[styles.singleNote, { color: theme.mutedForeground }]}>{liveLabel('This account currently belongs to one campaign. Additional active campaign memberships will appear here automatically.')}</Text>
                  ) : null}
                </>
              ) : (
                <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('Open Harborview Care United campaign')}
                onPress={() => { void haptics.select(); onClose(); router.push('/campaign'); }}
                style={styles.panelTitleRow}
              >
                <Text style={[styles.panelTitle, { color: theme.cardForeground }]}>{liveLabel('Harborview Care United')}</Text>
                <Ionicons name="chevron-forward" size={16} color={theme.mutedForeground} />
              </Pressable>
              <View style={[styles.search, { backgroundColor: theme.secondary }]}>
                <Ionicons name="search" size={15} color={theme.mutedForeground} />
                <TextInput
                  accessibilityLabel={t('Search campaign channels')}
                  keyboardAppearance={theme.appearance}
                  placeholder={liveLabel('Jump to a channel…')}
                  placeholderTextColor={theme.quietForeground}
                  value={query}
                  onChangeText={setQuery}
                  style={[styles.searchInput, { color: theme.foreground }]}
                />
              </View>
              <Text style={[styles.sectionLabel, { color: theme.mutedForeground }]}>{liveLabel('ONLINE NOW')}</Text>
              <View style={styles.people}>
                {previewPeople.filter((person) => person.on).map((person) => (
                  <View key={person.init} style={styles.person}>
                    <View style={[styles.personAv, { backgroundColor: person.background, borderColor: theme.primary }]}>
                      <Text style={[styles.personInit, { color: person.foreground }]}>{person.init}</Text>
                      <View style={[styles.presence, { backgroundColor: theme.compass, borderColor: theme.card }]} />
                    </View>
                    <Text style={[styles.personName, { color: theme.mutedForeground }]}>{person.name}</Text>
                  </View>
                ))}
              </View>
              <Text style={[styles.sectionLabel, { color: theme.mutedForeground }]}>{liveLabel('CHANNELS')}</Text>
              {visibleChannels.map((channel) => (
                <Pressable
                  key={channel.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Open #${channel.name}${channel.unread ? `, ${channel.unread} unread` : ''}`}
                  onPress={() => { void haptics.select(); onClose(); router.push(`/channel/${channel.id}` as never); }}
                  style={({ pressed }) => [styles.channelRow, pressed ? { backgroundColor: theme.secondary } : null]}
                >
                  <View style={[styles.hash, { backgroundColor: theme.secondary }]}>
                    {channel.locked ? <Ionicons name="lock-closed" size={13} color={theme.mutedForeground} /> : <Text style={[styles.hashText, { color: theme.mutedForeground }]}>#</Text>}
                  </View>
                  <Text style={[styles.channelName, { color: theme.foreground }, channel.unread ? { ...typeface.controlStrong } : null]} numberOfLines={1}>{channel.name}</Text>
                  {channel.unread ? <View style={[styles.cnt, { backgroundColor: theme.primary }]}><Text style={[styles.cntText, { color: theme.primaryForeground }]}>{channel.unread}</Text></View> : null}
                </Pressable>
              ))}
              {/* B02a blocker: a query that matched nothing removed the whole
                  channel list and put nothing in its place, so the rail read
                  as broken rather than as empty. The sibling feature search
                  already answers this way; the rail now says the same thing in
                  the same grammar. */}
              {visibleChannels.length === 0 ? (
                <View style={[styles.liveEmpty, { backgroundColor: theme.secondary }]}>
                  <Text style={[styles.liveEmptyTitle, { color: theme.foreground }]}>{liveLabel('No channels match that search')}</Text>
                  <Text style={[styles.liveSub, { color: theme.mutedForeground }]}>{liveLabel('Clear the search to see every channel your role can open.')}</Text>
                </View>
              ) : null}
              <View accessible accessibilityLabel={t('Coworker invitations are managed by campaign Admins')} style={styles.channelRow}>
                <View style={[styles.hash, { backgroundColor: theme.secondary }]}><Ionicons name="person-add-outline" size={15} color={theme.primary} /></View>
                <Text style={[styles.channelName, { color: theme.primary, ...typeface.control }]}>{liveLabel('Invites are managed by campaign Admins')}</Text>
              </View>
                </>
              )}
            </ScrollView>
          </View>
        </Animated.View>
        </View>
      </SwipeDownKeyboardDismiss>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  scrim: { backgroundColor: overlayDim },
  railwrap: { position: 'absolute', top: 0, bottom: 0, left: 0, width: RAIL_WIDTH, flexDirection: 'row' },
  rail: { width: 76, alignItems: 'center', gap: 14, paddingBottom: 20 },
  ritemFrame: { borderRadius: 20, padding: 2, borderWidth: 3, borderColor: 'transparent' },
  ritem: { width: 52, height: 52, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  ritemText: { ...typeface.controlStrong, fontSize: 14 },
  rbadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 99,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  rbadgeText: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong },
  radd: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  panel: { flex: 1, borderTopRightRadius: 24, borderBottomRightRadius: 24, marginVertical: 8, overflow: 'hidden', paddingHorizontal: 18 },
  closeButton: { alignSelf: 'flex-end', width: minimumTouchTarget, height: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
  panelTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: minimumTouchTarget, marginBottom: 4 },
  panelTitle: { fontSize: 22, ...typeface.heading },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 99, minHeight: minimumTouchTarget, paddingHorizontal: 14, marginBottom: 16 },
  searchInput: { flex: 1, minHeight: minimumTouchTarget, fontSize: 13.5, ...typeface.control, paddingVertical: 0 },
  sectionLabel: { fontSize: 11, ...typeface.controlStrong, letterSpacing: 1.5, marginBottom: 9, marginTop: 6 },
  people: { flexDirection: 'row', gap: 14, marginBottom: 18 },
  person: { alignItems: 'center', gap: 6 },
  personAv: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  personInit: { ...typeface.controlStrong, fontSize: 15 },
  presence: { position: 'absolute', right: -2, bottom: -2, width: 12, height: 12, borderRadius: 6, borderWidth: 2.5 },
  personName: { fontSize: 11, lineHeight: 15, ...typeface.control },
  channelRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 12, minHeight: minimumTouchTarget },
  hash: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  hashText: { ...typeface.controlStrong, fontSize: 14 },
  channelName: { flex: 1, fontSize: 14.5, ...typeface.body },
  cnt: { borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 },
  cntText: { fontSize: 11, ...typeface.controlStrong },
  liveSub: { fontSize: 12.5, lineHeight: 18, ...typeface.bodyMedium, maxWidth: 205 },
  error: { borderRadius: 12, padding: 12, fontSize: 12.5, lineHeight: 18, ...typeface.control, marginBottom: 12 },
  liveEmpty: { alignItems: 'center', gap: 7, borderRadius: 16, padding: 22, marginTop: 8 },
  liveEmptyTitle: { fontSize: 15, lineHeight: 20, ...typeface.heading, textAlign: 'center' },
  liveChapter: { minHeight: 82, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center' },
  liveChapterSelected: { borderRadius: 16, borderBottomColor: 'transparent', paddingHorizontal: 8, marginBottom: 6 },
  liveChapterMain: { flex: 1, minHeight: 82, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  liveMark: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  liveMarkText: { fontSize: 12, ...typeface.controlStrong },
  liveChapterCopy: { flex: 1, gap: 1 },
  liveChapterName: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  roleLine: { fontSize: 11.5, lineHeight: 16, ...typeface.controlStrong },
  pinButton: { width: minimumTouchTarget, height: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
  singleNote: { fontSize: 12, lineHeight: 18, marginTop: 14 },
});
