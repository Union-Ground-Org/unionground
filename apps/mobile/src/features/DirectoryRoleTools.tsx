import { isDemoPractice } from '../lib/demoPracticeAnswer';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, useWindowDimensions, View } from 'react-native';
import { Body, Button, Card, Heading, Notice, Screen, SearchField, StateMessage, useOutcomeAnnouncement } from '../components/ui';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { checkBusinessContinuation } from '../lib/businessWriteContinuation';
import { adminApprovalText } from '../lib/adminApprovalCopy';
import type { MobileAdminChapter, MobileDirectoryMember as Person } from '../lib/chapterAdministration';
import { chapterMembershipCopyFor } from '../lib/chapterAdministrationCopy';
import { directoryRoleText, officeRoleNames, type RoleText } from '../lib/directoryRoleCopy';
import {
  assignmentLabels, handover, roleChoices, roleFailure, roleReason, selectionLimit,
  type Action, type Assignment, type Change, type Choices, type Decision, type ExitPreview, type Outcome, type Role,
} from '../lib/directoryRoles';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { useBusinessOperation, useBusinessRequests, useBusinessState, useBusinessWriter } from '../lib/useBusinessWriter';
import { applyRoles, findPeople, offboard, previewExit, previewRoles } from '../services/directoryRoles';
import { haptics } from '../services/haptics';
import { listAdminApprovals, requestAdminApproval, type ListedApproval } from '../services/adminApprovals';
import { nativeRandomUUID } from '../services/nativeRandomUUID';
import { useExpiryClock, waitingAloud, waitingText } from './AdminApprovals';
import { spacing } from '../theme/tokens';

export type SelfRemoval = { rows: Decision[]; result: Outcome[]; people: Person[] };

type Props = {
  approvalsOn: boolean;
  organizationId: string;
  chapters: MobileAdminChapter[];
  language: NativeLanguage;
  chapterTerm?: string;
  person: Person | null;
  members: Person[];
  close: () => void;
  invalidate: () => void;
  onSelfRemoval: (receipt: SelfRemoval) => void;
  refresh: () => Promise<void>;
};
type Labels = {
  t: RoleText;
  copy: ReturnType<typeof chapterMembershipCopyFor>;
  chapter: (id: string) => string;
  roleName: (role: string | null) => string;
  identity: (person: Person) => string;
  wait: string;
};

function labels({ language, chapterTerm, chapters }: Pick<Props, 'language' | 'chapterTerm' | 'chapters'>): Labels {
  const copy = chapterMembershipCopyFor(language, chapterTerm);
  const t = directoryRoleText(language, chapterTerm);
  const names: Record<string, string> = { ...copy.roleNames, ...officeRoleNames(t) };
  return {
    copy, t, wait: nativeUiText(language)('Wait for the current action to finish.'),
    chapter: id => chapters.find(c => c.id === id)?.name || id,
    roleName: role => role ? names[role] ?? role : t('member'),
    identity: p => [p.fullName, p.chapterName, t('memberReference', { suffix: p.userID.slice(-6).toUpperCase() })].filter(Boolean).join(' · '),
  };
}

function People({ ui, organizationId, members, picked, choose, field, departing }: {
  ui: Labels; organizationId: string; members: Person[]; picked: Person[];
  choose: (person: Person) => void; field?: Assignment; departing?: string;
}) {
  const { copy, t, identity, wait } = ui;
  const { fontScale } = useWindowDimensions();
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, organizationId);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<Awaited<ReturnType<typeof findPeople>> | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useBusinessState<'search' | 'more' | null>(null);
  const [operate] = useBusinessOperation<typeof busy>(setBusy, null);
  const tooShort = query.trim().length === 1;
  function search(more: boolean) {
    void operate(more ? 'more' : 'search', async () => {
      const ticket = requests.capture();
      setFailed(false);
      try {
        const next = await findPeople(writer, organizationId, query, more ? page?.cursor ?? null : null);
        if (await checkBusinessContinuation(writer, ticket.isCurrent) === 'current') setPage(next);
        else if (ticket.isCurrent()) setFailed(true);
      } catch { if (ticket.isCurrent()) setFailed(true); }
    });
  }
  const candidates = (page?.members ?? (query ? [] : members)).filter(p => !field || (
    p.userID !== departing && p.userID !== field.memberUserId && (field.role === 'assignee' || p.roles.includes(field.role))
  ));
  const count = t('batch.count', { count: picked.length, limit: selectionLimit });
  useOutcomeAnnouncement(field ? null : count);
  return <Card>
    <Heading level={3} fitWords>{copy.searchLabel}</Heading>
    {!field && <Body fitWords>{count}</Body>}
    {busy ? <Body fitWords>{query || copy.searchPlaceholder}</Body> : <SearchField value={query}
      onChangeText={value => { setQuery(value); setPage(null); setFailed(false); }}
      accessibilityLabel={copy.searchLabel} placeholder={fontScale >= 1.3 ? '' : copy.searchPlaceholder} />}
    <Button fitWords label={copy.search} variant="secondary" busy={busy === 'search'}
      disabled={!!busy || tooShort} disabledReason={busy ? wait : copy.searchTooShort} onPress={() => search(false)} />
    {failed && <Notice fitWords>{copy.searchError}</Notice>}
    {!failed && page && !candidates.length && <Notice fitWords>{copy.membersEmpty}</Notice>}
    {candidates.map(p => {
      const selected = picked.some(m => m.userID === p.userID);
      const limit = !field && !selected && picked.length >= selectionLimit;
      return <Button fitWords key={p.userID} label={identity(p)} variant="secondary" selected={selected}
        accessibilityRole={field ? 'radio' : 'button'}
        accessibilityLabel={t(!field && selected ? 'batch.unselectFor' : 'batch.select', { name: identity(p) })}
        disabled={!!busy || limit} disabledReason={busy ? wait : count} disabledReasonInline={false}
        onPress={() => choose(p)} />;
    })}
    {page?.cursor && <Button label={t('exit.next')} fitWords variant="secondary" busy={busy === 'more'}
      disabled={!!busy} disabledReason={wait} onPress={() => search(true)} />}
  </Card>;
}

type Selection = Person & { override?: Action };
const actions: Action[] = ['add', 'remove'];

function Actions({ ui, name, action, change }: { ui: Labels; name?: string; action: Action; change: (action: Action) => void }) {
  const label = name ? ui.t('batch.actionFor', { name }) : ui.t('batch.action');
  return <>
    <Body fitWords>{label}</Body>
    {actions.map(option => {
      const title = ui.t(option === 'add' ? 'batch.add' : 'batch.remove');
      return <Button key={option} label={title} fitWords variant="secondary" accessibilityLabel={label + ': ' + title}
        accessibilityRole="radio" selected={action === option} onPress={() => change(option)} />;
    })}
  </>;
}

export function DirectoryRoleTools(props: Props) {
  const { person, organizationId, members, close, chapters } = props;
  const ui = labels(props);
  const { t, identity, roleName } = ui;
  const [selected, setSelected] = useState<Selection[]>([]);
  // null is the whole organization; undefined is no place chosen yet, so
  // nothing reaches every chapter because nobody touched the choice (#15873).
  const [chapterId, setChapter] = useState<string | null | undefined>(undefined);
  const [action, setAction] = useState<Action>('add');
  const [role, setRole] = useState<Role | null>(null);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const roles = chapterId === undefined ? [] : roleChoices(!!chapterId, action);
  const stewardHelp = action === 'remove' ? t('batch.stewardHelp') : undefined;
  // TalkBack uses the persistent polite region; VoiceOver queues the hint.
  useOutcomeAnnouncement(Platform.OS === 'ios' && !changes ? stewardHelp ?? null : null);
  const valid = role && roles.includes(role);
  const hint = !selected.length ? t('batch.pick') : chapterId === undefined ? t('batch.place') : !valid ? t('batch.choose') : '';
  const clearOverrides = () => setSelected(list => list.map(p => ({ ...p, override: undefined })));
  function toggle(p: Person) {
    setSelected(list => list.some(m => m.userID === p.userID) ? list.filter(m => m.userID !== p.userID)
      : list.length < selectionLimit ? [...list, p] : list);
  }
  if (person || changes) return <Review {...props} ui={ui} people={selected} changes={changes}
    edit={() => setChanges(null)} />;
  return <Screen>
    <Heading fitWords>{t('batch.start')}</Heading>
    <Button label={ui.copy.cancel} variant="quiet" onPress={close} />
    <People ui={ui} organizationId={organizationId} members={members} picked={selected} choose={toggle} />
    <Card>
      <Heading level={3} fitWords>{t('batch.scope')}</Heading>
      {[{ id: null, name: t('batch.organization') }, ...chapters].map(c => (
        <Button key={c.id ?? 'all'} label={c.name} fitWords variant="secondary" accessibilityRole="radio" selected={chapterId === c.id}
          onPress={() => { setChapter(c.id); setRole(null); clearOverrides(); }} />
      ))}
      <Actions ui={ui} action={action} change={next => { setAction(next); setRole(null); clearOverrides(); }} />
      <View accessibilityLiveRegion="polite" style={{ gap: spacing.sm }}>
        <Heading level={3} fitWords>{t('batch.role')}</Heading>
        {stewardHelp && <Body fitWords>{stewardHelp}</Body>}
        {chapterId === undefined && <Body fitWords>{t('batch.place')}</Body>}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('batch.role')} accessibilityHint={stewardHelp}
        style={{ gap: spacing.sm }}>
        {roles.map(r => <Button key={r} label={roleName(r)} accessibilityRole="radio" variant="secondary" fitWords selected={role === r}
          onPress={() => { setRole(r); clearOverrides(); }} />)}
      </View>
    </Card>
    {selected.map(p => <Card key={p.userID}>
      {role === 'admin' ? <Actions ui={ui} name={identity(p)} action={p.override ?? action}
        change={next => setSelected(list => list.map(m => m.userID === p.userID ? { ...m, override: next } : m))} /> : null}
      <Button fitWords label={t('batch.unselectFor', { name: identity(p) })} variant="quiet" onPress={() => toggle(p)} />
    </Card>)}
    <Button label={t('batch.preview')} fitWords disabled={!!hint} disabledReason={hint} onPress={() => {
      if (valid && selected.length && chapterId !== undefined) setChanges(selected.map(p => ({
        userId: p.userID, role, action: role === 'admin' && p.override ? p.override : action,
        chapterId, scope: chapterId ? 'chapter' : 'organization',
      })));
    }} />
  </Screen>;
}

type ReviewProps = Props & { ui: Labels; people: Person[]; changes: Change[] | null; edit: () => void };
type Preview = { exit: ExitPreview } | { fingerprint: string; rows: Decision[] };

type GrantAttempt = {
  key: string;
  id: string | undefined;
  listed?: ListedApproval;
  failure?: 'practice' | 'changed' | 'listFailed' | 'askFailed' | 'no_approver' | 'denied';
};

function Review({ person, organizationId, ui, close, members, people, changes, edit, refresh, invalidate, onSelfRemoval,
  approvalsOn, language, chapterTerm }: ReviewProps) {
  const { t, identity, wait, copy } = ui;
  const writer = useBusinessWriter();
  const requests = useBusinessRequests(writer, organizationId);
  const [batch, setBatch] = useState(changes);
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Outcome[] | null>(null);
  const [left, setLeft] = useState<Awaited<ReturnType<typeof offboard>> | null>(null);
  const [failure, setFailure] = useState<ReturnType<typeof roleFailure> | null>(null);
  const [choices, setChoices] = useState<Choices>({});
  const [choosing, setChoosing] = useState<{ field: Assignment; title: string } | null>(null);
  const [busy, setBusy] = useBusinessState(false);
  const [operate] = useBusinessOperation<boolean>(setBusy, false);
  const [applied, setApplied] = useState(false);
  const [grants, setGrants] = useBusinessState(() => new Map<string, GrantAttempt>());
  const now = useExpiryClock(approvalsOn ? Array.from(grants.values()).flatMap(({ listed }) =>
    listed?.status === 'pending' ? [listed] : []) : []);
  const text = adminApprovalText(language, chapterTerm);
  const announce = useAccessibilityAnnouncementQueue('directory:' + (person?.userID ?? organizationId));
  const exit = preview && 'exit' in preview ? preview.exit : null;
  const affected = person && { ...person, fullName: exit?.fullName?.trim() || person.fullName };
  const title = affected ? t('exit.question', { name: affected.fullName }) : t('batch.start');
  // Drawn with the name; said without it.
  const somebody = nativeUiText(language)('this person');
  const titleAloud = affected ? t('exit.question', { name: somebody }) : title;
  useOutcomeAnnouncement(preview && !result ? titleAloud : null);
  // Said once, together with what was done (StateMessage). The cases stand below it, each to be read by itself.
  const nobody = result && left?.count ? t('exit.left', { count: left.count }) : null;
  useOutcomeAnnouncement(nobody);
  useEffect(() => {
    let active = true;
    const ticket = requests.capture();
    const current = () => active && ticket.isCurrent();
    async function read() {
      try {
        const data = person ? { exit: await previewExit(writer, organizationId, person.userID) }
          : await previewRoles(writer, organizationId, batch ?? []);
        if (await checkBusinessContinuation(writer, current) !== 'current') {
          if (current()) setFailure({ key: 'batch.context' });
          return;
        }
        setPreview(data);
      } catch (error) { if (current()) setFailure(roleFailure(error, false)); }
    }
    void read();
    return () => { active = false; };
  }, [batch, organizationId, person, requests, revision, writer]);

  function reread(next = batch) {
    setFailure(null);
    setPreview(null);
    setResult(null);
    setBatch(next);
    setRevision(n => n + 1);
  }
  const transfer = exit ? handover(exit, choices) : null;
  const rows = preview && 'rows' in preview ? preview.rows : [];
  const changing = rows.filter(row => row.status === 'change');
  const hint = exit ? exit.blocked.length ? t('exit.blocked') : !transfer?.plan ? t('exit.required') : ''
    : changing.length ? '' : t('batch.none');
  function confirm() {
    if (busy || hint || result || !preview) return;
    void operate(true, async () => {
      const ticket = requests.capture();
      if (await checkBusinessContinuation(writer, ticket.isCurrent) !== 'current') {
        if (ticket.isCurrent()) { setPreview(null); setFailure({ key: 'batch.context' }); }
        return;
      }
      setFailure(null);
      let outcome: Outcome[];
      try {
        if (exit && transfer?.plan) {
          setLeft(await offboard(writer, organizationId, exit, transfer.plan));
          outcome = [];
        } else if (batch && 'rows' in preview) {
          outcome = await applyRoles(writer, organizationId, batch, preview.fingerprint);
        } else return;
      } catch (error) {
        if (!ticket.isCurrent()) return;
        const problem = roleFailure(error, true);
        setFailure(problem);
        if (!problem.detail?.match(/^(case|task|member):/)) setPreview(null);
        if (problem.key === 'batch.unconfirmed') invalidate();
        return;
      }
      // The server matches outcomes by user ID. A successful removal of our
      // own grant ends this desk immediately, even if another row failed.
      if (rows.some((row, index) => row.userId === writer.userId && row.scope === 'organization'
        && row.role === 'admin' && row.action === 'remove' && outcome[index]?.changed)) {
        if (ticket.isCurrent()) {
          onSelfRemoval({ rows, result: outcome, people });
          void haptics.success();
        }
        return;
      }
      invalidate();
      const proof = await checkBusinessContinuation(writer, ticket.isCurrent);
      if (proof === 'changed') return;
      setApplied(true);
      setResult(outcome);
      if (!person) announce(t('batch.results'));
      if (proof === 'current') void haptics.success();
    });
  }

  function approval(row: Decision, name: string) {
    const { userId, chapterId } = row;
    const attempt = grants.get(userId);
    const { listed, failure } = attempt ?? {};
    const ask = () => operate(true, async () => {
      const ticket = requests.capture();
      const next: GrantAttempt = { key: attempt?.key ?? nativeRandomUUID(), id: attempt?.id };
      try {
        if (!next.id) {
          const answer = await requestAdminApproval(writer, chapterId
            ? { kind: 'grant_chapter_admin', targetUserId: userId, chapterId }
            : { kind: 'grant_organization_admin', targetUserId: userId }, next.key);
          if (!ticket.isCurrent()) return;
          if (answer.required) next.id = answer.request.id;
          else next.failure = 'changed';
        }
        if (next.id) {
          const list = await listAdminApprovals(writer);
          const item = list.requests.find(request => request.id === next.id);
          if (!list.enabled || item?.targetUserId !== userId || item.chapterId !== chapterId
            || item.kind !== (chapterId ? 'grant_chapter_admin' : 'grant_organization_admin')) throw new Error('Missing approval');
          next.listed = item;
        }
      } catch (error) {
        const { hint, code } = (error ?? {}) as { hint?: string; code?: string };
        next.failure = next.id ? 'listFailed' : isDemoPractice(error) ? 'practice' : hint === 'no-approver' ? 'no_approver' : code === '42501' ? 'denied' : 'askFailed';
      }
      if (ticket.isCurrent()) setGrants(current => new Map(current).set(userId, next));
    });
    const retry = failure === 'askFailed' || failure === 'listFailed';
    const label = retry ? nativeUiText(language)('Try again') : text('ask');
    const message = !listed ? failure && text(failure) : listed.status !== 'pending' ? text(listed.status)
      : listed.decisionHint === 'requester-session-ended' ? text('ended')
        : Date.parse(listed.expiresAt) <= now ? text('expired')
          : listed.requestedBy !== writer.userId ? text('existing') : text('waiting') + ' · ' + waitingText(listed, text);
    return <>
      {/* The approvers are drawn by name; said is only that it waits. */}
      {message && <Notice accessibilityRole="alert" fitWords {...(listed && message.includes(waitingText(listed, text)) ? { spoken: waitingAloud(listed, text) } : {})}>{message}</Notice>}
      {(!message || retry) && <Button fitWords label={label} accessibilityLabel={label + ': ' + name} busy={busy} onPress={ask} />}
    </>;
  }

  if (choosing && person) {
    const picked = choices[choosing.field.key];
    return <Screen key="choose">
      <Heading fitWords>{choosing.title}</Heading>
      <Button label={copy.cancel} variant="quiet" onPress={() => setChoosing(null)} />
      <People ui={ui} organizationId={organizationId} members={members} picked={picked ? [picked] : []}
        departing={person.userID} field={choosing.field} choose={p => {
          setChoices({ ...choices, [choosing.field.key]: p });
          setChoosing(null);
          setFailure(null);
          // The choice stands on the page with the name; said, it does not.
          announce(nativeUiText(language)('Selected: {name}', { name: somebody }));
        }} />
    </Screen>;
  }
  // A failed directory refresh or lost access must not replace the receipt
  // or the retry subset. Refresh once, after the whole review is dismissed.
  const back = <Button fitWords label={t('back')} variant="quiet" disabled={busy} disabledReason={wait} onPress={() => {
    close();
    if (applied) void refresh();
  }} />;
  const changeSelection = batch && !applied && <Button fitWords label={t('edit')} variant="secondary" disabled={busy} disabledReason={wait} onPress={edit} />;
  if (!preview) return <Screen key="loading">
    <StateMessage fitWords title={title} loading={!failure} body={t(failure?.key ?? 'batch.loading')} spoken={`${titleAloud} ${t(failure?.key ?? 'batch.loading')}`} />
    {failure && !['batch.unavailable', 'batch.context', 'batch.access', 'batch.unconfirmed'].includes(failure.key)
      && <Button fitWords label={t('again')} onPress={() => reread()} />}
    {failure?.key !== 'batch.unconfirmed' && changeSelection}
    {back}
  </Screen>;

  const retry = batch?.filter(change => result?.some(item => item.userId === change.userId && item.retry && !item.changed));
  const destructive = !!person || changing.some(row => row.action === 'remove');
  return <Screen key={result ? 'result' : failure ? 'correct' : 'review'}>
    {!(result && person) && <Heading fitWords>{result ? t('batch.results') : title}</Heading>}
    {failure && <Notice accessibilityRole="alert" fitWords>{t(failure.key)}</Notice>}
    {affected && result ? <StateMessage fitWords title={identity(affected)} body={t('exit.done', { name: affected.fullName })} spoken={t('exit.done', { name: somebody })}
      action={left && nobody ? <>
        <Body muted fitWords>{nobody}</Body>
        {left.cases.map(c => <Body key={c.caseId} muted fitWords>
          {t('exit.case', { reference: c.reference || c.caseId }) + ' · ' + ui.chapter(c.chapterId)}
        </Body>)}
        {left.cases.length < left.count && <Body muted fitWords>{t('exit.leftHidden')}</Body>}
      </> : undefined} />
      : exit && transfer && affected ? <ExitDetails ui={ui} p={exit} person={affected} fields={transfer.fields}
        choices={choices} choose={setChoosing} busy={busy} detail={failure?.detail} />
      : <BatchRows ui={ui} rows={rows} result={result} people={people} approval={approvalsOn ? approval : undefined} />}
    {result ? retry?.length ? <Button label={t('batch.retry')} fitWords disabled={busy} disabledReason={wait}
      onPress={() => reread(retry)} /> : null : <>
      <Button fitWords label={t(person ? 'exit.confirm' : 'batch.apply')} variant={destructive ? 'danger' : 'primary'}
        disabled={busy || !!hint} disabledReason={busy ? wait : hint} busy={busy} onPress={confirm} />
      {changeSelection}
    </>}
    {back}
  </Screen>;
}

// A receipt is all that survives loss of the organization desk. It cannot
// retry the write or open another preview.
export function AdminRemovalReceipt({ receipt, language, close }: {
  receipt: SelfRemoval; language: NativeLanguage; close: () => void;
}) {
  const ui = labels({ language, chapters: [] });
  const { t } = ui;
  useOutcomeAnnouncement(t('batch.adminRemoved'));
  return <Screen>
    <Heading fitWords>{t('batch.results')}</Heading>
    <Body fitWords>{t('batch.adminRemoved')}</Body>
    <BatchRows ui={ui} {...receipt} />
    <Button fitWords label={t('back')} variant="quiet" onPress={close} />
  </Screen>;
}

function BatchRows({ ui, rows, result, people, approval }: {
  ui: Labels; rows: Decision[]; result: Outcome[] | null; people: Person[];
  approval?: ((row: Decision, name: string) => ReactNode) | undefined;
}) {
  const { t, roleName, chapter, identity } = ui;
  const first = rows[0];
  const names = new Map(people.map(person => [person.userID, identity(person)]));
  return <>
    <Card>
      {first && <Heading level={3} fitWords>{roleName(first.role) + ' · ' + (first.chapterId ? chapter(first.chapterId) : t('batch.organization'))}</Heading>}
      {!result && <Body fitWords>{t('batch.effect')}</Body>}
    </Card>
    {rows.map((row, index) => {
      const outcome = result?.[index];
      const status = outcome ? outcome.changed ? 'batch.changed' : roleReason(outcome.reason)
        : row.status !== 'change' ? roleReason(row.reason) : row.action === 'add' ? 'batch.willAdd' : 'batch.willRemove';
      return <Card key={row.userId}>
        <Heading level={3} fitWords>{names.get(row.userId)}</Heading>
        <Body fitWords>{t(row.action === 'add' ? 'batch.add' : 'batch.remove') + ' · ' + t(status)}</Body>
        {status === 'batch.approval' && row.status === 'refused' && row.role === 'admin' && row.action === 'add'
          && approval?.(row, names.get(row.userId) ?? t('member'))}
      </Card>;
    })}
  </>;
}

function ExitDetails({ ui, p, person, fields, choices, choose, busy, detail }: {
  ui: Labels; p: ExitPreview; person: Person; fields: Assignment[]; choices: Choices;
  choose: (next: { field: Assignment; title: string }) => void; busy: boolean; detail?: string;
}) {
  const { t, identity, chapter, roleName, wait } = ui;
  const place = (r: { chapterId: string; chapterHidden?: boolean }) => (r.chapterHidden ? t('exit.chapterHidden') : chapter(r.chapterId));
  const removed = [
    ...p.organizationRoles.map(role => roleName(role) + ' · ' + t('batch.organization')),
    ...p.chapterRoles.map(r => [roleName(r.role), chapter(r.chapterId), r.unitId, r.committeeId].filter(Boolean).join(' · ')),
    ...p.stewardUnits.map(r => [roleName('steward'), chapter(r.chapterId), r.unitId].join(' · ')),
    ...p.regions.map(r => [roleName(r.role), r.groupId].join(' · ')),
    ...p.budgetOffices.map(r => [roleName(r.office), chapter(r.chapterId)].join(' · ')),
    ...p.caseAccess.map(r => t('exit.access', { chapter: place(r), reference: r.restrictedNumber ?? r.caseId })),
    ...p.leadershipClaims.map(r => t('exit.claim', { chapter: chapter(r.chapterId) })),
    ...p.handoffs.map(r => t('exit.handoff', { chapter: chapter(r.chapterId), id: r.memberUserId.slice(-6) })),
    ...p.staleCases.map(r => r.restrictedNumber ? t('exit.clearRestricted', { chapter: place(r), number: r.restrictedNumber }) : t('exit.clear', { chapter: chapter(r.chapterId), reference: r.reference || r.caseId })),
    ...p.staleCoverage.map(r => t('exit.end', { chapter: chapter(r.chapterId), id: r.memberUserId.slice(-6) })),
  ];
  const titles = new Map<string, string>();
  for (const item of p.cases) titles.set('case:' + item.caseId, item.restrictedNumber
    ? t('exit.restrictedCase', { number: item.restrictedNumber }) : t('exit.case', { reference: item.reference || item.caseId }));
  const tasks = assignmentLabels(p.tasks, chapter, r => r.title, r => r.taskId, suffix => t('exit.taskReference', { suffix }));
  const members = assignmentLabels(p.coverage, chapter, r => r.memberName, r => r.memberUserId, suffix => t('memberReference', { suffix }));
  for (const [item, label] of tasks) titles.set('task:' + item.taskId, label);
  for (const [item, label] of members) titles.set(JSON.stringify([item.chapterId, 'member:' + item.memberUserId]), label);
  return <>
    <Card>
      <Heading level={3} fitWords>{identity(person)}</Heading>
      {/* Drawn with the chapter; said without it. */}
      {p.blocked.map(item => <Notice key={item.reason + item.chapterId} fitWords accessibilityRole="alert" spoken={t(roleReason(item.reason, 'exit.blocked'))}>
        {(item.chapterId ? chapter(item.chapterId) + ': ' : '') + t(roleReason(item.reason, 'exit.blocked'))}
      </Notice>)}
      <Body fitWords>{t('exit.effects')}</Body>
      <Body fitWords>{t('exit.sessions', { count: p.sessions })}</Body>
      {p.scimManaged && <Body fitWords>{t('exit.managed')}</Body>}
      <Heading level={3} fitWords>{t('exit.removed', { count: removed.length })}</Heading>
      {removed.map((line, i) => <Body key={i} fitWords>{line}</Body>)}
      <Heading level={3} fitWords>{t('exit.invites', { count: p.invitations.length })}</Heading>
      {p.invitations.map(r => <Body key={r.invitationId} fitWords>
        {[r.fullName, chapter(r.chapterId), roleName(r.initialRole), t(r.action === 'keep' ? 'exit.keep' : 'exit.revoke')].join(' · ')}
      </Body>)}
    </Card>
    <Card>
      <Heading level={3} fitWords>{t('exit.work')}</Heading>
      <Body fitWords>{t('exit.counts', { cases: p.cases.length, tasks: p.tasks.length, members: p.coverage.length })}</Body>
      {!!fields.length && <Body fitWords>{t('exit.searchHelp')}</Body>}
      {fields.map(field => {
        const key = field.memberUserId ? JSON.stringify([field.chapterId, field.detail]) : field.detail;
        const title = [titles.get(key), place(field),
          field.role === 'assignee' ? t('exit.assignee') : roleName(field.role)].join(' · ');
        const picked = choices[field.key];
        return <Button key={field.key} fitWords variant="secondary" disabled={busy} disabledReason={wait}
          label={[t('assign', { item: title }), picked && identity(picked), field.detail === detail && t('exit.replace')].filter(Boolean).join(' · ')}
          onPress={() => choose({ field, title })} />;
      })}
    </Card>
    <Body fitWords>{t('exit.undo')}</Body>
  </>;
}
