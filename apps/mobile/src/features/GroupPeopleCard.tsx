// #9491: who is in a department or another group below a unit or a chapter, on
// iPhone and Android: add somebody, move them, take them out. The same card in
// an Admin's Organization groups and in an officer's Your groups; the server
// decides on the role in use, and the card shows nothing to anybody else.
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { OptionPicker } from '../components/optionPicker';
import { Body, Button, ButtonRow, Card, Heading, Notice, SearchField, StateMessage, useOutcomeAnnouncement } from '../components/ui';
import { useOutcomeInView } from '../components/useOutcomeInView';
import { withReadDeadline } from '../lib/readDeadline';
import { useNativeUi } from '../lib/useNativeUi';
import { GROUP_PEOPLE_PAGE, readGroupPeople, setGroupPerson, type GroupPeoplePage, type GroupPerson, type PlacementHat } from '../services/groupPlacements';
import { classifyOrganizationGroupError, isStaleMove } from '../services/organizationGroups';
import type { MobileSessionWriter } from '../services/supabase';
import { spacing } from '../theme/tokens';

const TYPING_PAUSE = 350;
const COPY = {
  en: {
    title: 'People in this group',
    loading: 'Loading the people in this group',
    loadingBody: 'Getting who is placed here.',
    failed: 'The people in this group could not be read. Try again.',
    retry: 'Try again',
    none: 'No one is in this group yet.',
    also: (groups: string) => `Also in ${groups}`,
    and: ' and ',
    sameName: 'Someone else in this list has the same name. Check who you mean first.',
    page: (page: number) => `Page ${page}`,
    previous: 'Previous',
    next: 'Next',
    add: 'Add someone',
    search: 'Search by name',
    noteUnit: (name: string) => `You can add people who are in ${name}. They get this group's notices. Who can see their issues does not change.`,
    noteChapter: (name: string) => `You can add workers of ${name}. They get this group's notices. Who can see their issues does not change.`,
    searching: 'Searching…',
    searchFailed: 'The search did not finish. Type the name again.',
    noMatchUnit: (name: string) => `No one in ${name} matches that name. On the website, a campaign chair or Admin of the campaign adds people to ${name}.`,
    noMatchChapter: (name: string) => `No worker of ${name} matches that name.`,
    moreMatches: `Showing the first ${GROUP_PEOPLE_PAGE}. Type more of the name.`,
    here: 'Already in this group',
    addOne: (name: string) => `Add ${name}`,
    addTo: (name: string, group: string) => `Add ${name} to ${group}`,
    move: 'Move',
    moveOne: (name: string) => `Move ${name}`,
    moveTo: 'Move to',
    choose: 'Choose where they go.',
    cancel: 'Cancel',
    takeOut: 'Take out',
    takeOutOf: (name: string, group: string) => `Take ${name} out of ${group}`,
    wait: 'Wait for the current change to finish.',
    noName: 'Name not available',
    placed: (name: string, group: string) => `${name} is now in ${group}.`,
    takenOut: (name: string, group: string) => `${name} is no longer in ${group}.`,
    refused: 'Nothing changed. The person or this group changed since the list was read. Check the list and try again.',
    unconfirmed: 'The change could not be confirmed. Check the list before you try again.',
  },
  es: {
    title: 'Personas en este grupo',
    loading: 'Cargando las personas de este grupo',
    loadingBody: 'Buscando quién está aquí.',
    failed: 'No se pudo leer quién está en este grupo. Inténtalo de nuevo.',
    retry: 'Intentar de nuevo',
    none: 'Todavía no hay nadie en este grupo.',
    also: (groups: string) => `También en ${groups}`,
    and: ' y ',
    sameName: 'Otra persona de esta lista tiene el mismo nombre. Comprueba primero a quién te refieres.',
    page: (page: number) => `Página ${page}`,
    previous: 'Anterior',
    next: 'Siguiente',
    add: 'Añadir a alguien',
    search: 'Buscar por nombre',
    noteUnit: (name: string) => `Puedes añadir a personas que estén en ${name}. Reciben los avisos de este grupo. No cambia quién puede ver sus asuntos.`,
    noteChapter: (name: string) => `Puedes añadir a trabajadores de ${name}. Reciben los avisos de este grupo. No cambia quién puede ver sus asuntos.`,
    searching: 'Buscando…',
    searchFailed: 'La búsqueda no terminó. Escribe el nombre de nuevo.',
    noMatchUnit: (name: string) => `Nadie en ${name} coincide con ese nombre. En el sitio web, la presidencia o la administración de la campaña añade personas a ${name}.`,
    noMatchChapter: (name: string) => `Ningún trabajador de ${name} coincide con ese nombre.`,
    moreMatches: `Se muestran los primeros ${GROUP_PEOPLE_PAGE}. Escribe más letras del nombre.`,
    here: 'Ya está en este grupo',
    addOne: (name: string) => `Añadir a ${name}`,
    addTo: (name: string, group: string) => `Añadir a ${name} a ${group}`,
    move: 'Mover',
    moveOne: (name: string) => `Mover a ${name}`,
    moveTo: 'Mover a',
    choose: 'Elige a qué grupo va.',
    cancel: 'Cancelar',
    takeOut: 'Sacar',
    takeOutOf: (name: string, group: string) => `Sacar a ${name} de ${group}`,
    wait: 'Espera a que termine el cambio actual.',
    noName: 'Nombre no disponible',
    placed: (name: string, group: string) => `${name} ahora está en ${group}.`,
    takenOut: (name: string, group: string) => `${name} ya no está en ${group}.`,
    refused: 'No cambió nada. La persona o este grupo cambió desde que se leyó la lista. Revisa la lista e inténtalo de nuevo.',
    unconfirmed: 'No se pudo confirmar el cambio. Revisa la lista antes de intentarlo de nuevo.',
  },
} as const;

export function GroupPeopleCard({ writer, organizationId, hat, group }: {
  writer: MobileSessionWriter;
  organizationId: string;
  hat: PlacementHat;
  group: { id: string; name: string };
}) {
  const { language, t } = useNativeUi();
  const copy = COPY[language];
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ page: GroupPeoplePage; offset: number } | null>(null);
  const [hidden, setHidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const [find, setFind] = useState('');
  const [found, setFound] = useState<{ query: string; page: GroupPeoplePage | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ userId: string; to: string } | null>(null);
  const [outcome, setOutcome] = useState<{ done: boolean; text: string; spoken?: string } | null>(null);
  const running = useRef(false);
  const query = find.trim();
  // Drawn with the person's name and the group's; said without them.
  useOutcomeAnnouncement(outcome?.done ? outcome.spoken ?? null : null);
  const answerLine = useOutcomeInView(outcome, busyId !== null);

  useEffect(() => {
    let current = true;
    withReadDeadline(readGroupPeople(writer, organizationId, hat, group.id, { offset })).then(
      (page) => {
        if (!current) return;
        // The last person of a page was taken out: go back one page.
        if (page && offset > 0 && page.people.length === 0) {
          setOffset(offset - GROUP_PEOPLE_PAGE);
          return;
        }
        setHidden(!page);
        setResult(page ? { page, offset } : null);
        setFailed(false);
      },
      (error: unknown) => {
        if (!current) return;
        // Not this person's to change, or a server that does not know it yet: nothing is shown.
        const kind = classifyOrganizationGroupError(error);
        if (kind === 'denied' || kind === 'unavailable') setHidden(true);
        else setFailed(true);
      },
    );
    return () => { current = false; };
  }, [writer, organizationId, hat, group.id, offset, revision]);

  useEffect(() => {
    if (!query) return undefined;
    let current = true;
    const timer = setTimeout(() => {
      withReadDeadline(readGroupPeople(writer, organizationId, hat, group.id, { find: query })).then(
        (page) => { if (current) setFound({ query, page }); },
        () => { if (current) setFound({ query, page: null }); },
      );
    }, TYPING_PAUSE);
    return () => { current = false; clearTimeout(timer); };
  }, [writer, organizationId, hat, group.id, query, revision]);

  const answer = outcome ? (
    <View ref={answerLine} collapsable={false}>
      {outcome.done ? <Body fitWords>{outcome.text}</Body> : <Notice>{outcome.text}</Notice>}
    </View>
  ) : null;
  // A press that was refused still gets its answer when the reach has gone with it.
  if (hidden) return answer ? <Card>{answer}</Card> : null;

  const shown = (person: GroupPerson) => person.name || copy.noName;
  async function save(person: GroupPerson, change: { from?: string; to?: string }, done: string, spoken: string) {
    if (running.current) return;
    running.current = true;
    setBusyId(person.userId);
    setOutcome(null);
    try {
      await withReadDeadline(setGroupPerson(writer, organizationId, hat, person.userId, change));
      setOutcome({ done: true, text: done, spoken });
      if (!change.from) setFind('');
    } catch (error: unknown) {
      // A refusal is an answer: the person, the group or the caller's own reach changed since the list was read.
      const kind = classifyOrganizationGroupError(error);
      setOutcome({ done: false, text: kind === 'denied' || kind === 'invalid' || isStaleMove(error) ? copy.refused : copy.unconfirmed });
    } finally {
      running.current = false;
      setBusyId(null);
      setMoving(null);
      setRevision((value) => value + 1);
    }
  }

  const names = (list: readonly string[]) => list.length > 1 ? `${list.slice(0, -1).join(', ')}${copy.and}${list.at(-1) ?? ''}` : list[0] ?? '';
  const described = (person: GroupPerson) => (
    <>
      <Body fitWords>{shown(person)}</Body>
      {person.also.length > 0 ? <Body muted fitWords>{copy.also(names(person.also))}</Body> : null}
      {person.sameName ? <Body muted>{copy.sameName}</Body> : null}
    </>
  );
  const page = result?.page ?? null;
  const pageNumber = result ? result.offset / GROUP_PEOPLE_PAGE + 1 : 1;
  const matches = found?.query === query ? found : null;

  return (
    <Card>
      <Heading level={2} fitWords>{copy.title}</Heading>
      {answer}
      {failed ? (
        <>
          <Notice>{copy.failed}</Notice>
          <Button label={copy.retry} variant="secondary" onPress={() => { setFailed(false); setRevision((value) => value + 1); }} />
        </>
      ) : !page ? (
        <StateMessage loading compact title={copy.loading} body={copy.loadingBody} />
      ) : (
        <>
          {page.total === 0 ? <Body muted>{copy.none}</Body> : null}
          {page.people.map((person) => (
            <View key={person.userId} style={styles.row}>
              {described(person)}
              <ButtonRow>
                {page.moveTo.length > 0 ? (
                  <Button
                    label={copy.move}
                    accessibilityLabel={copy.moveOne(shown(person))}
                    variant="secondary"
                    selected={moving?.userId === person.userId}
                    disabled={busyId !== null}
                    disabledReason={copy.wait}
                    onPress={() => { setOutcome(null); setMoving(moving?.userId === person.userId ? null : { userId: person.userId, to: '' }); }}
                  />
                ) : null}
                <Button
                  label={copy.takeOut}
                  accessibilityLabel={copy.takeOutOf(shown(person), group.name)}
                  variant="destructive"
                  busy={busyId === person.userId}
                  disabled={busyId !== null}
                  disabledReason={copy.wait}
                  onPress={() => { void save(person, { from: group.id }, copy.takenOut(shown(person), group.name), copy.takenOut(t('this person'), t('this group'))); }}
                />
              </ButtonRow>
              {moving?.userId === person.userId ? (
                <>
                  <OptionPicker
                    label={copy.moveTo}
                    value={moving.to}
                    options={page.moveTo.map((place) => ({ id: place.id, label: place.path }))}
                    onChange={(to) => { if (busyId === null) setMoving({ userId: person.userId, to }); }}
                    t={t}
                  />
                  <Button
                    label={copy.moveOne(shown(person))}
                    fitWords
                    busy={busyId === person.userId}
                    disabled={busyId !== null || !moving.to}
                    disabledReason={busyId !== null ? copy.wait : copy.choose}
                    onPress={() => {
                      const place = page.moveTo.find((row) => row.id === moving.to);
                      if (place) void save(person, { from: group.id, to: place.id }, copy.placed(shown(person), place.path), copy.placed(t('this person'), t('the group you chose')));
                    }}
                  />
                  <Button label={copy.cancel} variant="quiet" disabled={busyId !== null} disabledReason={copy.wait} onPress={() => setMoving(null)} />
                </>
              ) : null}
            </View>
          ))}
          {pageNumber > 1 || page.hasMore ? (
            <>
              <Body muted>{copy.page(pageNumber)}</Body>
              <ButtonRow>
                {pageNumber > 1 ? <Button label={copy.previous} variant="secondary" disabled={busyId !== null} disabledReason={copy.wait} onPress={() => setOffset((pageNumber - 2) * GROUP_PEOPLE_PAGE)} /> : null}
                {page.hasMore ? <Button label={copy.next} variant="secondary" disabled={busyId !== null} disabledReason={copy.wait} onPress={() => setOffset(pageNumber * GROUP_PEOPLE_PAGE)} /> : null}
              </ButtonRow>
            </>
          ) : null}
          <Heading level={3} fitWords>{copy.add}</Heading>
          <SearchField value={find} onChangeText={(value) => { setFind(value); setOutcome(null); }} placeholder={copy.search} accessibilityLabel={`${copy.add}: ${copy.search}`} />
          <Body muted fitWords>{(page.within.unit ? copy.noteUnit : copy.noteChapter)(page.within.name)}</Body>
          {query && !matches ? <Body muted>{copy.searching}</Body> : null}
          {matches && !matches.page ? <Notice>{copy.searchFailed}</Notice> : null}
          {matches?.page?.people.length === 0 ? <Body fitWords>{(page.within.unit ? copy.noMatchUnit : copy.noMatchChapter)(page.within.name)}</Body> : null}
          {(query && matches?.page ? matches.page.people : []).map((person) => (
            <View key={person.userId} style={styles.row}>
              {described(person)}
              {person.here ? <Body muted>{copy.here}</Body> : (
                <Button
                  label={copy.addOne(shown(person))}
                  accessibilityLabel={copy.addTo(shown(person), group.name)}
                  variant="secondary"
                  fitWords
                  busy={busyId === person.userId}
                  disabled={busyId !== null}
                  disabledReason={copy.wait}
                  onPress={() => { void save(person, { to: group.id }, copy.placed(shown(person), group.name), copy.placed(t('this person'), t('this group'))); }}
                />
              )}
            </View>
          ))}
          {query && matches?.page?.hasMore ? <Body muted>{copy.moreMatches}</Body> : null}
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs, paddingVertical: spacing.xs },
});
