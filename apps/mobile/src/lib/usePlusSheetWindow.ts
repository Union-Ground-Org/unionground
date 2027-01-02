import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Platform } from 'react-native';
import { useApp } from '../state/AppProvider';
import { usePlusChoiceHandler } from './plusChooser';
import { callWordsSurface, issueSurface, listenForSheetNotice, meetingSheetItem, newIssueItem, type SheetChoice } from './plusSheetDrafts';
import {
  defineRetainedSurface, resumeDraftKey, retainedDraftIsCurrent, retainedDraftKey, retireResumeDraft,
  readSheetWords, settleRetainedDraft, subscribeResumeDrafts, writeRetainedDraft, writeSheetWords, type RetainedDraftEntry,
} from './resumeDraftHolder';
import { resumeDraftOwnerFacts, type ResumeDraftOwner } from './resumeDraftOwnership';
import { useLoginID } from './useBusinessWriter';
import { useNativeUi } from './useNativeUi';
import { workplaceIssueWords } from './workplaceIssuesCopy';

function bindDraft(app: ReturnType<typeof useApp>, choice: SheetChoice, chapter: string) {
  const calls = choice === 'call' ? retainedDraftKey(app, callWordsSurface, 'sheet', 'chapter') : null;
  const key = choice === 'meeting' ? resumeDraftKey(app, 'meeting', meetingSheetItem)
    : choice === 'issue' ? retainedDraftKey(app, issueSurface, newIssueItem(chapter), 'chapter') : calls;
  return { key, calls };
}

// The holder drops pending meeting and issue tickets on step-up. Calls have
// one entry with a separate in-flight symbol per case, so filter only those.
function dropPendingCalls(key: ReturnType<typeof bindDraft>['calls']) {
  const words = readSheetWords(key);
  if (!key || !words || !Object.values(words.drafts).some(draft => draft.saving)) return;
  const drafts = Object.fromEntries(Object.entries(words.drafts).filter(([, draft]) => !draft.saving));
  const caseID = words.caseID && drafts[words.caseID] ? words.caseID : null;
  writeSheetWords(key, Object.keys(drafts).length ? { caseID, drafts } : null);
}
// An owner-bound ticket survives a display-only failure, including a password
// prompt or another chapter's stale refusal. Only actual retirement ends it.
const windowSurface = defineRetainedSurface<true>('plus-window');
type SheetRequest = {
  owner: ResumeDraftOwner;
  login: string | null;
  draft: ReturnType<typeof bindDraft> | null;
  ticket: RetainedDraftEntry<true> | null;
  notice?: string;
  saved?: string;
  state: 'open' | 'closed' | 'lost';
};

// Android shows two lines of a box's title and cuts the rest, so there the sentence
// is the message, under the window's own name (#16553). The iPhone shows it all.
function tell(name: string, sentence: string) {
  if (Platform.OS === 'android') Alert.alert(name, sentence);
  else Alert.alert(sentence);
}

// #16516: remember the request to open, never a second copy of the words.
// The form goes away under cover. On return its normal fresh reads and the
// provider's draft holder decide what it may show, including pending saves.
export function usePlusSheetWindow(choice: SheetChoice, enabled: boolean, allowed: boolean) {
  const app = useApp();
  const { language, t } = useNativeUi();
  const name = choice === 'meeting' ? t('Schedule a meeting') : choice === 'call' ? t('Log a call') : workplaceIssueWords(language, 'newIssue');
  const [request, setRequest] = useState<SheetRequest | null>(null);
  const facts = resumeDraftOwnerFacts(app, request?.owner ?? null);
  const login = useLoginID();
  const sameLogin = request && login !== null && facts.person === request.owner.person && login === request.login;
  const retired = useSyncExternalStore(subscribeResumeDrafts,
    () => !!request?.ticket && !retainedDraftIsCurrent(request.ticket), () => false);
  const checking = facts.checking || app.privacyCovered || app.sessionRestrictionPending;
  const restricted = app.sessionRestricted && !app.sessionRestrictionPending;
  const denied = retired || restricted;
  const eligible = allowed && !!login && !checking && !denied && !app.locked && !app.signOutBusy && !!facts.scope;
  const sameOwner = sameLogin && !facts.knownScopeChange && (facts.checking || facts.scope === request.owner.scope);
  const keep = sameOwner && !app.locked && !app.signOutBusy && !denied && (checking ? !!login : eligible);
  const open = !!(request?.state === 'open' && keep && enabled && eligible);
  const scopeKey = JSON.stringify([login, facts.scope]);

  usePlusChoiceHandler(choice, enabled && allowed ? () => {
    if (!eligible || !facts.chapter) {
      tell(name, t('Check your campaign access and two-step sign-in, then try again.'));
      return;
    }
    const draft = bindDraft(app, choice, facts.chapter);
    const ticket = writeRetainedDraft<true>(retainedDraftKey(app, windowSurface, choice, 'chapter'), true);
    setRequest({ owner: facts, login, draft, ticket, state: 'open' });
  } : null);

  const closeSheet = useCallback(() => {
    setRequest((current) => current?.state === 'open' ? { ...current, state: 'closed' } : current);
  }, []);

  // The tab host outlives pushed pages. Remember only the last confirmed
  // key, even when a different host opened and dismissed the window.
  const bound = useRef<ReturnType<typeof bindDraft> | null>(null);
  useLayoutEffect(() => {
    if (app.locked || restricted || !login) {
      retireResumeDraft(bound.current?.key ?? null);
      bound.current = null;
    } else if (!facts.checking) {
      bound.current = facts.scope && facts.chapter ? bindDraft(app, choice, facts.chapter) : null;
    }
  }, [app, choice, facts.chapter, facts.checking, facts.scope, restricted, login]);

  useLayoutEffect(() => {
    if (request?.state !== 'open' || !enabled || !keep) return;
    return listenForSheetNotice(choice, request.login, request.owner.scope, notice => {
      // The writer has consumed the exact ticket. Don't delete by key.
      setRequest(current => {
        if (current !== request) return current;
        return notice.kind === 'saved' ? { ...current, saved: notice.message }
          : { ...current, draft: null, state: 'lost', notice: notice.message };
      });
    });
  }, [choice, enabled, keep, request]);

  useLayoutEffect(() => {
    if (!request) return;
    // AppProvider has already judged the one-use password handoff. An
    // unrelated replacement cannot still own this exact holder ticket.
    if (request.ticket && !retired && request.login && login && request.login !== login
        && facts.person === request.owner.person && !facts.knownScopeChange && !app.locked && !app.signOutBusy
        && !restricted && request.state !== 'lost' && (checking || (eligible && facts.scope === request.owner.scope))) {
      dropPendingCalls(request.draft?.calls ?? null);
      setRequest({ ...request, login, state: 'closed' });
      return;
    }
    if (keep && request.state !== 'lost') {
      if (!enabled && request.state === 'open') closeSheet();
      if (open && request.saved) {
        tell(name, request.saved);
        setRequest({ ...request, saved: undefined });
      }
      return;
    }
    if (request.ticket) settleRetainedDraft(request.ticket, null);
    if (!retired) retireResumeDraft(request.draft?.key ?? null);
    // Never present an alert above the cover or to a replacement login.
    if (request.state !== 'closed' && enabled && sameLogin && !app.locked && !app.signOutBusy
        && (denied || !allowed || request.state === 'lost')) {
      if (app.privacyCovered || app.mode === 'booting') {
        if (request.state !== 'lost') setRequest({ ...request, draft: null, ticket: null, state: 'lost' });
        return;
      }
      if (app.mode === 'authenticated') tell(name, request.notice ?? t('You no longer have permission to edit this draft.'));
    }
    setRequest(null);
  }, [request, keep, open, enabled, sameLogin, app.locked, app.privacyCovered, app.mode, app.signOutBusy, allowed, denied, retired, name, t, closeSheet,
    login, facts.person, facts.scope, facts.knownScopeChange, restricted, checking, eligible]);

  const retireDraft = useCallback(() => retireResumeDraft(request?.draft?.key ?? null), [request]);
  return { open, closeSheet, scopeKey, retireDraft };
}
