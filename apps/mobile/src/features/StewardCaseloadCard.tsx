import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { caseloadAverageText, summarizeStewardCaseloads, withCaseloadOverdue } from '../../../../src/lib/stewardCaseload.js';
import { Body, Button, ButtonRow, Card, Heading } from '../components/ui';
import { StatusPill } from '../components/StatusPill';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { CASE_ACCESS_FAILURE_COPY, recordCaseAccess } from '../services/caseAccessHistory';
import { loadCoordinatorChapters, type ChapterCaseDeadline, type ChapterCaseRow, type CoordinatorChapter } from '../services/chapterCaseQueue';
import { loadChapterStewards, loadStaffRoster, type ChapterStaffPerson } from '../services/staffRoster';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { CaseStewardAssignment } from './CaseStewardAssignment';
import { useStaffCaseWords } from './staffCaseCopy';

// REQ-UNIONGROUND-COORDINATOR-CASELOAD-BALANCING-20261218 (#14676):
// the website's Caseload by steward on the phone Case queue. Open and
// overdue cases per steward in the selected chapter, the chapter's average and
// a mark on stewards well above it (src/lib/stewardCaseload.js, the website's
// rule). The rows are the queue's own active cases (list_coordinator_cases), so
// a case the coordinator cannot see is never counted. One chapter is counted at
// a time, the open one first; another one they cover that has cases in the queue
// can be chosen (#16459). A chapter only a shared case comes from is not offered:
// its other cases are not theirs, so an average would mislead. A case's Reassign
// opens the phone's Case assignment card (assign_member_case) and a save
// records the updated_case access-history entry, as on the case screen.
type CaseloadSummary = {
  rows: { userId: string; name: string; open: number; overdue: number; caseIds: string[]; aboveAverage: boolean }[];
  average: number;
  unassigned: number;
};

type Props = {
  chapterID: string | null;
  rows: readonly ChapterCaseRow[];
  others?: readonly ChapterCaseRow[];
  deadlines: readonly ChapterCaseDeadline[] | null | 'failed';
  capped: boolean;
  onRefresh: () => void;
};

const NO_ROWS: readonly ChapterCaseRow[] = [];

export function StewardCaseloadCard({ chapterID: openChapterID, rows: openRows, others = NO_ROWS, deadlines, capped, onRefresh }: Props) {
  const { language, locale, t } = useNativeUi();
  const w = useStaffCaseWords();
  const theme = useTheme();
  const router = useRouter();
  const { mode, chapterMemberships } = useApp();
  const [covered, setCovered] = useState<CoordinatorChapter[]>([]);
  const [chosenChapter, setChosenChapter] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const hasOthers = others.length > 0;
  useEffect(() => {
    let live = true;
    setCovered([]);
    if (!hasOthers) return undefined;
    loadCoordinatorChapters().then((places) => { if (live) setCovered(places); }, () => { /* swallow-ok: the open chapter's counts stay */ });
    return () => { live = false; };
  }, [openChapterID, hasOthers]);
  const chapters = useMemo(() => {
    const listed = new Set(others.map((row) => row.chapterID));
    return covered.filter((place) => place.id !== openChapterID && listed.has(place.id));
  }, [covered, others, openChapterID]);
  const chapterID = chapters.some((place) => place.id === chosenChapter) ? chosenChapter : openChapterID;
  const rows = useMemo(() => (chapterID === openChapterID ? openRows : others.filter((row) => row.chapterID === chapterID)), [chapterID, openChapterID, openRows, others]);
  const [roster, setRoster] = useState<ChapterStaffPerson[] | null | 'failed'>(null);
  const [openSteward, setOpenSteward] = useState<string | null>(null);
  const [reassigning, setReassigning] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    setRoster(null);
    (chapterID === openChapterID || !chapterID ? loadStaffRoster() : loadChapterStewards(chapterID)).then((people) => { if (live) setRoster(people); }, () => { if (live) setRoster('failed'); });
    return () => { live = false; };
  }, [chapterID, openChapterID]);

  const overdueKnown = Array.isArray(deadlines);
  const cases = useMemo(() => {
    const stepRows = Array.isArray(deadlines)
      ? deadlines.map((row) => ({ case_id: row.caseID, id: row.id, label: row.label, due_at: row.dueAt, status: row.status, time_zone: row.timeZone }))
      : [];
    // Only active cases are an open caseload (#14783).
    return withCaseloadOverdue(rows.filter((row) => row.status === 'active').map((row) => ({
      id: row.id, chapterId: chapterID, status: row.status, deadline: row.deadline ?? null, timeZone: row.deadlineTimeZone ?? null,
      stewardUserId: row.stewardID ?? null, stewardName: row.stewardName ?? null,
    })), stepRows) as Array<{ id: string; overdue: boolean }>;
  }, [rows, deadlines, chapterID]);
  const summary: CaseloadSummary = useMemo(() => summarizeStewardCaseloads({
    cases: cases.map((item) => ({ ...item, overdue: overdueKnown && item.overdue })),
    stewards: Array.isArray(roster) ? roster : [],
    chapterId: chapterID,
  }), [cases, roster, chapterID, overdueKnown]);
  const byID = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const overdueByID = useMemo(() => new Map(cases.map((item) => [item.id, overdueKnown && item.overdue])), [cases, overdueKnown]);

  if (!chapterID) return null;
  const caseLabel = (row: ChapterCaseRow) => row.reference || t('Issue');
  const stewardName = (name: string) => name || w('Unnamed committee member', 'Miembro del comité sin nombre');
  const openText = (count: number) => w(`${count.toLocaleString(locale)} open`, `${count.toLocaleString(locale)} ${count === 1 ? 'abierto' : 'abiertos'}`);
  const overdueText = (count: number) => w(`${count.toLocaleString(locale)} overdue`, `${count.toLocaleString(locale)} con plazo vencido`);
  const highText = w('Well above average', 'Muy por encima del promedio');
  const average = caseloadAverageText(summary.average, language === 'es' ? 'es-US' : 'en-US');
  const reassignRow = reassigning ? byID.get(reassigning) ?? null : null;
  const canReassign = mode === 'authenticated';
  const openChapterName = covered.find((place) => place.id === openChapterID)?.name
    ?? chapterMemberships?.find((entry) => entry.chapterID === openChapterID)?.name ?? openChapterID ?? '';
  const choices = chapters.length > 0 && openChapterID ? [{ id: openChapterID, name: openChapterName }, ...chapters] : [];
  const chapterName = choices.find((place) => place.id === chapterID)?.name ?? '';

  // Steward rows are level-1 cards on the page, as the queue's case cards are;
  // nothing is nested card in card.
  return <>
    <Heading level={2}>{w('Caseload by committee member', 'Carga de asuntos por miembro del comité')}</Heading>
    {choices.length > 0 ? <>
      <Button fitWords label={w(`Campaign: ${chapterName}`, `Campaña: ${chapterName}`)} variant="secondary" expanded={choosing}
        onPress={() => setChoosing(!choosing)} />
      {choosing ? choices.map((place) => <Button key={place.id} fitWords label={place.name} variant="secondary" selected={place.id === chapterID}
        onPress={() => { setChosenChapter(place.id); setChoosing(false); setOpenSteward(null); setReassigning(null); }} />) : null}
    </> : null}
    <Body muted>
      {summary.rows.length
        ? w(`Campaign average: ${average} open issues per committee member.`, `Promedio de la campaña: ${average} asuntos abiertos por miembro del comité.`)
        : w('No committee members in this campaign have open issues you can see.', 'En esta campaña ningún miembro del comité tiene asuntos abiertos que puedas ver.')}
      {summary.unassigned > 0 ? ` ${w(
        summary.unassigned === 1 ? '1 open issue has no committee member.' : `${summary.unassigned.toLocaleString(locale)} open issues have no committee member.`,
        summary.unassigned === 1 ? '1 asunto abierto no tiene miembro del comité.' : `${summary.unassigned.toLocaleString(locale)} asuntos abiertos no tienen miembro del comité.`,
      )}` : ''}
    </Body>
    {summary.rows.map((row) => {
      const name = stewardName(row.name);
      const figures = [openText(row.open), overdueKnown && row.overdue > 0 ? overdueText(row.overdue) : '', row.aboveAverage ? highText : ''].filter(Boolean);
      const expanded = openSteward === row.userId;
      return <Card key={row.userId} accent={row.aboveAverage ? theme.destructive : undefined}>
        <Heading level={3}>{name}</Heading>
        <Body>{figures.filter((text) => text !== highText).join(' · ')}</Body>
        {row.aboveAverage ? <StatusPill label={highText} tone="danger" /> : null}
        {row.open > 0 ? <Button fitWords label={expanded ? w('Hide issues', 'Ocultar los asuntos') : w('Show issues', 'Ver los asuntos')} variant="secondary"
          accessibilityLabel={`${expanded ? w('Hide issues', 'Ocultar los asuntos') : w('Show issues', 'Ver los asuntos')}, ${name}, ${figures.join(', ')}`}
          expanded={expanded} onPress={() => setOpenSteward(expanded ? null : row.userId)} /> : null}
        {expanded ? row.caseIds.map((caseID) => {
          const item = byID.get(caseID);
          if (!item) return null;
          const label = caseLabel(item);
          const overdue = overdueByID.get(caseID) === true;
          // #14829 area 2: each case opens its case file, as the queue's case
          // cards do; the case screen says why when the person cannot open it.
          return <View key={caseID} style={{ gap: 8, paddingTop: 8 }}>
            <Body fitWords>{label}{item.title ? ` · ${item.title}` : ''}{overdue ? ` · ${t('Overdue')}` : ''}</Body>
            <ButtonRow>
              <Button fitWords keepPill label={t('Open issue')} variant="secondary"
                accessibilityLabel={t('Open {reference}', { reference: label })}
                onPress={() => router.push(`/issue/${encodeURIComponent(caseID)}` as never)} />
              {canReassign ? <Button fitWords keepPill label={w('Reassign', 'Reasignar')} variant="secondary" selected={reassigning === caseID}
                accessibilityLabel={w(`Reassign ${label}`, `Reasignar ${label}`)}
                onPress={() => { setReassigning(reassigning === caseID ? null : caseID); setSaved(false); }} /> : null}
            </ButtonRow>
          </View>;
        }) : null}
      </Card>;
    })}
    {reassignRow ? <>
      <CaseloadReassign key={reassignRow.id} row={reassignRow} onSaved={() => setSaved(true)} />
      <Button fitWords label={w('Close reassignment', 'Cerrar la reasignación')} variant="secondary" onPress={() => setReassigning(null)} />
    </> : reassigning ? <Body muted>{w('That issue is no longer open in the queue.', 'Ese asunto ya no está abierto en la cola.')}</Body> : null}
    {saved ? <Button fitWords label={w('Refresh the counts', 'Actualizar el recuento')} variant="secondary" onPress={() => { setSaved(false); setReassigning(null); onRefresh(); }} /> : null}
    <Body muted>{w(
      'Counts cover this campaign’s active issues you can see. Issues of other campaigns are not counted here. Well above average means at least half again the campaign’s average and at least 2 issues more.',
      'El recuento incluye los asuntos activos de esta campaña que puedes ver. Aquí no se cuentan los asuntos de otras campañas. Muy por encima del promedio significa al menos la mitad más que el promedio de la campaña y al menos 2 asuntos más.',
    )}</Body>
    {capped ? <Body muted>{w(`Only the first ${rows.length.toLocaleString(locale)} active issues of this campaign are counted.`, `Solo se cuentan los primeros ${rows.length.toLocaleString(locale)} asuntos activos de esta campaña.`)}</Body> : null}
    {deadlines === 'failed' ? <Body muted>{w('Overdue counts didn’t load, so none are shown. Open counts are current.', 'No se cargó el número de asuntos con plazo vencido, así que no se muestra. El número de asuntos abiertos sí está actualizado.')}</Body> : null}
    {deadlines === null ? <Body muted>{w('Loading overdue counts…', 'Cargando los asuntos con plazo vencido…')}</Body> : null}
    {roster === 'failed' ? <Body muted>{w('The committee member list didn’t load, so only committee members with open issues are shown.', 'No se cargó la lista de miembros del comité, así que solo se muestran los que tienen asuntos abiertos.')}</Body> : null}
  </>;
}

// Mounted only for the chosen case: the phone's Case assignment card, and after
// a save the updated_case access-history entry the case screen also writes,
// with its own failure line when that entry is not recorded.
function CaseloadReassign({ row, onSaved }: { row: ChapterCaseRow; onSaved: () => void }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const { session, organizationID } = useApp();
  const writer = useBusinessWriter();
  const userID = session?.user.id ?? null;
  const [receiptFailure, setReceiptFailure] = useState<string | null>(null);
  const recordSaved = async () => {
    onSaved();
    if (!userID) return;
    const receipt = await recordCaseAccess(writer, 'updated_case', { caseID: row.id, subjectUserID: row.ownerID ?? null, actorUserID: userID, organizationID: organizationID ?? null });
    setReceiptFailure(receipt === 'recorded' ? null : t(CASE_ACCESS_FAILURE_COPY.updated_case[receipt]));
  };
  return <>
    <CaseStewardAssignment caseID={row.id} onSaved={recordSaved} />
    {receiptFailure ? <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{receiptFailure}</Body> : null}
  </>;
}
