import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert } from 'react-native';
import { regionalDatePattern } from '../../../../src/lib/regionalFormats.js';
import { Body, Button, Card, Heading, Notice, Screen, StateMessage, StatusPill } from '../components/ui';
import { isMemberContactKey, memberContactText, type MemberContactKey, type MemberContactText } from '../lib/memberContactCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { useBusinessOperation, useBusinessRequests, useBusinessState, useBusinessWriter, useLoginID } from '../lib/useBusinessWriter';
import { haptics } from '../services/haptics';
import {
  archiveImportBatch, checkImportBatch, chooseImportFile, commitImportBatch, discardImportRun, IMPORT_BATCH_ROWS, IMPORT_FIELDS,
  IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, importFailure, importRun, listImportBatches, mapImportColumn, mappedRows, mappingProblems,
  markImportChecked, phonePreview, startOverImport, subscribeImportRun, unanswered, uploadImport,
  type ImportBatch, type ImportBatchReply, type ImportCursor, type ImportFailure, type ImportProblem, type ImportRowError, type ImportState, type PhoneEntry,
} from '../services/memberImport';
import { useMemberNavigationLabels } from '../services/memberSwitches';
import { useApp } from '../state/AppProvider';
import { AdvisorChoice } from './AdvisorLocal';

// Record #16162: the website's import of member records (Member operations,
// Imports) for an Admin of the whole organization. The same server functions
// decide who may import and check every row. The grievance import and the
// archive stay on the website.

const PREVIEW_ROWS = 3;
// As many phone rows as the website's preview lists, the ones to fix first.
const PHONE_ROWS = 50;
// The server lists at most this many errors of one upload.
const LISTED_ERRORS = 100;
const FAILURES: Record<ImportFailure, MemberContactKey> = {
  practice: 'practice', verification: 'verification', access: 'access', refused: 'refused', failed: 'failed',
  unconfirmed: 'stageUnconfirmed', gone: 'stageGone',
};
const STATE_TONES: Record<ImportState, 'ok' | 'info' | 'due' | 'danger'> = { committed: 'ok', validated: 'info', uploaded: 'due', failed: 'danger' };

type Answer = { id: string; tone: 'good' | 'bad'; text: string; keptPhones?: boolean };
type Busy = { id: string; step: 'check' | 'import' | 'archive' } | 'upload' | 'list' | null;

export function MemberImportScreen() {
  const app = useApp();
  const { language } = useNativeUi();
  const allowed = app.mode === 'authenticated' && app.organizationRoles.includes('admin') && Boolean(app.organizationID);
  const { chapterTerm } = useMemberNavigationLabels({ chapter: language === 'en' && allowed });
  const t = memberContactText(language, chapterTerm);
  if (!allowed) return <Screen><StateMessage title={t('deniedTitle')} body={t('deniedBody')} /></Screen>;
  return <MemberImport key={app.organizationID} organizationId={app.organizationID!} t={t} />;
}

function MemberImport({ organizationId, t }: { organizationId: string; t: MemberContactText }) {
  const app = useApp();
  const nativeUi = useNativeUi();
  const { language } = nativeUi;
  const wait = nativeUi.t('Wait for the current action to finish.');
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, organizationId);
  const login = useLoginID();
  const scope = JSON.stringify([writer.userId, login, organizationId]);
  const held = useSyncExternalStore(subscribeImportRun, importRun, importRun);
  const run = held?.scope === scope ? held : null;
  // A file of another person or organization never waits here.
  useEffect(() => { discardImportRun(scope); }, [scope]);
  const [busy, setBusy] = useBusinessState<Busy>(null);
  const [operate] = useBusinessOperation<Busy>(setBusy, null);
  const [list, setList] = useState<{ items: ImportBatch[]; next: ImportCursor | null } | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [practiced, setPracticed] = useState(false);
  const [formats, setFormats] = useState(false);
  const demo = Boolean(app.liveSampleBackend || app.sampleHat || app.storeDemo || app.sharedDemoVisit);
  const number = useMemo(() => new Intl.NumberFormat(language === 'es' ? 'es' : 'en-US'), [language]);
  const say = (value: number) => number.format(value);
  const each = (key: 'stage' | 'rowsReady' | 'import' | 'confirmTitle', count: number) =>
    t(count === 1 ? `${key}.one` : `${key}.many`, { count: say(count) });

  const reads = useRef(0), pages = useRef(1);
  const read = useCallback(async (before: ImportCursor | null = null) => {
    const ticket = requests.capture(), at = ++reads.current;
    const current = () => ticket.isCurrent() && at === reads.current;
    try {
      const page = await listImportBatches(writer, before);
      if (!current()) return null;
      pages.current = before ? pages.current + 1 : 1;
      setList((shown) => ({ items: before && shown ? [...shown.items, ...page.items] : page.items, next: page.next }));
      setListFailed(false);
      return page.items;
    } catch {
      if (current()) setListFailed(true);
      return null;
    }
  }, [requests, writer]);
  // Re-reads every page the Admin has opened so an older batch stays visible and updated.
  const reloadShown = useCallback(async () => {
    const ticket = requests.capture(), at = ++reads.current, want = Math.max(1, pages.current);
    const current = () => ticket.isCurrent() && at === reads.current;
    try {
      const items: ImportBatch[] = [];
      let next: ImportCursor | null = null, count = 0;
      for (let index = 0; index < want; index += 1) {
        const page = await listImportBatches(writer, index === 0 ? null : next);
        if (!current()) return null;
        items.push(...page.items);
        next = page.next;
        count += 1;
        if (!next) break;
      }
      pages.current = count;
      setList({ items, next });
      setListFailed(false);
      return items;
    } catch {
      if (current()) setListFailed(true);
      return null;
    }
  }, [requests, writer]);
  useEffect(() => { void read(); }, [read]);
  // An upload and its automatic row checks go on when the page is mounted anew under them, and refresh the page that is there.
  const mine = useRef(false), uploaded = run?.uploaded, checkedRevision = run?.checkedRevision ?? 0;
  useEffect(() => { if ((uploaded?.length || checkedRevision > 0) && !mine.current) void reloadShown(); }, [uploaded, checkedRevision, reloadShown]);

  const file = run?.file ?? null;
  const rows = useMemo(() => (file && run ? mappedRows(file, run.mapping) : []), [file, run?.mapping]); // eslint-disable-line react-hooks/exhaustive-deps -- the rows follow the file and its mapping, not the progress of the upload
  const phones = useMemo(() => phonePreview(rows), [rows]);
  const problems = phones.filter((entry) => entry.problem);
  const missing = run && file && !run.upload ? mappingProblems(run.mapping) : [];
  const field = (name: string) => { const key = `field.${name}`; return t(isMemberContactKey(key) ? key : 'field.unknown'); };
  const missingText = missing.flatMap(({ code, fields = [] }) => {
    const key = `mapping.${code}`;
    return isMemberContactKey(key) ? [t(key, { first: field(fields[0] ?? ''), second: field(fields[1] ?? '') })] : [];
  }).join(' ');
  const phoneBlock = problems.length ? t(problems.length === 1 ? 'phonePreview.problemsOne' : 'phonePreview.problems', { count: say(problems.length) }) : '';
  const uploadBlock = run?.upload ? '' : missingText || phoneBlock;

  // A column without a field is not uploaded, so it is named before the upload.
  const leftOut = run && file && !run.upload ? file.headers.filter((header) => !run.mapping[header]).map((header) => file.names[header] ?? header) : [];

  function choose() {
    setPracticed(false);
    setAnswer(null);
    void chooseImportFile(scope, async () => (await import('../services/attachments')).pickImportCsv(IMPORT_MAX_BYTES));
  }

  // Every row is checked as soon as it is with the server. A check that gets
  // no answer leaves the upload in the list with its own button.
  function upload() {
    if (demo) { setPracticed(true); return; }
    void operate('upload', async () => {
      const ticket = requests.capture(), ownsLogin = app.captureAccountSessionGuard(writer.userId);
      setAnswer(null);
      mine.current = true;
      if (await uploadImport(scope, writer, ownsLogin)) {
        for (const id of importRun()?.uploaded ?? []) {
          if (!ownsLogin()) return;
          await checkImportBatch(writer, id).catch(() => null); // swallow-ok: automatic post-upload check is best-effort; unchecked batches stay in the refreshed list with Check the rows
        }
        markImportChecked(scope);
      }
      if (ticket.isCurrent()) await reloadShown();
    });
  }

  // What became of a press uses the server's reply and the reloaded list,
  // never assuming an absent row means an outcome.
  function act(batch: ImportBatch, step: 'check' | 'import' | 'archive') {
    if (demo) { setPracticed(true); return; }
    void operate({ id: batch.id, step }, async () => {
      const ticket = requests.capture();
      const tell = (tone: 'good' | 'bad', key: MemberContactKey, keptPhones = false) => { if (ticket.isCurrent()) setAnswer({ id: batch.id, tone, text: t(key), keptPhones }); };
      setAnswer(null);
      let reply: ImportBatchReply | null = null;
      let failure: ImportFailure | null = null, lost = false;
      try {
        reply = await (step === 'check' ? checkImportBatch : step === 'import' ? commitImportBatch : archiveImportBatch)(writer, batch.id);
      } catch (error) { failure = importFailure(error); lost = unanswered(error); }
      const items = await reloadShown();
      if (!ticket.isCurrent()) return;
      const now = items?.find((item) => item.id === batch.id);
      if (failure === 'practice' || failure === 'verification' || failure === 'access') tell('bad', FAILURES[failure]);
      else if (step === 'archive') {
        if (reply?.state === 'archived' || (!failure && items && !now)) setAnswer({ id: '', tone: 'good', text: `${t('archived')} ${t('restoreHint')}` });
        else if ((failure && !lost) || now) tell('bad', 'failed');
        else tell('bad', 'unknown');
      } else if (reply?.state === 'committed' || now?.state === 'committed') { tell('good', 'committedMembers', true); void haptics.success(); }
      // Without an answer the import may still be running: an unchanged or missing row proves nothing.
      else if (step === 'import') {
        if (reply?.reason === 'revalidation_failed' || (now && now.errorCount > 0)) tell('bad', 'revalidationError');
        else if (!items || lost || !now) tell('bad', 'unknown');
        else tell('bad', 'notImported');
      } else if (failure && !(lost && now && now.state !== 'uploaded')) {
        tell('bad', lost && !now ? 'unknown' : 'failed');
      } else if (now) {
        if (now.state === 'uploaded') tell('bad', 'failed');
        else tell(now.errorCount ? 'bad' : 'good', now.errorCount ? 'checkedErrors' : 'checkedClean');
      } else if (typeof reply?.errorCount === 'number') {
        tell(reply.errorCount > 0 ? 'bad' : 'good', reply.errorCount > 0 ? 'checkedErrors' : 'checkedClean');
      } else {
        tell('bad', 'unknown');
      }
    });
  }
  function confirmImport(batch: ImportBatch) {
    Alert.alert(each('confirmTitle', batch.rowCount), t('confirmBody'), [
      { text: t('cancel'), style: 'cancel' },
      { text: each('import', batch.rowCount), onPress: () => act(batch, 'import') },
    ]);
  }
  function confirmArchive(batch: ImportBatch) {
    Alert.alert(t('archive'), t('archiveConfirm', { filename: batch.filename }), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('archive'), style: 'destructive', onPress: () => act(batch, 'archive') },
    ]);
  }

  const uploading = busy === 'upload' || run?.uploading === true;
  const waiting = busy !== null || uploading || run?.picking === true;
  const partial = run?.upload ?? null;
  const done = partial ? partial.batches.reduce((sum, batch) => sum + (batch.id ? batch.end - batch.start : 0), 0) : 0;
  const total = partial?.rows.length ?? rows.length;
  // An answer that would stand on a card no longer in the list stands above it.
  const loose = answer && !list?.items.some((item) => item.id === answer.id) ? answer : null;

  return <Screen>
    <Heading fitWords>{t('title')}</Heading>
    <Body muted fitWords>{t('limits', { megabytes: IMPORT_MAX_BYTES / (1024 * 1024), rows: say(IMPORT_MAX_ROWS), batch: say(IMPORT_BATCH_ROWS) })}</Body>
    <Body muted fitWords>{t('note')}</Body>
    <Button label={t('formats')} variant="quiet" fitWords expanded={formats} onPress={() => setFormats((open) => !open)} />
    {formats ? <Card>
      <Body fitWords>{t('phoneFormat')}</Body>
      <Body fitWords>{t('blank')}</Body>
      <Body fitWords>{t('hireDateFormat', { pattern: regionalDatePattern(app.regionalFormats?.dateOrder) as string })}</Body>
    </Card> : null}

    {partial ? null : <Button label={run?.picking ? t('reading') : t(file ? 'chooseOther' : 'choose')} variant={file ? 'secondary' : 'primary'} fitWords
      busy={run?.picking === true} disabled={waiting} disabledReason={wait} onPress={choose} />}
    {run?.problem ? <Notice fitWords accessibilityRole="alert">{problemText(run.problem, t, say)}</Notice> : null}

    {file && run ? <Card>
      <Heading level={2} fitWords>{file.filename}</Heading>
      <Body fitWords>{each('rowsReady', file.rows.length)}</Body>
      <Heading level={3} fitWords>{t('mapColumns')}</Heading>
      {file.headers.map((header) => partial
        ? <Body key={header} fitWords>{`${t('column', { name: file.names[header] ?? header })}: ${run.mapping[header] ? field(run.mapping[header]) : t('ignore')}`}</Body>
        : <AdvisorChoice key={header} label={t('column', { name: file.names[header] ?? header })} value={run.mapping[header] || 'ignore'} busy={waiting}
          options={[{ id: 'ignore', name: t('ignore') }, ...IMPORT_FIELDS.map((name) => ({ id: name, name: field(name) }))]}
          choose={(name) => { setPracticed(false); mapImportColumn(scope, header, name === 'ignore' ? '' : name); }} />)}
      {rows.some((row) => Object.keys(row).length > 0) ? <>
        <Heading level={3} fitWords>{t('firstRows')}</Heading>
        {rows.slice(0, PREVIEW_ROWS).map((row, index) => <Body key={index} fitWords>
          {`${t('rowNumber', { row: index + 1 })} · ${Object.entries(row).filter(([, value]) => value).map(([name, value]) => `${field(name)}: ${value}`).join(' · ')}`}
        </Body>)}
      </> : null}
      {leftOut.length ? <Body fitWords>{t(leftOut.length === 1 ? 'leftOut.one' : 'leftOut.many', { columns: leftOut.join(', ') })}</Body> : null}
      {phones.length ? <Phones entries={phones} problems={problems} hasSharingColumn={Object.values(run.mapping).includes('phone_sharing')} t={t} say={say} /> : null}
    </Card> : null}

    {file && run ? <>
      {partial ? <Body fitWords>{t('partial', { done: say(done), count: say(total) })}</Body> : null}
      <Button label={uploading ? t('uploading') : partial?.uncertain ? t('stageRetry') : each('stage', total - done)} fitWords
        busy={uploading} disabled={waiting || Boolean(uploadBlock)} disabledReason={waiting ? wait : uploadBlock} onPress={upload} />
      {practiced ? <Notice fitWords>{t('practice')}</Notice>
        : run.failure && !uploading ? <Notice fitWords accessibilityRole="alert">{t(FAILURES[run.failure])}</Notice> : null}
      <Button label={t('startOver')} variant="quiet" fitWords disabled={waiting || partial?.uncertain === true}
        disabledReason={waiting ? wait : t('stageUnconfirmed')} onPress={() => { setPracticed(false); startOverImport(scope); }} />
    </> : run?.failure ? <Notice fitWords accessibilityRole="alert">{t(FAILURES[run.failure])}</Notice> : null}

    <Heading level={2} fitWords>{t('uploads')}</Heading>
    {loose ? <Notice fitWords tone={loose.tone}>{loose.text}</Notice> : null}
    {loose?.keptPhones ? <Body muted fitWords>{t('keptPhones')}</Body> : null}
    {listFailed ? <Notice fitWords accessibilityRole="alert">{t('listFailed')}</Notice> : !list ? <Body muted>{t('listLoading')}</Body>
      : !list.items.length && !list.next ? <Body muted fitWords>{t('empty')}</Body> : null}
    {list?.items.map((batch) => <Upload key={batch.id} batch={batch}
      busy={busy !== null && typeof busy === 'object' && busy.id === batch.id ? busy.step : null} locked={waiting ? wait : partial ? t('locked') : null}
      answer={answer?.id === batch.id ? answer : null} t={t} say={say} field={field} importLabel={each('import', batch.rowCount)}
      check={() => act(batch, 'check')} bringIn={() => confirmImport(batch)} archive={() => confirmArchive(batch)} />)}
    {list?.next ? <Button label={t('loadOlder')} variant="secondary" fitWords disabled={waiting} disabledReason={wait} onPress={() => { void operate('list', async () => { await read(list.next); }); }} /> : null}
    {list || listFailed ? <Button label={t('refresh')} variant="quiet" fitWords busy={busy === 'list'} disabled={waiting} disabledReason={wait}
      onPress={() => { setAnswer(null); void operate('list', async () => { await read(); }); }} /> : null}
  </Screen>;
}

function problemText(problem: ImportProblem, t: MemberContactText, say: (value: number) => string): string {
  const key = `problem.${problem.reason}`;
  if (!isMemberContactKey(key)) return t('unreadable');
  return t(key, {
    count: say(problem.count ?? 0), max: say(problem.max ?? 0), limit: say(problem.limit ?? 0),
  });
}

function Phones({ entries, problems, hasSharingColumn, t, say }: { entries: PhoneEntry[]; problems: PhoneEntry[]; hasSharingColumn: boolean; t: MemberContactText; say: (value: number) => string }) {
  const phones = entries.filter((entry) => entry.phone);
  const shared = phones.filter((entry) => entry.sharing === 'shared').length;
  // The server reads the sharing choice only together with a phone (#15979).
  const unused = entries.filter((entry) => !entry.phone && !entry.problem);
  // The rows to fix stand first and always; the others on request, as many as the website lists. A choice that is not used stands last, so that it pushes no phone out.
  const [open, setOpen] = useState(false);
  const visible = [...problems, ...(open ? [...phones.filter((entry) => !entry.problem), ...unused] : [])].slice(0, PHONE_ROWS);
  return <>
    <Heading level={3} fitWords>{t('phonePreview.title')}</Heading>
    <Body fitWords>{t('phoneCounts', { count: say(phones.length), shared: say(shared), private: say(phones.length - shared) })}</Body>
    <Body muted fitWords>{`${t('phonePreview.help')} ${t('rowsCounted')}`}</Body>
    <Body muted fitWords>{t(hasSharingColumn ? 'phonePreview.privateRule' : 'phonePreview.noSharingColumn')}</Body>
    {unused.length ? <Body muted fitWords>{t(unused.length === 1 ? 'phonePreview.unusedChoiceOne' : 'phonePreview.unusedChoices', { count: say(unused.length) })}</Body> : null}
    {visible.map((entry) => {
      const key = `error.${entry.problem}`;
      const sharing = t(`phonePreview.sharing.${entry.sharing ?? 'private'}`);
      const words = [t('rowNumber', { row: say(entry.rowNumber) }), entry.member || t('phonePreview.noMember'),
        ...(entry.problem ? [entry.phone || t('phonePreview.noPhone'), t(isMemberContactKey(key) ? key : 'errorDetailsUnavailable')]
          : entry.phone ? [entry.phone, sharing] : [`${t('field.phone_sharing')}: ${sharing}`, t('phonePreview.unused')])].join(' · ');
      return entry.problem ? <Notice key={entry.rowNumber} fitWords announce={false}>{words}</Notice> : <Body key={entry.rowNumber} fitWords>{words}</Body>;
    })}
    {(open ? entries : problems).length > visible.length ? <Body muted fitWords>{t('phonePreview.limited', { shown: say(visible.length), total: say(entries.length) })}</Body> : null}
    {entries.length > problems.length ? <Button label={t('phonesShow')} variant="quiet" fitWords expanded={open} onPress={() => setOpen((shown) => !shown)} /> : null}
  </>;
}

function Upload({ batch, busy, locked, answer, t, say, field, importLabel, check, bringIn, archive }: {
  batch: ImportBatch; busy: 'check' | 'import' | 'archive' | null;
  // Why this upload cannot be changed now; null when it can.
  locked: string | null;
  answer: Answer | null; t: MemberContactText; say: (value: number) => string; field: (name: string) => string; importLabel: string;
  check: () => void; bringIn: () => void; archive: () => void;
}) {
  const errorText = (error: ImportRowError) => {
    const key = `error.${error.code}`;
    const message = error.code === 'too_long' && error.limit ? t('error.too_long.limit', { limit: error.limit })
      : t(isMemberContactKey(key) ? key : 'errorDetailsUnavailable');
    return t('rowError', { row: say(error.rowNumber), field: field(error.field), message });
  };
  const open = batch.state !== 'committed';
  const ready = batch.state === 'validated' && batch.errorCount === 0;
  const button = { fitWords: true, disabled: busy !== null || locked !== null, disabledReason: locked ?? undefined };
  return <Card>
    <Heading level={3} fitWords>{batch.filename}</Heading>
    <StatusPill label={t(`batchState.${batch.state}`)} tone={STATE_TONES[batch.state]} />
    {batch.state === 'uploaded' ? null : <Body muted fitWords>
      {`${t(batch.validCount === 1 ? 'validCountOne' : 'validCount', { count: say(batch.validCount) })} · ${t(batch.errorCount === 1 ? 'errorCountOne' : 'errorCount', { count: say(batch.errorCount) })}`}
    </Body>}
    {open && batch.errors.length ? <Body muted fitWords>{t('rowsCounted')}</Body> : null}
    {open ? batch.errors.map((error, index) => <Body key={index} fitWords>{errorText(error)}</Body>) : null}
    {open && batch.errors.length >= LISTED_ERRORS ? <Body muted fitWords>{t('moreErrors', { count: LISTED_ERRORS })}</Body> : null}
    {ready ? <Button {...button} label={busy === 'import' ? t('importing') : importLabel} busy={busy === 'import'} onPress={bringIn} /> : null}
    {open && !ready ? <Button {...button} label={busy === 'check' ? t('checking') : t('check')} variant="secondary" busy={busy === 'check'} onPress={check} /> : null}
    {open ? <Button {...button} label={busy === 'archive' ? t('archiving') : t('archive')} variant="quiet" busy={busy === 'archive'}
      accessibilityLabel={`${t('archive')}: ${batch.filename}`} onPress={archive} /> : null}
    {answer ? <Notice fitWords tone={answer.tone}>{answer.text}</Notice> : null}
    {answer?.keptPhones ? <Body muted fitWords>{t('keptPhones')}</Body> : null}
  </Card>;
}
