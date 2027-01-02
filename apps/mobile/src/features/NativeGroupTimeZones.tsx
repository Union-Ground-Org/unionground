import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRevealAboveKeyboard } from '../components/ScreenKeyboardReveal';
import { Text, TextInput } from '../components/Text';
import { Body, Button, Card, Heading, Notice, SearchField } from '../components/ui';
import { nativeChapterText } from '../lib/nativeUiCopy';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import {
  HELD_ZONES,
  readGroupTimeZonesOutcome,
  writeGroupTimeZone,
  type GroupTimeZones,
  type GroupZoneTarget,
} from '../services/groupTimeZones';
import {
  groupTimeZoneFailure,
  needsZoneConfirmation,
  suggestedTimeZone,
  timeZoneChoices,
} from '../../../../src/lib/groupTimeZoneModel.js';
import { isTimeZone } from '../../../../src/lib/zoneTime.js';

// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 3b: a chapter's
// zone and each of its units' or worksites' zones on the phone's chapter
// settings, and the organization's zone for its admin. Nothing
// draws while the switch features.governance.group_time_zones is held.

type Failure = 'unknownZone' | 'notAllowed' | 'failed';
type Copy = {
  title: string; sub: string; organization: string; confirmTitle: string; confirmBody: (zone: string) => string;
  confirmBodyNoSuggestion: string; confirm: string; sameAsOrganization: (zone: string) => string;
  sameAsChapter: (zone: string) => string; search: string; save: string; saved: string; working: string;
  changeNote: string; viewOnly: string; failures: Record<Failure, string>; zoneFor: (group: string) => string; typeHint: string;
};

export const groupTimeZoneCopy: Record<'en' | 'es', Copy> = {
  en: {
    title: 'Time zones',
    sub: "Each group's days, deadlines and notices follow its own clock. A unit or worksite without a zone of its own takes the zone above it.",
    organization: 'Organization',
    confirmTitle: "Confirm your organization's time zone",
    confirmBody: (zone) => `Deadlines, meetings and notices are counted on this clock. This phone is set to ${zone}.`,
    confirmBodyNoSuggestion: 'Deadlines, meetings and notices are counted on this clock. Choose the zone your organization works in.',
    confirm: 'Confirm time zone',
    sameAsOrganization: (zone) => `Same as the organization (${zone})`,
    sameAsChapter: (zone) => `Same as the campaign (${zone})`,
    search: 'Search time zones',
    typeHint: 'Enter a region name like Asia/Kathmandu.',
    save: 'Save',
    saved: 'Time zone saved.',
    working: 'Working…',
    changeNote: 'A deadline already set keeps its date and the zone it was set in. A change applies to what is set afterwards.',
    viewOnly: "Only an organization Admin or this campaign's managers can change this.",
    failures: {
      unknownZone: 'The server does not know that time zone. Check the region name and try again.',
      notAllowed: "You can't change this group's time zone.",
      failed: 'The time zone could not be saved. Try again.',
    },
    zoneFor: (group) => `Time zone for ${group}`,
  },
  es: {
    title: 'Zonas horarias',
    sub: 'Los días, plazos y avisos de cada grupo siguen su propio reloj. Una unidad o lugar de trabajo sin zona propia toma la zona del nivel superior.',
    organization: 'Organización',
    confirmTitle: 'Confirma la zona horaria de tu organización',
    confirmBody: (zone) => `Los plazos, reuniones y avisos se cuentan con este reloj. Este teléfono está en ${zone}.`,
    confirmBodyNoSuggestion: 'Los plazos, reuniones y avisos se cuentan con este reloj. Elige la zona en la que trabaja tu organización.',
    confirm: 'Confirmar zona horaria',
    sameAsOrganization: (zone) => `Igual que la organización (${zone})`,
    sameAsChapter: (zone) => `Igual que la campaña (${zone})`,
    search: 'Buscar zonas horarias',
    typeHint: 'Escribe el nombre de una región, como Asia/Kathmandu.',
    save: 'Guardar',
    saved: 'Zona horaria guardada.',
    working: 'Procesando…',
    changeNote: 'Un plazo ya fijado conserva su fecha y la zona en que se fijó. Un cambio se aplica a lo que se fije después.',
    viewOnly: 'Solo quien sea Administrador/a de la organización o quienes gestionan esta campaña pueden cambiarla.',
    failures: {
      unknownZone: 'El servidor no reconoce esa zona horaria. Revisa el nombre de la región e inténtalo de nuevo.',
      notAllowed: 'No puedes cambiar la zona horaria de este grupo.',
      failed: 'No se pudo guardar la zona horaria. Inténtalo de nuevo.',
    },
    zoneFor: (group) => `Zona horaria de ${group}`,
  },
};

const MATCHES_SHOWN = 8;

// The full world list, searched: a region name contains every word typed.
// An engine without the list offers the name typed when it knows that zone;
// the server checks every name against its own list.
export function matchingZones(choices: string[], query: string): string[] {
  const words: string[] = query.toLowerCase().replace(/_/gu, ' ').split(/\s+/u).filter(Boolean);
  if (!words.length) return [];
  if (!choices.length) {
    const typed: string = query.trim();
    return isTimeZone(typed) ? [typed] : [];
  }
  const matches: string[] = choices.filter((zone: string) => {
    const name: string = zone.toLowerCase().replace(/_/gu, ' ');
    return words.every((word: string) => name.includes(word));
  });
  return matches.slice(0, MATCHES_SHOWN);
}

export type GroupZonesReadStatus = 'pending' | 'answered' | 'failed';

// One read when the screen opens; the held answer until it lands or fails.
// `status` says which (ledger 1158): a failed read also shows held zones.
export function useGroupTimeZones(): { zones: GroupTimeZones; status: GroupZonesReadStatus; update: (target: GroupZoneTarget) => Promise<GroupTimeZones> } {
  const writer = useBusinessWriter();
  const [zones, setZones] = useState<GroupTimeZones>(HELD_ZONES);
  const [status, setStatus] = useState<GroupZonesReadStatus>('pending');
  const writeGeneration = useRef<number>(0);
  useEffect(() => {
    let live = true;
    void readGroupTimeZonesOutcome(writer).then((next: { zones: GroupTimeZones; failed: boolean }) => {
      if (!live) return;
      setZones(next.zones);
      setStatus(next.failed ? 'failed' : 'answered');
    });
    return () => { live = false; writeGeneration.current += 1; };
  }, [writer]);
  const update = useCallback(async (target: GroupZoneTarget): Promise<GroupTimeZones> => {
    const generation: number = ++writeGeneration.current;
    const next: GroupTimeZones = await writeGroupTimeZone(writer, target);
    if (generation === writeGeneration.current) { setZones(next); setStatus('answered'); }
    return next;
  }, [writer]);
  return { zones, status, update };
}

// One searchable zone picker for every phone zone choice. An empty value is
// the inherited choice (`inherit`, its text), shown as an option when another
// zone is picked; `labelFor` names a zone for people (the region name when
// not given).
export function ZonePicker({ pickerLabel, search, typeHint, value, inherit, choices, labelFor = (zone: string) => zone, onChange }: {
  pickerLabel: string; search: string; typeHint?: string; value: string; inherit: string | null; choices: string[];
  labelFor?: (zone: string) => string; onChange: (zone: string) => void;
}) {
  const theme = useTheme();
  const keyboardReveal = useRevealAboveKeyboard();
  const pickerRef = useRef<View>(null);
  const [query, setQuery] = useState<string>('');
  const matches: string[] = useMemo(() => matchingZones(choices, query), [choices, query]);
  const option = (zone: string, text: string) => (
    <Pressable
      key={zone || 'inherit'}
      accessibilityRole="radio"
      accessibilityState={{ selected: value === zone }}
      accessibilityLabel={text}
      onPress={() => { onChange(zone); setQuery(''); }}
      style={({ pressed }) => [styles.option, { backgroundColor: value === zone ? theme.primary : theme.secondary, opacity: pressed ? 0.82 : 1 }]}
    >
      <Text style={[styles.optionText, { color: value === zone ? theme.primaryForeground : theme.secondaryForeground }]}>{text}</Text>
    </Pressable>
  );
  if (!choices.length) {
    return (
      <View ref={pickerRef} style={styles.picker}>
        <Body muted>{typeHint ?? search}</Body>
        <TextInput
          accessibilityLabel={pickerLabel}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardAppearance={theme.appearance}
          onFocus={() => keyboardReveal.reveal(pickerRef.current)}
          onBlur={() => keyboardReveal.release(pickerRef.current)}
          value={value}
          onChangeText={onChange}
          style={[styles.zoneInput, { backgroundColor: theme.secondary, borderColor: theme.border, color: theme.foreground }]}
        />
        {inherit !== null && (value ? option('', inherit) : <Body>{inherit}</Body>)}
      </View>
    );
  }
  return (
    <View style={styles.picker}>
      <Body>{value ? labelFor(value) : inherit}</Body>
      {inherit !== null && value !== '' && option('', inherit)}
      <SearchField value={query} onChangeText={setQuery} placeholder={search} accessibilityLabel={pickerLabel} />
      {matches.map((zone: string) => option(zone, labelFor(zone)))}
    </View>
  );
}

function ZoneRow({ label, saved, inherit, canChange, choices, copy, done, onEdit, onSave }: {
  label: string; saved: string | null; inherit: string | null; canChange: boolean; choices: string[]; copy: Copy;
  done: boolean; onEdit: () => void; onSave: (zone: string | null) => Promise<void>;
}) {
  const theme = useTheme();
  const [draft, setDraft] = useState<string>(saved ?? '');
  const [busy, setBusy] = useState<boolean>(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const pending = useRef<boolean>(false);
  useEffect(() => { setDraft(saved ?? ''); }, [saved]);
  const changed: boolean = draft !== (saved ?? '') && (inherit !== null || draft.trim() !== '');
  if (!canChange) {
    return <View style={styles.row}><Text style={[styles.label, { color: theme.foreground }]}>{label}</Text><Body>{saved || inherit}</Body></View>;
  }
  const save = async () => {
    if (pending.current || !changed) return;
    pending.current = true; setBusy(true); setFailure(null);
    try {
      await onSave(draft.trim() || null);
    } catch (error: unknown) {
      setFailure(groupTimeZoneFailure(error) as Failure);
    } finally {
      pending.current = false; setBusy(false);
    }
  };
  return (
    <View style={styles.row}>
      <Text style={[styles.label, { color: theme.foreground }]}>{label}</Text>
      <ZonePicker pickerLabel={copy.zoneFor(label)} search={copy.search} typeHint={copy.typeHint} value={draft} inherit={inherit} choices={choices} onChange={(zone) => { setDraft(zone); onEdit(); }} />
      {changed && <Button label={busy ? copy.working : copy.save} busy={busy} onPress={() => { void save(); }} />}
      {done && !changed && <Notice tone="good">{copy.saved}</Notice>}
      {failure && <Body accessibilityRole="alert">{copy.failures[failure]}</Body>}
    </View>
  );
}

function ConfirmZone({ zones, choices, copy, onSave }: {
  zones: Extract<GroupTimeZones, { released: true }>; choices: string[]; copy: Copy; onSave: (zone: string) => Promise<void>;
}) {
  const suggestion: string | null = useMemo(() => suggestedTimeZone(choices) as string | null, [choices]);
  const [draft, setDraft] = useState<string>(suggestion ?? zones.organization.timeZone);
  const [busy, setBusy] = useState<boolean>(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const pending = useRef<boolean>(false);
  const confirm = async () => {
    if (pending.current || !draft.trim()) return;
    pending.current = true; setBusy(true); setFailure(null);
    try {
      await onSave(draft.trim());
    } catch (error: unknown) {
      setFailure(groupTimeZoneFailure(error) as Failure);
    } finally {
      pending.current = false; setBusy(false);
    }
  };
  return (
    <View style={styles.row} testID="group-time-zone-confirm">
      <Heading level={3}>{copy.confirmTitle}</Heading>
      <Body muted>{suggestion ? copy.confirmBody(suggestion) : copy.confirmBodyNoSuggestion}</Body>
      <ZonePicker pickerLabel={copy.zoneFor(copy.organization)} search={copy.search} typeHint={copy.typeHint} value={draft} inherit={null} choices={choices} onChange={setDraft} />
      <Button label={busy ? copy.working : copy.confirm} busy={busy} disabled={!draft.trim()} disabledReason={copy.typeHint} onPress={() => { void confirm(); }} />
      {failure && <Body accessibilityRole="alert">{copy.failures[failure]}</Body>}
    </View>
  );
}

// Admins can set the organization's zone even before it has a chapter.
export function NativeChapterTimeZones({ chapterId, onSaved, chapterTerm, worksiteTerm }: {
  chapterId: string | null; onSaved?: (message: string) => void; chapterTerm?: string; worksiteTerm?: string;
}) {
  const { dashboard, memberLanguage } = useApp();
  const language = (memberLanguage ?? dashboard?.member.language) === 'es' ? 'es' : 'en';
  const copy: Copy = groupTimeZoneCopy[language];
  const chapterText = (text: string) => nativeChapterText(text, language === 'en' ? chapterTerm : undefined, language);
  const firstWord = worksiteTerm?.split(' ', 1)[0] ?? '';
  const worksite = firstWord.length > 1 && firstWord === firstWord.toUpperCase()
    ? worksiteTerm : worksiteTerm && worksiteTerm.charAt(0).toLowerCase() + worksiteTerm.slice(1);
  const { zones, update } = useGroupTimeZones();
  const choices: string[] = useMemo(() => timeZoneChoices() as string[], []);
  // The group whose zone was saved last: its row says so, since the Save
  // button leaves with the change.
  const [savedGroup, setSavedGroup] = useState<string | null>(null);
  useEffect(() => { setSavedGroup(null); }, [chapterId]);
  if (!zones.released) return null;
  const chapter = chapterId ? zones.chapters.find((row) => row.chapterId === chapterId) : null;
  if (!chapter && !zones.organization.canChange) return null;
  const showConfirmation: boolean = needsZoneConfirmation(zones);
  const save = (target: Omit<GroupZoneTarget, 'timeZone'>) => async (timeZone: string | null): Promise<void> => {
    setSavedGroup(null);
    await update({ ...target, timeZone });
    setSavedGroup(target.unitId ?? target.chapterId ?? 'organization');
    onSaved?.(copy.saved);
  };
  const row = (group: string) => ({ done: savedGroup === group, onEdit: () => setSavedGroup(null) });
  const organizationZone: string = zones.organization.timeZone;
  return (
    <Card testID="group-time-zones">
      <Heading level={2}>{copy.title}</Heading>
      <Body muted>{language === 'en' && worksite ? copy.sub.replace('worksite', () => worksite) : copy.sub}</Body>
      {showConfirmation && <ConfirmZone zones={zones} choices={choices} copy={copy} onSave={save({})} />}
      {!showConfirmation && zones.organization.canChange && <ZoneRow label={copy.organization} saved={organizationZone} inherit={null}
        canChange={zones.organization.canChange} choices={choices} copy={copy} {...row('organization')} onSave={save({})} />}
      {chapter && <ZoneRow key={chapter.chapterId} label={chapter.name} saved={chapter.ownTimeZone} inherit={copy.sameAsOrganization(organizationZone)}
        canChange={chapter.canChange} choices={choices} copy={copy} {...row(chapter.chapterId)} onSave={save({ chapterId: chapter.chapterId })} />}
      {chapter && zones.units.filter((unit) => unit.chapterId === chapter.chapterId).map((unit) => (
        <ZoneRow key={unit.unitId} label={unit.name} saved={unit.ownTimeZone}
          inherit={chapterText(copy.sameAsChapter(chapter.timeZone ?? organizationZone))} canChange={chapter.canChange}
          choices={choices} copy={copy} {...row(unit.unitId)} onSave={save({ chapterId: chapter.chapterId, unitId: unit.unitId })} />
      ))}
      {chapter && !chapter.canChange && <Body muted>{chapterText(copy.viewOnly)}</Body>}
      <Body muted>{copy.changeNote}</Body>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.sm, paddingVertical: spacing.sm },
  label: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  picker: { gap: spacing.xs },
  zoneInput: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16 },
  option: { minHeight: minimumTouchTarget, borderRadius: radii.md, paddingHorizontal: spacing.md, justifyContent: 'center' },
  optionText: { fontSize: 15, lineHeight: 20 },
});
