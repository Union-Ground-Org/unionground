import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ContextualPulseSlot } from "../features/engagement/ContextualPulseSlot.jsx";
import { MemberQaForum, qaTypedKey } from "../features/qa/MemberQaForum.jsx";
import { QaQuestionArchive, QaReplyArchive } from "../features/qa/QaQuestionArchive.jsx";
import { canAskQaQuestion } from "../features/qa/authorization.js";
import { qaFailureText } from "../features/qa/copy.js";
import { qaContentFingerprint, qaIdempotencyKeyFor } from "../features/qa/idempotency.js";
import { useOrganizationTranslator } from "../lib/LanguageContext.jsx";
import { useQaScopedActor, useStableQaApi } from "../lib/mi1QaWiring.js";
import { useDropForms } from "../lib/keptDrafts.jsx";
import { duringTypedTextWrite } from "../lib/stepUpText.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "./fern-help-workspaces.css";

// The page's own answer is `false` once the member has left it, also for a
// post that was saved: the words must still know that they were.
async function tellSaved(save, onSaved) {
  const result = await save;
  if (result?.ok) onSaved?.();
  return result;
}

// Saves typed words and then runs `finish`, which reads the page again. The
// save stays on record until that read is over, because the words leave their
// box only then. The api answers a failure instead of throwing it.
async function whileTyped(key, body, save, finish) {
  let result = null;
  try {
    return await duringTypedTextWrite(key, async () => {
      result = await save();
      if (!result?.ok) throw new Error("Not saved");
      return finish(result);
    }, { sent: (typed) => (typed.body ?? typed).trim() === body.trim(), refused: () => result?.ok === false && !result.unconfirmed });
  } catch (error) {
    if (!result || result.ok) throw error;
    return finish(result);
  }
}

// pulse: { client, configuration } for the reading-screen quick check on a
// question's detail (REQ-UG-CONTEXTUAL-PULSE-PRODUCT-TRIGGERS-20261001).
// onOpenRetaliationGuide: opens the rights guide's retaliation guide; null
// where the organization has none.
export function MemberQaView({ lang = "en", actor, client, api = null, pulse = null, onOpenRetaliationGuide = null }) {
  const t = useOrganizationTranslator(lang);
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const qaApi = useStableQaApi(client, api);
  const scopeActor = useQaScopedActor(client, actor);
  const [state, setState] = useState("loading");
  const [error, setError] = useState(null);
  const [voteRefusal, setVoteRefusal] = useState(null);
  const [notice, setNotice] = useState(null);
  const [noticeVersion, setNoticeVersion] = useState(0);
  const [questions, setQuestions] = useState([]);
  const [selectedQuestion, setSelectedQuestion] = useState(null);
  const openQuestion = useRef(null);
  openQuestion.current = selectedQuestion?.id ?? null;
  const requestSequence = useRef(0);
  const backSequence = useRef(null);
  const mounted = useRef(true);
  const queryRef = useRef({});
  const recentlyArchived = useRef(new Map());
  const recentlyHiddenReplies = useRef(new Map());
  const scope = JSON.stringify([scopeActor.userId, scopeActor.organizationId, scopeActor.chapterId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const mutationKeys = useRef(new Map());
  // A reply typed to a question that is gone waits for nobody.
  const dropForms = useDropForms();

  const idempotencyKey = useCallback((operation, input) => (
    qaIdempotencyKeyFor(mutationKeys.current, operation, qaContentFingerprint(input))
  ), []);

  const releaseIdempotencyKey = useCallback((operation, result) => {
    if (result?.ok) mutationKeys.current.delete(operation);
    return result;
  }, []);

  // afterWrite: the write already succeeded. A refresh that fails then must
  // not empty the list and show a failure, which reads as "your post failed"
  // and invites a second, duplicate post (REQ-UG-SINGLE-SIGHTING-DEFECTS-20261030,
  // finding 83). The current list stays and the notice says the save landed.
  const refresh = useCallback(async (query = {}, questionId = null, { afterWrite = false } = {}) => {
    const requestId = ++requestSequence.current;
    setState((current) => current === "ready" ? "ready" : "loading");
    setError(null);
    setVoteRefusal(null);
    const list = await qaApi.list(query);
    if (!mounted.current || requestId !== requestSequence.current) return list;
    if (!list.ok && afterWrite) {
      setState("ready");
      setError(t("qa.savedRefreshFailed"));
      return list;
    }
    if (!list.ok) {
      setQuestions([]);
      setSelectedQuestion(null);
      setState("error");
      setError(qaFailureText(lang, list, t));
      return list;
    }
    const rows = Array.isArray(list.value) ? list.value : (list.value?.questions || []);
    // A read started before the archive receipt can still hold an old list.
    // Future reads may reflect a restore from another tab.
    const hiddenByNewerArchive = (id) => (recentlyArchived.current.get(id) ?? -1) >= requestId;
    for (const [id, hiddenThrough] of recentlyArchived.current) {
      if (hiddenThrough < requestId) recentlyArchived.current.delete(id);
    }
    for (const [id, hiddenThrough] of recentlyHiddenReplies.current) {
      if (hiddenThrough < requestId) recentlyHiddenReplies.current.delete(id);
    }
    setQuestions(rows.filter((row) => !hiddenByNewerArchive(row.id)));
    if (!questionId || hiddenByNewerArchive(questionId)) {
      setSelectedQuestion(null);
      setState("ready");
      return list;
    }
    const detail = await qaApi.get(questionId);
    if (!mounted.current || requestId !== requestSequence.current) return list;
    if (hiddenByNewerArchive(questionId)) {
      setSelectedQuestion(null);
      setState("ready");
      return list;
    }
    if (!detail.ok && afterWrite) {
      setState("ready");
      setError(t("qa.savedRefreshFailed"));
      return list;
    }
    setSelectedQuestion(detail.ok ? { ...detail.value,
      replies: (detail.value?.replies ?? []).filter((reply) => (recentlyHiddenReplies.current.get(reply.id) ?? -1) < requestId),
    } : null);
    setState(detail.ok ? "ready" : "error");
    if (!detail.ok) setError(qaFailureText(lang, detail, t));
    return list;
  }, [lang, qaApi, t]);

  useEffect(() => {
    mounted.current = true;
    refresh();
    return () => {
      mounted.current = false;
      requestSequence.current += 1;
    };
  }, [refresh]);

  const handleSearch = useCallback((query) => {
    setNotice(null);
    queryRef.current = query;
    return refresh(query);
  }, [refresh]);

  function backToList() {
    // The list is already loaded. Leave now and ignore any pending detail read.
    backSequence.current = ++requestSequence.current;
    setNotice(null);
    setError(null);
    setVoteRefusal(null);
    setSelectedQuestion(null);
  }

  async function after(result, questionId = selectedQuestion?.id || null, backSequenceAtStart, { voteTarget, inlineRefusal } = {}) {
    if (result?.ok) {
      setNotice(t("common.changesSaved"));
      setNoticeVersion((value) => value + 1);
      // Keep the receipt, but a late save must not reopen a question the member left.
      if (backSequenceAtStart === backSequence.current) {
        await refresh(queryRef.current, questionId || result.value?.id || result.value?.question?.id || null, { afterWrite: true });
      } else if (backSequence.current === requestSequence.current) {
        // They're still on the returned list; refresh its counts in place.
        await refresh(queryRef.current, null, { afterWrite: true });
      }
      return result;
    }
    setNotice(null);
    const message = qaFailureText(lang, result, t, "writeUnconfirmed");
    if (inlineRefusal) {
      // The box that shows it is gone while the person is back on the list. On
      // another question it would read as that one's; the box says it on return.
      if (questionId && !openQuestion.current) setError(message);
      return { ok: false, message };
    }
    if (voteTarget && backSequenceAtStart === backSequence.current) setVoteRefusal({ ...voteTarget, message });
    else setError(message);
    return false;
  }

  const beginMutation = (feedback) => {
    const backSequenceAtStart = backSequence.current;
    setError(null);
    setVoteRefusal(null);
    setNotice(null);
    return (result, questionId) => after(result, questionId, backSequenceAtStart, feedback);
  };

  async function archiveQuestion(questionId, removalReason = null) {
    const sequence = requestSequence.current;
    setError(null);
    setVoteRefusal(null);
    setNotice(null);
    const result = removalReason === null
      ? await qaApi.setQuestionArchived({ questionId, archived: true })
      : await qaApi.removeQuestion({ questionId, reason: removalReason });
    // Also when the person has left the page: the box is not coming back.
    if (result.ok) dropForms(`qa.reply:${questionId}`);
    if (!mounted.current || scope !== currentScope.current) return;
    if (!result.ok) {
      if (sequence === requestSequence.current) {
        setError(qaFailureText(lang, result, t, "writeUnconfirmed"));
      }
      return;
    }
    recentlyArchived.current.set(questionId, requestSequence.current);
    setQuestions((current) => current.filter((question) => question.id !== questionId));
    setSelectedQuestion((current) => current?.id === questionId ? null : current);
    setNotice(t(removalReason === null ? "qaArchive.archived" : "qaRemoval.saved"));
    setNoticeVersion((value) => value + 1);
    if (sequence === requestSequence.current || backSequence.current === requestSequence.current) {
      await refresh(queryRef.current, null, { afterWrite: true });
    }
    return true;
  }

  async function restoreQuestion(questionId) {
    const sequence = requestSequence.current;
    const result = await qaApi.setQuestionArchived({ questionId, archived: false });
    if (!result.ok || !mounted.current || scope !== currentScope.current) return result;
    recentlyArchived.current.delete(questionId);
    setNotice(t("qaArchive.restored"));
    setNoticeVersion((value) => value + 1);
    if (sequence === requestSequence.current) {
      await refresh(queryRef.current, null, { afterWrite: true });
    }
    return result;
  }

  // The author archives their own reply. The open
  // question drops it at once and is read again; the reply waits in Archived
  // replies. A refusal is said on the page and the reply stays.
  async function archiveReply(replyId, removalReason = null) {
    const sequence = requestSequence.current;
    const questionId = selectedQuestion?.id ?? null;
    setError(null);
    setVoteRefusal(null);
    setNotice(null);
    const result = removalReason === null
      ? await qaApi.setReplyArchived({ replyId, archived: true })
      : await qaApi.removeReply({ replyId, reason: removalReason });
    if (!mounted.current || scope !== currentScope.current) return false;
    if (!result.ok) {
      if (sequence === requestSequence.current) setError(qaFailureText(lang, result, t, "writeUnconfirmed"));
      return false;
    }
    recentlyHiddenReplies.current.set(replyId, requestSequence.current);
    setSelectedQuestion((current) => current?.id === questionId
      ? { ...current, replies: (current.replies ?? []).filter((item) => item.id !== replyId) }
      : current);
    setNotice(t(removalReason === null ? "qaReplyArchive.archived" : "qaRemoval.saved"));
    setNoticeVersion((value) => value + 1);
    if (sequence === requestSequence.current) await refresh(queryRef.current, questionId, { afterWrite: true });
    return true;
  }

  async function restoreReply(replyId) {
    const sequence = requestSequence.current;
    const result = await qaApi.setReplyArchived({ replyId, archived: false });
    if (!result.ok || !mounted.current || scope !== currentScope.current) return result;
    setNotice(t("qaReplyArchive.restored"));
    setNoticeVersion((value) => value + 1);
    if (sequence === requestSequence.current) await refresh(queryRef.current, selectedQuestion?.id ?? null, { afterWrite: true });
    return result;
  }

  return (
    <div className={fern ? "screen fern-help-forum" : "screen"} data-mi1-surface="member-qa">
      {selectedQuestion?.id && <ContextualPulseSlot key={selectedQuestion.id} pulse={pulse} contextKey="qa.detail" className="eng-pulse-slot--inset" />}
      <MemberQaForum
        fern={fern}
        lang={lang}
        actor={scopeActor}
        questions={questions}
        selectedQuestion={selectedQuestion}
        state={state}
        error={error}
        voteRefusal={voteRefusal}
        notice={notice}
        noticeKey={noticeVersion}
        archivePanel={canAskQaQuestion(scopeActor) && (
          <>
            <QaQuestionArchive
              key={scope}
              api={qaApi}
              lang={lang}
              onRestore={restoreQuestion}
            />
            <QaReplyArchive
              key={`${scope}:replies`}
              api={qaApi}
              lang={lang}
              onRestore={restoreReply}
            />
          </>
        )}
        onArchive={(id) => archiveQuestion(id)}
        onArchiveReply={(id) => archiveReply(id)}
        onRemoveQuestion={({ questionId, reason }) => archiveQuestion(questionId, reason)}
        onRemoveReply={({ replyId, reason }) => archiveReply(replyId, reason)}
        onOpenRetaliationGuide={onOpenRetaliationGuide}
        onSearch={handleSearch}
        sendKeys={mutationKeys.current}
        onAsk={(input, onSaved) => {
          const finish = beginMutation({ inlineRefusal: true });
          return whileTyped(qaTypedKey(scopeActor), input.body, () => tellSaved(qaApi.ask({ ...input, idempotencyKey: idempotencyKey("ask", input) }), onSaved),
            (result) => finish(releaseIdempotencyKey("ask", result)));
        }}
        onOpen={(questionId) => { setNotice(null); return refresh(queryRef.current, questionId); }}
        onBack={backToList}
        onVote={(input) => {
          const finish = beginMutation({ voteTarget: { questionId: selectedQuestion?.id, targetKind: input.targetKind, targetId: input.targetId } });
          return qaApi.toggleVote(input).then(finish);
        }}
        onAccept={(input) => {
          const finish = beginMutation();
          return qaApi.accept({ ...input, expectedUpdatedAt: selectedQuestion?.updatedAt ?? null })
            .then(finish);
        }}
        onFollowUp={(input, onSaved) => {
          const finish = beginMutation({ inlineRefusal: true });
          const operation = `follow-up:${input.questionId}`;
          return whileTyped(qaTypedKey(scopeActor, input.questionId), input.body, () => tellSaved(qaApi.followUp({ ...input, idempotencyKey: idempotencyKey(operation, input) }), onSaved),
            (result) => finish(releaseIdempotencyKey(operation, result), selectedQuestion?.id));
        }}
        onOfficialReply={(input, onSaved) => {
          const finish = beginMutation({ inlineRefusal: true });
          const operation = `official-reply:${input.questionId}`;
          return whileTyped(qaTypedKey(scopeActor, input.questionId), input.body, () => tellSaved(qaApi.officialReply({ ...input, idempotencyKey: idempotencyKey(operation, input) }), onSaved),
            (result) => finish(releaseIdempotencyKey(operation, result), selectedQuestion?.id));
        }}
        onRetry={() => { setNotice(null); return refresh(queryRef.current, selectedQuestion?.id || null); }}
      />
    </div>
  );
}
