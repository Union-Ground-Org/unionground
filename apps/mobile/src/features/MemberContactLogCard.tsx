import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { DateTimeField } from '../components/DateTimeField';
import { LengthCounter } from '../components/LengthCounter';
import { Text, TextInput } from '../components/Text';
import { Body, Button, Card, Heading, Notice } from '../components/ui';
import { useFormWords, useSavedAfterAll, type EndSend } from '../lib/formWords';
import { withReadDeadline } from '../lib/readDeadline';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { provesNothingSaved } from '../lib/typedTextStore';
import { useNativeUi } from '../lib/useNativeUi';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { businessRpc } from '../services/businessWriters';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { CASE_DRAFT_SCOPE, contactLogSurface, contactLogWritten, type ContactEntry, type ContactLogForm } from './caseRetainedDrafts';
import { ZonePicker } from './NativeGroupTimeZones';
import { MEMBER_CONTACTS_COPY } from '../lib/memberContactsCopy';
import { timeZoneChoices, zoneChoicesKeeping, zonePlaceLabel } from '../../../../src/lib/groupTimeZoneModel.js';
import { formatZoneInstant, isTimeZone, UNSET_GROUP_TIME_ZONE } from '../../../../src/lib/zoneTime.js';

// REQ-UNIONGROUND-STEWARD-MEMBER-CONTACT-LOG-PHONES-20261219 (#14782): the
// website's member contact log (src/features/memberContacts/MemberContactLog.jsx,
// #14668) on the phone case screen. One member's entries in the chapter Contact
// Log, read with list_member_contact_log and logged with save_chapter_contact_log
// (contact kind member). The server decides who may read and log: staff who
// cover the member, never the member. Words are the website's catalogue, kept
// as a phone copy (memberContactsCopy.ts) under the route catalogue budget. A
// failed save reads the list again before offering Try again, so a retry
// cannot log the contact twice; a refused save says why. The save has no
// read deadline, as on the website: a timer that does not stop the request
// could let a slow save land after the list was reread and Try again offered,
// and a retry would then log the contact twice (#14894).

type Channel = ContactLogForm['channel'];
export const CONTACT_CHANNELS: readonly Channel[] = ['phone', 'in_person', 'meeting', 'email', 'message', 'other'];
export const CONTACT_PURPOSE_MAX = 160;
export const CONTACT_NOTE_MAX = 4000;
const FUTURE_SLACK_MS = 5 * 60_000;

type Language = 'en' | 'es';
type Contact = { id: string; purpose: string; summary: string; channel: string; occurredAt: string; byYou: boolean; authorName: string; caseReference: string; textWithheld: boolean };
type ReadState = { status: 'loading' | 'ready' | 'failed' | 'absent'; contacts: Contact[]; canLog: boolean };
type Outcome = { tone: 'error' | 'status'; key: string; retry?: boolean };

// The form outlives the page (../lib/formWords.ts). `when` and `zone` are null
// while the form still follows the group clock.
const BLANK: ContactLogForm = { channel: 'phone', purpose: '', note: '', linkCase: true, when: null, zone: null, zonePicked: false, uncertain: null, tried: null, failed: null };
const holds = (contacts: readonly Contact[], entry: ContactEntry) => contacts.some((row) => row.byYou
  && Date.parse(row.occurredAt) === Date.parse(entry.at) && row.purpose === entry.purpose && row.summary === entry.note);

export function contactWords(language: Language, key: string, values: Record<string, string | number> = {}): string {
  const line = MEMBER_CONTACTS_COPY[language][key] ?? MEMBER_CONTACTS_COPY.en[key] ?? key;
  return line.replace(/\{(\w+)\}/gu, (whole, name: string) => (name in values ? String(values[name]) : whole));
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
export function parseMemberContacts(data: unknown): { canLog: boolean; contacts: Contact[] } {
  const payload: Record<string, unknown> = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const rows = Array.isArray(payload.contacts) ? payload.contacts : [];
  return {
    canLog: payload.canLog === true,
    contacts: rows.flatMap((row: unknown) => {
      const item: Record<string, unknown> = row && typeof row === 'object' ? row as Record<string, unknown> : {};
      return text(item.id) ? [{
        id: text(item.id), purpose: text(item.purpose), summary: text(item.summary), channel: text(item.channel),
        occurredAt: text(item.occurredAt), byYou: item.byYou === true, authorName: text(item.authorName), caseReference: text(item.caseReference),
        textWithheld: item.textWithheld === true,
      }] : [];
    }),
  };
}

const errorField = (error: unknown, key: 'code' | 'message' | 'hint'): string => {
  if (!error || typeof error !== 'object' || !(key in error)) return '';
  const fields: { code?: unknown; message?: unknown; hint?: unknown } = error;
  return text(fields[key]);
};

// The server's refusals of save_chapter_contact_log, as on the website
// (MemberContactLog.jsx REFUSALS), plus the shared demo's practice answer.
const REFUSALS: Record<string, string> = {
  'contact subject is outside this chapter': 'refusedChapter',
  'case is outside this chapter': 'refusedCase',
  'contact access required': 'refusedScope',
  'staff role required': 'refusedScope',
  'invalid contact log': 'refusedFields',
};
export function contactRefusal(error: unknown): 'practice' | string | null {
  const code = errorField(error, 'code');
  if (code === '42501' && errorField(error, 'hint') === 'shared-demo-practice-only') return 'practice';
  const message = errorField(error, 'message');
  if (REFUSALS[message]) return REFUSALS[message]!;
  if (code === '42501') return 'refusedScope';
  if (code === '22023' || code === '23514') return 'refusedFields';
  return null;
}

// The read is not installed on this server yet: the card stays away rather
// than show a failure the steward cannot fix.
const missingFunction = (error: unknown) => ['PGRST202', '42883'].includes(errorField(error, 'code'));

export function MemberContactLogCard({ memberID, caseID, caseReference, now = () => new Date() }: {
  memberID: string; caseID: string; caseReference: string; now?: () => Date;
}) {
  const { t, language } = useNativeUi();
  const lang: Language = language === 'es' ? 'es' : 'en';
  const w = (key: string, values?: Record<string, string | number>) => contactWords(lang, key, values);
  const theme = useTheme();
  const writer = useBusinessWriter();
  const { viewerZone } = useSessionViewerTimeZone();
  // The reader's group clock, Eastern Time until a group's own zone arrives.
  const startZone = isTimeZone(viewerZone) ? viewerZone : UNSET_GROUP_TIME_ZONE;
  const [read, setRead] = useState<ReadState>({ status: 'loading', contacts: [], canLog: false });
  // What the date shows until the steward writes something.
  const [clock, setClock] = useState<Date>(() => now());
  const [said, setOutcome] = useState<Outcome | null>(null);
  const live = useRef(true);

  const reread = useCallback(async () => {
    const parsed = parseMemberContacts(await withReadDeadline(businessRpc(writer, 'list_member_contact_log', { p_member_id: memberID })));
    if (live.current) setRead({ status: 'ready', ...parsed });
    return parsed;
  }, [memberID, writer]);

  const load = useCallback(async () => {
    setRead((current) => ({ ...current, status: 'loading' }));
    try { await reread(); } catch (error: unknown) {
      if (live.current) setRead((current) => ({ ...current, status: missingFunction(error) ? 'absent' : 'failed' }));
    }
  }, [reread]);

  // The date and zone follow the group clock until the steward edits either:
  // the group's own zone can arrive after the form first draws. A zone the
  // steward picked stays picked after a save; a chosen time is reset by one
  // (#14894, as the website's MemberContactLog.jsx). `uncertain` is an entry
  // whose save could not be confirmed and whose check of the list also failed:
  // it may be saved, so Save is refused until Check again reads the list
  // (#14980, as the website's MemberContactLog.jsx since #14892).
  const typed = useFormWords<ContactLogForm, boolean>(contactLogSurface, caseID, CASE_DRAFT_SCOPE, BLANK, contactLogWritten, (logged) => {
    if (logged) setOutcome({ tone: 'status', key: 'saved' });
    void load();
  });
  const { form, begin } = typed;
  const busy = typed.sending;
  const { channel, purpose, note, linkCase, uncertain } = form;
  useSavedAfterAll(begin, read.status === 'ready' && !busy && form.tried !== null && holds(read.contacts, form.tried));
  const zone = form.zone ?? startZone;
  const when = form.when ?? clock;
  const say = (key: string) => (key === 'practice' ? t('Practice only. The demo did not keep this.') : w(key));
  const outcome: Outcome | null = said ?? (form.failed ? { tone: 'error', ...form.failed } : null);
  const zones = useMemo(() => zoneChoicesKeeping(zone, timeZoneChoices()), [zone]);
  // Heard with TalkBack, Dec 24, 2026: a save that failed was shown and not said.
  useAlertAnnouncement(outcome?.tone === 'error' ? say(outcome.key) : null, said ?? form.failed);

  useEffect(() => {
    live.current = true;
    void load();
    return () => { live.current = false; };
  }, [load]);

  useEffect(() => {
    setClock(now());
    // now is a clock, read when the zone arrives; it is not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startZone]);

  if (read.status === 'absent') return null;

  const channelLabel = (value: string) => w(`method.${(CONTACT_CHANNELS as readonly string[]).includes(value) ? value : 'other'}`);
  const author = (row: Contact) => row.byYou ? w('byYou') : row.authorName ? w('byStaff', { name: row.authorName }) : w('byFormer');
  // The time shown when the first word was typed stays with the words.
  const edit = (patch: Partial<ContactLogForm>) => { typed.edit({ when, ...patch, tried: null, failed: null }); setOutcome(null); };
  const saved = (now: ContactLogForm): ContactLogForm => ({ ...now, when: null, zone: now.zonePicked ? now.zone : null, uncertain: null, tried: null, failed: null });

  // Whether the entry is in the list: saved; not there: Try again; the list
  // could not be read: Check again, which reads it once more.
  async function confirm(entry: ContactEntry, end: EndSend<ContactLogForm, boolean>) {
    const landed = await reread().then((result) => holds(result.contacts, entry), () => null);
    if (landed === true) {
      // Fields edited while Save was held hold a new contact: keep them.
      end((form) => saved({ ...form, purpose: form.purpose.trim() === entry.purpose ? '' : form.purpose, note: form.note.trim() === entry.note ? '' : form.note }), true);
      setClock(now());
      setOutcome({ tone: 'status', key: 'saved' });
    } else {
      end((form) => ({ ...form, uncertain: landed === false ? null : entry, tried: landed === false ? entry : null, failed: landed === false ? { key: 'unconfirmed', retry: true } : { key: 'uncheckable' } }));
    }
  }

  async function checkAgain() {
    const end = uncertain ? begin({ failed: null }) : null;
    if (!uncertain || !end) return;
    setOutcome(null);
    await confirm(uncertain, end);
  }

  async function save() {
    if (busy) return;
    if (uncertain) { setOutcome({ tone: 'error', key: 'uncheckable' }); return; }
    if (when.getTime() > now().getTime() + FUTURE_SLACK_MS) { setOutcome({ tone: 'error', key: 'whenFuture' }); return; }
    if (!purpose.trim()) { setOutcome({ tone: 'error', key: 'purposeRequired' }); return; }
    if (!note.trim()) { setOutcome({ tone: 'error', key: 'noteRequired' }); return; }
    const at = when.toISOString();
    const end = begin({ failed: null });
    if (!end) return;
    setOutcome(null);
    try {
      await businessRpc(writer, 'save_chapter_contact_log', {
        p_contact_id: null, p_contact_kind: 'member', p_channel: channel, p_purpose: purpose.trim(),
        p_summary: note.trim(), p_outcome: null, p_occurred_at: at, p_follow_up_at: null,
        p_subject_user_id: memberID, p_case_id: linkCase ? caseID : null, p_task_id: null, p_archive: false,
      });
    } catch (error: unknown) {
      // A gateway can answer with a database's code after the write landed.
      const refused = provesNothingSaved(error) ? contactRefusal(error) : null;
      if (refused) end((form) => ({ ...form, failed: { key: refused } }));
      // The write may have landed before its answer was lost: read again
      // before offering Try again, so a retry cannot log the contact twice.
      else await confirm({ at, purpose: purpose.trim(), note: note.trim() }, end);
      return;
    }
    end((form) => saved({ ...form, purpose: '', note: '' }), true);
    if (!live.current) return;
    setClock(now());
    setOutcome({ tone: 'status', key: 'saved' });
    await reread().catch(() => { if (live.current) setRead((current) => ({ ...current, status: 'failed' })); });
  }

  const waitReason = t('Wait for the current change to finish.');
  const input = [styles.input, { borderColor: theme.border, color: theme.foreground, backgroundColor: theme.input }];
  return (
    <Card>
      <Heading level={2}>{w('title')}</Heading>
      <Body muted>{w('audience')}</Body>
      {read.status === 'loading' && read.contacts.length === 0 ? <Body muted>{w('loading')}</Body> : null}
      {read.status === 'failed' ? <>
        <Notice>{w('loadFailed')}</Notice>
        <Button label={w('retryLoad')} variant="secondary" onPress={() => { void load(); }} />
      </> : null}
      {read.status === 'ready' && read.contacts.length === 0 ? <Body>{w('empty')}</Body> : null}
      {read.contacts.map((row) => (
        <View key={row.id} style={styles.entry}>
          <Body>
            {[row.textWithheld ? w('withheldTitle') : row.purpose, channelLabel(row.channel), formatZoneInstant(row.occurredAt, lang, startZone), author(row),
              row.caseReference ? w('linkedCase', { reference: row.caseReference }) : ''].filter(Boolean).join(' · ')}
          </Body>
          <Body muted>{row.textWithheld ? w('withheld') : row.summary}</Body>
        </View>
      ))}
      {read.status === 'ready' && !read.canLog ? <Body muted>{w('cannotLog')}</Body> : null}
      {read.canLog ? <View style={styles.form}>
        <Heading level={3}>{w('formTitle')}</Heading>
        <DateTimeField label={w('when')} value={when} timeZone={zone} disabled={busy} onChange={(value) => edit({ when: value, zone })} />
        <Text style={[styles.label, { color: theme.foreground }]}>{w('zone')}</Text>
        <ZonePicker pickerLabel={w('zone')} search={w('zone')} value={zone} inherit={null} choices={zones.length ? zones : [zone]}
          labelFor={(name) => (zonePlaceLabel(name, lang) as string) || name} onChange={(value) => edit({ zone: value, zonePicked: true })} />
        <Text style={[styles.label, { color: theme.foreground }]}>{w('method')}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={w('method')} style={styles.options}>
          {CONTACT_CHANNELS.map((name) => (
            <Button key={name} fitWords keepPill label={channelLabel(name)} variant={channel === name ? 'primary' : 'secondary'} selected={channel === name}
              disabled={busy} disabledReason={waitReason} onPress={() => edit({ channel: name })} />
          ))}
        </View>
        <Text style={[styles.label, { color: theme.foreground }]}>{w('purpose')}</Text>
        <Body muted>{w('purposeLimit', { max: CONTACT_PURPOSE_MAX })}</Body>
        <TextInput accessibilityLabel={w('purpose')} maxLength={CONTACT_PURPOSE_MAX} editable={!busy} keyboardAppearance={theme.appearance}
          selectionColor={theme.primary} value={purpose} onChangeText={(value) => edit({ purpose: value })} style={input} />
        <Text style={[styles.label, { color: theme.foreground }]}>{w('note')}</Text>
        <Body muted>{w('noteLimit', { max: CONTACT_NOTE_MAX })}</Body>
        <TextInput accessibilityLabel={w('note')} multiline maxLength={CONTACT_NOTE_MAX} editable={!busy} keyboardAppearance={theme.appearance}
          selectionColor={theme.primary} value={note} onChangeText={(value) => edit({ note: value })} style={[...input, styles.note]} />
        <LengthCounter value={note} max={CONTACT_NOTE_MAX} />
        <Button fitWords keepPill label={w('linkCase', { reference: caseReference })} variant="secondary" selected={linkCase}
          disabled={busy} disabledReason={waitReason} onPress={() => edit({ linkCase: !linkCase })} />
        <Button label={busy ? w('saving') : w('save')} busy={busy} disabled={busy} onPress={() => { void save(); }} />
        {outcome ? (outcome.tone === 'error'
          ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{say(outcome.key)}</Body>
          : <Notice tone="good">{say(outcome.key)}</Notice>)
          // An edit clears the outcome; while the save is unconfirmed its reason stays.
          : uncertain ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{w('uncheckable')}</Body> : null}
        {outcome?.retry && !uncertain ? <Button label={w('retrySave')} variant="secondary" disabled={busy} disabledReason={waitReason} onPress={() => { void save(); }} /> : null}
        {uncertain ? <Button label={w('checkAgain')} variant="secondary" busy={busy} disabled={busy} disabledReason={waitReason} onPress={() => { void checkAgain(); }} /> : null}
      </View> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  entry: { gap: 2, paddingTop: spacing.xs },
  form: { gap: spacing.sm, paddingTop: spacing.sm },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, minHeight: 48 },
  note: { minHeight: 96, textAlignVertical: 'top' },
});
