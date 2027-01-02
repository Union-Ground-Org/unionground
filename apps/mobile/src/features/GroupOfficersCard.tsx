// #9491: the Coordinators and Presidents who cover a region, inside the region,
// on iPhone and Android. The server lets only an organization Admin assign one,
// and never themselves.
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Body, Button, Card, Heading, Notice, SearchField, StateMessage, useOutcomeAnnouncement } from '../components/ui';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { keepSlashedWords } from '../lib/lineBreaks';
import { withReadDeadline } from '../lib/readDeadline';
import { useNativeUi } from '../lib/useNativeUi';
import {
  classifyOrganizationGroupError,
  readGroupArrangement,
  setGroupOfficer,
  type GroupOfficer,
} from '../services/organizationGroups';
import type { MobileSessionWriter } from '../services/supabase';
import { spacing } from '../theme/tokens';

// An opened group with its whole path below the organization.
type PlacedGroup = { id: string; path: string };
const SHOWN = 10;
const COPY = {
  en: {
    title: 'Campaign leads and campaign chairs',
    loading: 'Loading who covers this group',
    loadingBody: 'Getting the people assigned here.',
    failed: 'Who covers this group could not be read. Try again.',
    retry: 'Try again',
    none: 'No campaign lead or campaign chair covers this group yet.',
    role: { coordinator: 'Campaign lead', vp: 'Campaign chair' },
    of: (role: string, chapters: string) => `${role} of ${chapters}`,
    and: ' and ',
    through: (group: string) => `Covers it through ${group}`,
    add: 'Add someone',
    search: 'Search by name',
    note: 'They reach every campaign in this group and none beside it. Someone who holds the role for the whole organization already reaches every campaign and is not listed.',
    noMatch: 'No campaign lead or campaign chair of a campaign matches that name.',
    already: (name: string, group: string) => `${name} already covers ${group}.`,
    moreMatches: `Showing the first ${SHOWN}. Type more of the name.`,
    assign: (name: string) => `Assign ${name}`,
    assignTo: (name: string, group: string) => `Assign ${name} to ${group}`,
    remove: 'Remove',
    removeFrom: (name: string, group: string) => `Remove ${name} from ${group}`,
    wait: 'Wait for the current change to finish.',
    self: 'Another Admin must change your own assignment.',
    same: 'Someone else has the same name, role and campaign. Change the role in one of the campaigns first.',
    noName: 'Name not available',
    assigned: (name: string, group: string) => `${name} now covers ${group}.`,
    removed: (name: string, group: string) => `${name} no longer covers ${group}.`,
    refused: 'Nothing changed. The person\'s role or this group changed since the list was read. Check the list and try again.',
    unconfirmed: 'The change could not be confirmed. Check the list before you try again.',
  },
  es: {
    title: 'Líderes de campaña y presidencias de campaña',
    loading: 'Cargando quién cubre este grupo',
    loadingBody: 'Buscando a las personas asignadas aquí.',
    failed: 'No se pudo leer quién cubre este grupo. Inténtalo de nuevo.',
    retry: 'Intentar de nuevo',
    none: 'Ningún líder ni presidencia de campaña cubre este grupo todavía.',
    role: { coordinator: 'Líder de campaña', vp: 'Presidencia de campaña' },
    of: (role: string, chapters: string) => `${role} de ${chapters}`,
    and: ' y ',
    through: (group: string) => `Lo cubre a través de ${group}`,
    add: 'Añadir a alguien',
    search: 'Buscar por nombre',
    note: 'Tendrá acceso a todas las campañas de este grupo y a ninguna de fuera. Quien tiene el rol para toda la organización ya tiene acceso a todas las campañas y no aparece aquí.',
    noMatch: 'Ningún líder ni presidencia de campaña coincide con ese nombre.',
    already: (name: string, group: string) => `${name} ya cubre ${group}.`,
    moreMatches: `Se muestran los primeros ${SHOWN}. Escribe más letras del nombre.`,
    assign: (name: string) => `Asignar a ${name}`,
    assignTo: (name: string, group: string) => `Asignar a ${name} a ${group}`,
    remove: 'Quitar',
    removeFrom: (name: string, group: string) => `Quitar a ${name} de ${group}`,
    wait: 'Espera a que termine el cambio actual.',
    self: 'Otro Administrador/a debe cambiar tu propia asignación.',
    same: 'Otra persona tiene el mismo nombre, rol y campaña. Cambia primero el rol en una de las campañas.',
    noName: 'Nombre no disponible',
    assigned: (name: string, group: string) => `${name} ahora cubre ${group}.`,
    removed: (name: string, group: string) => `${name} ya no cubre ${group}.`,
    refused: 'No cambió nada. El rol de la persona o este grupo cambió desde que se leyó la lista. Revisa la lista e inténtalo de nuevo.',
    unconfirmed: 'No se pudo confirmar el cambio. Revisa la lista antes de intentarlo de nuevo.',
  },
} as const;

const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/gu, '').toLocaleLowerCase().trim();
const keyOf = (person: GroupOfficer) => `${person.userId}:${person.role}`;

export function GroupOfficersCard({ writer, organizationId, selfId, group, above, onDenied }: {
  writer: MobileSessionWriter;
  organizationId: string;
  selfId: string | null;
  group: PlacedGroup;
  /** The groups above this one, whose people cover it as well. */
  above: readonly PlacedGroup[];
  onDenied: () => void;
}) {
  const { language, t } = useNativeUi();
  const copy = COPY[language];
  const [officers, setOfficers] = useState<GroupOfficer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [name, setName] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ done: boolean; text: string; spoken?: string; adding: boolean } | null>(null);
  // The last read that came back: it can move the rows above the answer.
  const [settled, setSettled] = useState(0);
  const running = useRef(false);
  const denied = useRef(onDenied);
  denied.current = onDenied;
  // Drawn with the person's name and the group's; said without them.
  useOutcomeAnnouncement(outcome?.done ? outcome.spoken ?? null : null);
  // Once when the answer is there, and once more when the list was read again.
  const answerLine = useOutcomeInView(outcome ? `${settled}:${outcome.text}` : null, busyKey !== null);

  useEffect(() => {
    let current = true;
    withReadDeadline(readGroupArrangement(writer, organizationId)).then(
      (arrangement) => {
        if (!current) return;
        setOfficers(arrangement.officers);
        setFailed(false);
        setSettled(revision);
      },
      (error: unknown) => {
        if (!current) return;
        if (classifyOrganizationGroupError(error) === 'denied') {
          denied.current();
          return;
        }
        setOfficers(null);
        setFailed(true);
        setSettled(revision);
      },
    );
    return () => { current = false; };
  }, [writer, organizationId, revision]);

  const shown = (person: GroupOfficer) => person.name || copy.noName;
  const describe = (person: GroupOfficer) => {
    const role = copy.role[person.role];
    const last = person.chapters.at(-1);
    if (!last) return role;
    const rest = person.chapters.slice(0, -1).join(', ');
    return copy.of(role, rest ? `${rest}${copy.and}${last}` : last);
  };

  async function save(person: GroupOfficer, enabled: boolean) {
    if (running.current) return;
    running.current = true;
    setBusyKey(keyOf(person));
    setOutcome(null);
    try {
      await withReadDeadline(setGroupOfficer(writer, organizationId, person, group.id, enabled));
      setOutcome({ done: true, adding: enabled, text: (enabled ? copy.assigned : copy.removed)(shown(person), group.path),
        spoken: (enabled ? copy.assigned : copy.removed)(t('this person'), t('this group')) });
      if (enabled) setName('');
    } catch (error: unknown) {
      // A refusal is an answer: the person's role or the region changed since the list was read.
      const kind = classifyOrganizationGroupError(error);
      setOutcome({ done: false, adding: enabled, text: kind === 'denied' || kind === 'invalid' ? copy.refused : copy.unconfirmed });
    } finally {
      running.current = false;
      setBusyKey(null);
      setRevision((value) => value + 1);
    }
  }

  const direct = officers?.filter((person) => person.groups.includes(group.id)) ?? [];
  const through = above.flatMap((parent) => (officers ?? [])
    .filter((person) => person.groups.includes(parent.id) && !person.groups.includes(group.id))
    .map((person) => ({ person, parent })));
  const query = fold(name);
  const matches = query ? (officers ?? []).filter((person) => !person.groups.includes(group.id) && fold(person.name).includes(query)) : [];
  // Someone assigned a moment ago, whose answer was lost, still stands in the search: say so instead of "no one".
  const already = query && matches.length === 0 ? direct.filter((person) => fold(person.name).includes(query)) : [];
  const answer = outcome ? (
    <View ref={answerLine} collapsable={false}>
      {outcome.done ? <Body>{outcome.text}</Body> : <Notice>{outcome.text}</Notice>}
    </View>
  ) : null;
  // The answer to an assignment stands at the search, where the button was; without a list it stands on top.
  const answerAtSearch = Boolean(outcome?.adding && officers && !failed);
  // Two people whose name, role and chapters read the same cannot be told apart here.
  const same = (person: GroupOfficer) => (officers ?? []).filter((other) => fold(other.name) === fold(person.name) && describe(other) === describe(person)).length > 1;
  const action = (person: GroupOfficer, enabled: boolean) => {
    if (person.userId === selfId) return <Body muted>{copy.self}</Body>;
    if (same(person)) return <Body muted>{copy.same}</Body>;
    return (
      <Button
        label={enabled ? copy.assign(shown(person)) : copy.remove}
        accessibilityLabel={(enabled ? copy.assignTo : copy.removeFrom)(shown(person), group.path)}
        variant={enabled ? 'secondary' : 'destructive'}
        fitWords
        busy={busyKey === keyOf(person)}
        disabled={busyKey !== null}
        disabledReason={copy.wait}
        onPress={() => { void save(person, enabled); }}
      />
    );
  };

  return (
    <Card>
      <Heading level={2}>{keepSlashedWords(copy.title)}</Heading>
      {answerAtSearch ? null : answer}
      {failed ? (
        <>
          <Notice>{copy.failed}</Notice>
          <Button label={copy.retry} variant="secondary" onPress={() => { setFailed(false); setRevision((value) => value + 1); }} />
        </>
      ) : !officers ? (
        <StateMessage loading compact title={copy.loading} body={copy.loadingBody} />
      ) : (
        <>
          {direct.length + through.length === 0 ? <Body muted>{copy.none}</Body> : null}
          {direct.map((person) => (
            <View key={keyOf(person)} style={styles.row}>
              <Body>{shown(person)}</Body>
              <Body muted>{keepSlashedWords(describe(person))}</Body>
              {action(person, false)}
            </View>
          ))}
          {through.map(({ person, parent }) => (
            <View key={`${keyOf(person)}:${parent.id}`} style={styles.row}>
              <Body>{shown(person)}</Body>
              <Body muted>{keepSlashedWords(describe(person))}</Body>
              <Body muted>{copy.through(parent.path)}</Body>
            </View>
          ))}
          <Heading level={3}>{copy.add}</Heading>
          <SearchField value={name} onChangeText={(value) => { setName(value); setOutcome(null); }} placeholder={copy.search} accessibilityLabel={`${copy.add}: ${copy.search}`} />
          {answerAtSearch ? answer : null}
          <Body muted>{copy.note}</Body>
          {already.slice(0, SHOWN).map((person) => <Body key={keyOf(person)}>{copy.already(shown(person), group.path)}</Body>)}
          {query && matches.length + already.length === 0 ? <Body>{copy.noMatch}</Body> : null}
          {matches.slice(0, SHOWN).map((person) => (
            <View key={keyOf(person)} style={styles.row}>
              <Body>{shown(person)}</Body>
              <Body muted>{keepSlashedWords(describe(person))}</Body>
              {action(person, true)}
            </View>
          ))}
          {matches.length > SHOWN ? <Body muted>{copy.moreMatches}</Body> : null}
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs, paddingVertical: spacing.xs },
});
