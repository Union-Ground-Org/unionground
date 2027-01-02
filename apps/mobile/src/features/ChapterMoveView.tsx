// #9491: what an organization Admin reads before a chapter moves into or out of
// a group, on iPhone and Android. The server compares what was read with what
// holds at the press, so a check that went stale stops the move and is read
// again. Back returns to the group list.
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';

import { zonePlaceLabel } from '../../../../src/lib/groupTimeZoneModel.js';
import { OptionPicker } from '../components/optionPicker';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage } from '../components/ui';
import { compareLabels } from '../lib/compareText';
import { keepSlashedWords } from '../lib/lineBreaks';
import { withReadDeadline } from '../lib/readDeadline';
import { useScreenBackInterceptor } from '../lib/screenBack';
import { useNativeUi } from '../lib/useNativeUi';
import {
  classifyOrganizationGroupError,
  isStaleMove,
  moveChapterToGroup,
  readChapterMove,
  readGroupArrangement,
  type ChapterMoveCheck,
  type GroupPlace,
  type MovedPerson,
} from '../services/organizationGroups';
import type { MobileSessionWriter } from '../services/supabase';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';

const OUT = 'out';
const COPY = {
  en: {
    title: (chapter: string) => `Move ${chapter}`,
    question: (chapter: string, group: string) => `Move ${chapter} to ${group}?`,
    questionOut: (chapter: string) => `Take ${chapter} out of its group?`,
    from: (group: string) => `From: ${group}`,
    fromNone: 'From: not in a group',
    to: 'Move to',
    out: 'Not in a group',
    noPlaces: 'Add a group above campaigns first. Then a campaign can move into it.',
    loading: 'Loading groups',
    loadingBody: 'Getting the groups this campaign can move to.',
    reading: 'Reading what this move changes',
    readingBody: 'Checking people, settings and notices.',
    failed: 'What this move changes could not be read. Try again before moving the campaign.',
    retry: 'Try again',
    choose: 'Choose where the campaign goes.',
    wait: 'Wait until what this move changes has been read.',
    back: 'Organization groups',
    confirm: 'Move campaign',
    moving: 'Wait for the move to finish.',
    changed: 'Something changed since you read this. Nothing moved. Read it again before you move the campaign.',
    unconfirmed: 'The move could not be confirmed. Read what holds now before you try again.',
    done: (chapter: string, group: string) => `${chapter} is now in ${group}.`,
    doneOut: (chapter: string) => `${chapter} is no longer in a group.`,
    // Said in place of the names.
    theChapter: 'The campaign',
    theGroup: 'the group you chose',
    noName: 'Name not available',
    more: (people: string, count: number) => `${people} · and ${count} more`,
    gains: (count: number, chapter: string) => count === 1 ? `1 person will reach ${chapter}` : `${count} people will reach ${chapter}`,
    gainsNone: 'No one new reaches it',
    loses: (count: number, chapter: string) => count === 1 ? `1 person loses ${chapter}` : `${count} people lose ${chapter}`,
    losesNone: 'No one loses it',
    settings: (count: number, group: string) => count === 1 ? `1 setting will follow ${group}` : `${count} settings will follow ${group}`,
    settingsOut: (count: number) => count === 1 ? '1 setting goes back to the organization\'s' : `${count} settings go back to the organization's`,
    settingsNone: 'Settings stay the same',
    setting: { forms: 'Forms', templates: 'Task templates', workload: 'Workload categories' },
    zone: (from: string, to: string) => `Time zone: ${from} to ${to}`,
    zoneSame: (zone: string) => `Time zone stays ${zone}`,
    zoneKept: 'Dates already on issues and deadlines stay',
    noticesGained: (count: number, chapter: string) => count === 1 ? `1 group notice will show in ${chapter}` : `${count} group notices will show in ${chapter}`,
    noticesLost: (count: number, chapter: string) => count === 1 ? `1 group notice will stop showing in ${chapter}` : `${count} group notices will stop showing in ${chapter}`,
    noticesNone: 'Group notices stay the same',
    role: { steward: 'Committee', coordinator: 'Campaign lead', vp: 'Campaign chair' },
  },
  es: {
    title: (chapter: string) => `Mover ${chapter}`,
    question: (chapter: string, group: string) => `¿Mover ${chapter} a ${group}?`,
    questionOut: (chapter: string) => `¿Sacar ${chapter} de su grupo?`,
    from: (group: string) => `Desde: ${group}`,
    fromNone: 'Desde: sin grupo',
    to: 'Mover a',
    out: 'Sin grupo',
    noPlaces: 'Primero añade un grupo por encima de las campañas. Después podrás mover una campaña a él.',
    loading: 'Cargando grupos',
    loadingBody: 'Buscando los grupos a los que puede ir esta campaña.',
    reading: 'Leyendo qué cambia con este movimiento',
    readingBody: 'Comprobando personas, ajustes y avisos.',
    failed: 'No se pudo leer qué cambia con este movimiento. Inténtalo de nuevo antes de mover la campaña.',
    retry: 'Intentar de nuevo',
    choose: 'Elige a dónde va la campaña.',
    wait: 'Espera a que se lea qué cambia con este movimiento.',
    back: 'Grupos de la organización',
    confirm: 'Mover campaña',
    moving: 'Espera a que termine el movimiento.',
    changed: 'Algo cambió desde que leíste esto. No se movió nada. Léelo de nuevo antes de mover la campaña.',
    unconfirmed: 'No se pudo confirmar el movimiento. Lee cómo está ahora antes de intentarlo de nuevo.',
    done: (chapter: string, group: string) => `${chapter} ahora está en ${group}.`,
    doneOut: (chapter: string) => `${chapter} ya no está en un grupo.`,
    theChapter: 'La campaña',
    theGroup: 'el grupo que elegiste',
    noName: 'Nombre no disponible',
    more: (people: string, count: number) => `${people} · y ${count} más`,
    gains: (count: number, chapter: string) => count === 1 ? `1 persona tendrá acceso a ${chapter}` : `${count} personas tendrán acceso a ${chapter}`,
    gainsNone: 'Nadie más tendrá acceso',
    loses: (count: number, chapter: string) => count === 1 ? `1 persona pierde el acceso a ${chapter}` : `${count} personas pierden el acceso a ${chapter}`,
    losesNone: 'Nadie pierde el acceso',
    settings: (count: number, group: string) => count === 1 ? `1 ajuste seguirá a ${group}` : `${count} ajustes seguirán a ${group}`,
    settingsOut: (count: number) => count === 1 ? '1 ajuste vuelve al de la organización' : `${count} ajustes vuelven a los de la organización`,
    settingsNone: 'Los ajustes no cambian',
    setting: { forms: 'Formularios', templates: 'Plantillas de tareas', workload: 'Categorías de carga de trabajo' },
    zone: (from: string, to: string) => `Zona horaria: de ${from} a ${to}`,
    zoneSame: (zone: string) => `La zona horaria sigue siendo ${zone}`,
    zoneKept: 'Las fechas que ya tienen los asuntos y los plazos no cambian',
    noticesGained: (count: number, chapter: string) => count === 1 ? `1 aviso de grupo aparecerá en ${chapter}` : `${count} avisos de grupo aparecerán en ${chapter}`,
    noticesLost: (count: number, chapter: string) => count === 1 ? `1 aviso de grupo dejará de aparecer en ${chapter}` : `${count} avisos de grupo dejarán de aparecer en ${chapter}`,
    noticesNone: 'Los avisos de grupo no cambian',
    role: { steward: 'miembro del comité', coordinator: 'líder de campaña', vp: 'Presidencia de campaña' },
  },
} as const;

function Effect({ icon, title, detail = null }: { icon: ComponentProps<typeof Ionicons>['name']; title: string; detail?: string | null }) {
  const theme = useTheme();
  return (
    <View style={styles.effect} accessible accessibilityLabel={detail ? `${title}. ${detail}` : title}>
      <Ionicons name={icon} size={20} color={theme.primary} style={styles.icon} />
      <View style={styles.words}>
        <Body>{title}</Body>
        {detail ? <Body muted>{keepSlashedWords(detail)}</Body> : null}
      </View>
    </View>
  );
}

function MoveCheck({ check, chapter, target }: { check: ChapterMoveCheck; chapter: string; target: string | null }) {
  const { language } = useNativeUi();
  const copy = COPY[language];
  const people = (list: readonly MovedPerson[], total: number) => {
    const named = list.map((person) => `${person.name || copy.noName}, ${copy.role[person.role]}`).join(' · ');
    return total > list.length ? copy.more(named, total - list.length) : named || null;
  };
  const { settings, timeZone, timeZoneAfter, noticesGained, noticesLost } = check;
  const zone = (name: string) => zonePlaceLabel(name, language);
  const lost = noticesLost ? copy.noticesLost(noticesLost, chapter) : null;
  return (
    <>
      <Effect icon="person-add-outline" title={check.gainsCount ? copy.gains(check.gainsCount, chapter) : copy.gainsNone} detail={people(check.gains, check.gainsCount)} />
      <Effect icon="person-remove-outline" title={check.losesCount ? copy.loses(check.losesCount, chapter) : copy.losesNone} detail={people(check.loses, check.losesCount)} />
      {check.settingsReleased ? (
        <Effect
          icon="options-outline"
          title={settings.length === 0 ? copy.settingsNone : target ? copy.settings(settings.length, target) : copy.settingsOut(settings.length)}
          detail={settings.map((key) => copy.setting[key]).join(' · ') || null}
        />
      ) : null}
      {timeZone && timeZoneAfter ? (
        <Effect
          icon="time-outline"
          title={timeZone === timeZoneAfter ? copy.zoneSame(zone(timeZone)) : copy.zone(zone(timeZone), zone(timeZoneAfter))}
          detail={timeZone === timeZoneAfter ? null : copy.zoneKept}
        />
      ) : null}
      <Effect
        icon="megaphone-outline"
        title={noticesGained ? copy.noticesGained(noticesGained, chapter) : lost ?? copy.noticesNone}
        detail={noticesGained ? lost : null}
      />
    </>
  );
}

export function ChapterMoveView({ writer, organizationId, chapter, from, onBack, onMoved, onDenied }: {
  writer: MobileSessionWriter;
  organizationId: string;
  chapter: { chapterId: string; name: string };
  /** The region the chapter is in now; null on the organization's first view. */
  from: { id: string; path: string } | null;
  onBack: () => void;
  onMoved: (message: string, spoken: string) => void;
  onDenied: () => void;
}) {
  const { language, t } = useNativeUi();
  const copy = COPY[language];
  const focused = useIsFocused();
  const [places, setPlaces] = useState<GroupPlace[] | null>(null);
  const [target, setTarget] = useState('');
  const [check, setCheck] = useState<ChapterMoveCheck | null>(null);
  const [placesTry, setPlacesTry] = useState(0);
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState<'changed' | 'unconfirmed' | null>(null);
  const [busy, setBusy] = useState(false);
  const back = useCallback(() => { if (!busy) onBack(); return true; }, [busy, onBack]);
  useScreenBackInterceptor(focused ? back : null);

  const place = places?.find((row) => row.id === target) ?? null;
  const placeName = place?.path ?? null;
  const groupId = target === OUT ? null : target;
  const doneMessage = placeName ? copy.done(chapter.name, placeName) : copy.doneOut(chapter.name);
  const doneSpoken = placeName ? copy.done(copy.theChapter, copy.theGroup) : copy.doneOut(copy.theChapter);
  // The reads below settle with what the screen shows at that moment.
  const settle = useRef({ onMoved, onDenied, doneMessage, doneSpoken });
  settle.current = { onMoved, onDenied, doneMessage, doneSpoken };

  useEffect(() => {
    let current = true;
    withReadDeadline(readGroupArrangement(writer, organizationId)).then(
      (arrangement) => { if (current) setPlaces(arrangement.places); },
      (error: unknown) => {
        if (!current) return;
        if (classifyOrganizationGroupError(error) === 'denied') settle.current.onDenied();
        else setFailed(true);
      },
    );
    return () => { current = false; };
  }, [writer, organizationId, placesTry]);

  useEffect(() => {
    if (!target) return undefined;
    let current = true;
    withReadDeadline(readChapterMove(writer, organizationId, chapter.chapterId, groupId)).then(
      (read) => {
        if (!current) return;
        // A move whose answer was lost, or that someone else made, is already done.
        if (read.moves) setCheck(read);
        else settle.current.onMoved(settle.current.doneMessage, settle.current.doneSpoken);
      },
      (error: unknown) => {
        if (!current) return;
        if (classifyOrganizationGroupError(error) === 'denied') settle.current.onDenied();
        else setFailed(true);
      },
    );
    return () => { current = false; };
  }, [writer, organizationId, chapter.chapterId, target, groupId, revision]);

  function choose(id: string) {
    if (busy || id === target) return;
    setTarget(id);
    setCheck(null);
    setFailed(false);
    setNote(null);
  }

  function readAgain(reason: 'changed' | 'unconfirmed' | null = null) {
    setCheck(null);
    setFailed(false);
    setNote(reason);
    (places ? setRevision : setPlacesTry)((value) => value + 1);
  }

  async function move() {
    if (busy || !check) return;
    setBusy(true);
    setNote(null);
    try {
      await withReadDeadline(moveChapterToGroup(writer, organizationId, chapter.chapterId, groupId, check.seen));
      onMoved(doneMessage, doneSpoken);
    } catch (error: unknown) {
      if (classifyOrganizationGroupError(error) === 'denied') onDenied();
      else readAgain(isStaleMove(error) ? 'changed' : 'unconfirmed');
    } finally {
      setBusy(false);
    }
  }

  const options = (places ?? []).filter((row) => row.id !== from?.id).map((row) => ({ id: row.id, label: row.path }))
    .sort((a, b) => compareLabels(a.label, b.label, language));
  if (from) options.push({ id: OUT, label: copy.out });
  const title = placeName ? copy.question(chapter.name, placeName) : target === OUT ? copy.questionOut(chapter.name) : copy.title(chapter.name);
  return (
    <Screen>
      <Button label={copy.back} variant="quiet" disabled={busy} disabledReason={copy.moving} onPress={onBack} />
      <Card>
        {/* Level 2: a page title stops after two lines, and this one must name the group it moves to. */}
        <Heading level={2} fitWords>{title}</Heading>
        <Body muted>{from ? copy.from(from.path) : copy.fromNone}</Body>
        {places && options.length > 0 ? <OptionPicker label={copy.to} value={target} options={options} onChange={choose} t={t} /> : null}
        {places && options.length === 0 ? <Body>{copy.noPlaces}</Body> : null}
        {note ? <Notice>{copy[note]}</Notice> : null}
        {failed ? (
          <>
            <Notice>{copy.failed}</Notice>
            <Button label={copy.retry} variant="secondary" onPress={() => readAgain()} />
          </>
        ) : !places ? (
          <StateMessage loading compact title={copy.loading} body={copy.loadingBody} />
        ) : target && !check ? (
          <StateMessage loading compact title={copy.reading} body={copy.readingBody} />
        ) : null}
        {check ? <MoveCheck check={check} chapter={chapter.name} target={placeName} /> : null}
      </Card>
      <Button label={copy.confirm} busy={busy} disabled={!check} disabledReason={target ? copy.wait : copy.choose} onPress={() => { void move(); }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  effect: { flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.xs },
  icon: { marginTop: 2 },
  words: { flex: 1, gap: 2 },
});
