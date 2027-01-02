import { QA_LIST_LIMIT } from "./contract.js";
import { canOfficialReplyOnQa, canSeeQaRecord, qaFailure, qaOk, requireActiveQaMember } from "./authorization.js";
import { redactQaDisplayName } from "./validation.js";
import { searchQaHistory } from "./search.js";
import { notePreview } from "../../lib/notePreview.js";
import { normalizeQaRemovalReason } from "./removal.js";
import {
  deriveQaQuestionStatus,
  officerQueueVisible,
  planAcceptQaAnswer,
  planAskQaQuestion,
  planDeleteQaQuestion,
  planDeleteQaReply,
  planEditQaQuestion,
  planEditQaReply,
  planQaReply,
  planToggleQaVote,
  sortQaReplies,
} from "./transitions.js";

function createId(prefix, clock) {
  const stamp = clock?.now?.() ?? Date.now();
  // Optimistic identifiers are not credentials, but a pseudo-random salt is
  // never the right source for anything that must not collide or be guessed.
  // The Web Crypto API is available in every runtime this module loads in.
  const salt = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  return `${prefix}_${stamp.toString(36)}_${salt}`;
}

function removalNotice(record) {
  return { id: record.id, organizationId: record.organizationId, chapterId: record.chapterId,
    questionId: record.questionId, kind: record.kind, createdAt: record.createdAt,
    title: "", body: "", replies: [], authoredByMe: true, removedAt: record.removedAt,
    deletedAt: record.deletedAt, removalReason: record.removalReason, status: "removed" };
}

function canReadQuestion(actor, question) {
  return canSeeQaRecord(actor, question) || Boolean(question?.removedAt && question.authorId === actor?.userId
    && canSeeQaRecord(actor, { ...question, deletedAt: null }));
}

function cloneQuestion(question, actor) {
  if (question.removedAt) return removalNotice(question);
  const allReplies = question.replies ?? [];
  const liveReplies = allReplies.filter((reply) => !reply.deletedAt)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id)).slice(0, 100);
  const notices = allReplies.filter((reply) => reply.removedAt && reply.authorId === actor.userId)
    .sort((a, b) => Date.parse(b.removedAt) - Date.parse(a.removedAt) || b.id.localeCompare(a.id)).slice(0, 100);
  const replies = sortQaReplies([...liveReplies, ...notices])
    .map((reply) => reply.removedAt ? removalNotice(reply) : ({
    ...reply,
    // As the server projection (mi1_qa_project_question): the reader's own
    // reply says so, so its author can archive it.
    authoredByMe: reply.authorId === actor.userId,
    authorId: undefined,
    votedByMe: (reply.voterIds ?? []).includes(actor.userId),
    voterIds: undefined,
  }));
  return {
    ...question,
    authorId: undefined,
    authoredByMe: question.authorId === actor.userId,
    replies,
    votedByMe: (question.voterIds ?? []).includes(actor.userId),
    voterIds: undefined,
    replyCount: allReplies.filter((reply) => !reply.deletedAt).length,
    officialReplyCount: allReplies.filter((reply) => !reply.deletedAt && reply.kind === "official").length,
  };
}

export function createInMemoryQaStore({ clock } = {}) {
  const questions = new Map();
  const audits = [];
  const idempotency = new Map();

  function getQuestion(id) {
    return questions.get(id) ?? null;
  }

  // A reply payload carries the reply id in both adapters but the parent
  // question id in neither server RPC, so resolve the parent from the reply
  // itself whenever the payload does not name a question that exists.
  function getReplyQuestion(input) {
    const named = input.questionId ? getQuestion(input.questionId) : null;
    if (named) return named;
    return [...questions.values()]
      .find((item) => item.replies.some((reply) => reply.id === input.replyId)) ?? null;
  }

  function remember(key, result) {
    if (!key) return result;
    idempotency.set(key, result);
    return result;
  }

  function replay(key) {
    return key && idempotency.has(key) ? idempotency.get(key) : null;
  }

  function attachReplies(question) {
    return question;
  }

  function visibleQuestions(actor) {
    return [...questions.values()]
      .filter((question) => canReadQuestion(actor, question))
      .map((question) => attachReplies(question));
  }

  function isAuthorInChapter(actor, question) {
    return question?.authorId === actor.userId
      && question.organizationId === actor.organizationId
      && question.chapterId === actor.chapterId;
  }

  function setQuestionArchived(actor, { questionId, archived }) {
    const active = requireActiveQaMember(actor);
    if (!active.ok) return active;
    const question = getQuestion(questionId);
    if (!isAuthorInChapter(actor, question) || (question.deletedAt && !question.archivedAt)) {
      return qaFailure("not_found", "Question not found.");
    }
    if (Boolean(question.archivedAt) !== archived) {
      const timestamp = new Date(clock?.now?.() ?? Date.now()).toISOString();
      question.archivedAt = archived ? timestamp : null;
      question.deletedAt = question.archivedAt;
      question.updatedAt = timestamp;
      audits.push({
        action: "qa_edited",
        metadata: {
          organizationId: question.organizationId, chapterId: question.chapterId, questionId, kind: "question",
          action: archived ? "archive" : "restore",
        },
      });
    }
    return qaOk({ id: questionId, archived });
  }

  // As set_member_qa_reply_archived: only the
  // reply's own author, on a live question they can still see, and only a live
  // reply or one this author archived. A restore rechecks the authority the
  // reply's kind needs and never accepts or reopens.
  function setReplyArchived(actor, { replyId, archived }) {
    const active = requireActiveQaMember(actor);
    if (!active.ok) return active;
    const question = getReplyQuestion({ replyId });
    const reply = question?.replies.find((item) => item.id === replyId);
    if (!reply || reply.authorId !== actor.userId || question.deletedAt || !canSeeQaRecord(actor, question)
        || (reply.deletedAt && !reply.archivedAt)) {
      return qaFailure("not_found", "Reply not found.");
    }
    const authorized = reply.kind === "official"
      ? canOfficialReplyOnQa(actor, question)
      : question.authorId === actor.userId && question.chapterId === actor.chapterId;
    if (!archived && reply.archivedAt && !authorized) {
      return qaFailure("restore_forbidden", "This reply can no longer be restored by you.");
    }
    if (Boolean(reply.archivedAt) !== archived) {
      const timestamp = new Date(clock?.now?.() ?? Date.now()).toISOString();
      reply.archivedAt = archived ? timestamp : null;
      reply.deletedAt = reply.archivedAt;
      reply.updatedAt = timestamp;
      if (archived) reply.accepted = false;
      if (archived && question.acceptedReplyId === replyId) question.acceptedReplyId = null;
      question.status = deriveQaQuestionStatus(question.replies, question.acceptedReplyId);
      question.updatedAt = timestamp;
      audits.push({
        action: "qa_edited",
        metadata: {
          organizationId: question.organizationId, chapterId: question.chapterId, questionId: question.id,
          replyId, kind: "reply", action: archived ? "archive" : "restore",
        },
      });
    }
    return qaOk({ id: replyId, archived });
  }

  function removePost(actor, input, kind) {
    const question = kind === "question" ? getQuestion(input.questionId) : getReplyQuestion(input);
    const planned = kind === "question" ? planDeleteQaQuestion(actor, question) : planDeleteQaReply(actor, question, input.replyId);
    if (!planned.ok) return planned;
    if (!canOfficialReplyOnQa(actor, question)) return qaFailure("forbidden", "Only an officer can remove a post.");
    const reason = normalizeQaRemovalReason(input.reason);
    if (!reason.ok) return reason;
    const record = kind === "question" ? question : question.replies.find((item) => item.id === input.replyId);
    const stamp = new Date(clock?.now?.() ?? Date.now()).toISOString();
    Object.assign(record, { removedAt: stamp, deletedAt: stamp, removedBy: actor.userId, removalReason: reason.value });
    if (kind === "reply") {
      question.acceptedReplyId = planned.value.acceptedReplyId;
      question.status = planned.value.nextStatus;
      for (const reply of question.replies) reply.accepted = reply.id === question.acceptedReplyId;
    }
    question.updatedAt = stamp;
    audits.push({ ...planned.value.audit, actorUserId: actor.userId, metadata: { ...planned.value.audit.metadata, reason: reason.value } });
    return kind === "question" ? qaOk({ deleted: true, id: question.id }) : qaOk(cloneQuestion(question, actor));
  }

  return {
    audits,
    // Questions already asked, for the demo's history and queue. One that is
    // held stays as it is, so loading twice never undoes what a visitor did.
    seed(rows = []) {
      for (const row of rows) {
        if (!row?.id || questions.has(row.id)) continue;
        questions.set(row.id, {
          ...row,
          replies: (row.replies ?? []).map((reply) => ({ ...reply, voterIds: [...(reply.voterIds ?? [])] })),
          voterIds: [...(row.voterIds ?? [])],
        });
      }
    },
    removeQuestion: (actor, input) => removePost(actor, input, "question"),
    removeReply: (actor, input) => removePost(actor, input, "reply"),
    setQuestionArchived,
    setReplyArchived,
    listArchivedReplies(actor, { before = null, id = null } = {}) {
      const active = requireActiveQaMember(actor);
      if (!active.ok) return active;
      const candidates = [...questions.values()]
        .filter((question) => !question.deletedAt && canSeeQaRecord(actor, question))
        .flatMap((question) => (question.replies ?? [])
          .filter((reply) => reply.archivedAt && reply.authorId === actor.userId)
          .map((reply) => ({ reply, question })))
        .filter(({ reply }) => !before || reply.archivedAt < before || (reply.archivedAt === before && reply.id < id))
        .sort((left, right) => right.reply.archivedAt.localeCompare(left.reply.archivedAt) || right.reply.id.localeCompare(left.reply.id));
      const page = candidates.slice(0, QA_LIST_LIMIT);
      const last = page.at(-1)?.reply;
      return qaOk({
        replies: page.map(({ reply, question }) => ({
          id: reply.id, questionId: question.id, questionTitle: question.title, kind: reply.kind, excerpt: reply.body.slice(0, 280),
        })),
        nextCursor: candidates.length > page.length ? { before: last.archivedAt, id: last.id } : null,
      });
    },
    listArchivedQuestions(actor, { before = null, id = null } = {}) {
      const active = requireActiveQaMember(actor);
      if (!active.ok) return active;
      const candidates = [...questions.values()].filter((question) => question.archivedAt
        && isAuthorInChapter(actor, question)
        && (!before || question.archivedAt < before || (question.archivedAt === before && question.id < id)))
        .sort((left, right) => right.archivedAt.localeCompare(left.archivedAt) || right.id.localeCompare(left.id));
      const page = candidates.slice(0, QA_LIST_LIMIT);
      const last = page.at(-1);
      return qaOk({
        questions: page.map((question) => ({ id: question.id, title: question.title })),
        nextCursor: candidates.length > page.length ? { before: last.archivedAt, id: last.id } : null,
      });
    },
    ask(actor, input) {
      const replayed = replay(input.idempotencyKey);
      if (replayed) {
        const question = getQuestion(replayed.value.id);
        if (question && isAuthorInChapter(actor, question) && requireActiveQaMember(actor).ok) {
          return question.deletedAt ? qaOk({ id: question.id, deleted: true }) : replayed;
        }
        return qaFailure("not_found", "Question not found.");
      }
      const planned = planAskQaQuestion(actor, input, clock);
      if (!planned.ok) return planned;
      const question = {
        ...planned.value.question,
        id: createId("q", clock),
        authorDisplayName: redactQaDisplayName(input.authorDisplayName ?? "Member"),
        replies: [],
        voterIds: [],
      };
      questions.set(question.id, question);
      audits.push({ ...planned.value.audit, metadata: { ...planned.value.audit.metadata, questionId: question.id } });
      return remember(input.idempotencyKey, qaOk(cloneQuestion(question, actor)));
    },

    reply(actor, input) {
      const question = getQuestion(input.questionId);
      const replayed = replay(input.idempotencyKey);
      if (replayed && replayed.value.id === question?.id && canSeeQaRecord(actor, question)) return replayed;
      const planned = planQaReply(actor, question, input, clock);
      if (!planned.ok) return planned;
      const reply = {
        ...planned.value.reply,
        id: createId("r", clock),
        authorDisplayName: redactQaDisplayName(input.authorDisplayName ?? (input.kind === "official" ? "Steward" : "Member")),
        voterIds: [],
      };
      question.replies.push(reply);
      question.acceptedReplyId = planned.value.acceptedReplyId;
      question.status = planned.value.nextStatus;
      question.replies = question.replies.map((item) => ({
        ...item,
        accepted: item.id === planned.value.acceptedReplyId,
      }));
      question.updatedAt = reply.createdAt;
      audits.push({ ...planned.value.audit, metadata: { ...planned.value.audit.metadata, replyId: reply.id } });
      return remember(input.idempotencyKey, qaOk(cloneQuestion(question, actor)));
    },

    accept(actor, input) {
      const question = getQuestion(input.questionId);
      const planned = planAcceptQaAnswer(actor, question, input.replyId, input.accepted);
      if (!planned.ok) return planned;
      question.acceptedReplyId = planned.value.acceptedReplyId;
      question.status = planned.value.nextStatus;
      question.replies = question.replies.map((reply) => ({
        ...reply,
        accepted: reply.id === planned.value.acceptedReplyId,
      }));
      if (planned.value.changed) audits.push(planned.value.audit);
      return qaOk(cloneQuestion(question, actor));
    },

    toggleVote(actor, input) {
      const question = input.targetKind === "question"
        ? getQuestion(input.targetId)
        : [...questions.values()].find((item) => item.replies.some((reply) => reply.id === input.targetId)) ?? null;
      const record = input.targetKind === "question"
        ? question
        : question?.replies.find((reply) => reply.id === input.targetId) ?? null;
      const planned = planToggleQaVote(actor, record, input.targetKind, input.voted);
      if (!planned.ok) return planned;
      const voterIds = new Set(record.voterIds ?? []);
      if (planned.value.voted) voterIds.add(actor.userId);
      else voterIds.delete(actor.userId);
      record.voterIds = [...voterIds];
      record.upvoteCount = planned.value.nextCount;
      if (planned.value.changed) audits.push(planned.value.audit);
      return qaOk({
        voted: planned.value.voted,
        upvoteCount: planned.value.nextCount,
        question: cloneQuestion(question, actor),
      });
    },

    editQuestion(actor, input) {
      const question = getQuestion(input.questionId);
      const planned = planEditQaQuestion(actor, question, input);
      if (!planned.ok) return planned;
      question.title = planned.value.title;
      question.body = planned.value.body;
      question.updatedAt = new Date(clock?.now?.() ?? Date.now()).toISOString();
      audits.push(planned.value.audit);
      return qaOk(cloneQuestion(question, actor));
    },

    deleteQuestion(actor, input) {
      const question = getQuestion(input.questionId);
      if (actor?.userId && question?.authorId === actor.userId) {
        const result = setQuestionArchived(actor, { ...input, archived: true });
        return result.ok ? qaOk({ deleted: true, id: question.id }) : result;
      }
      return removePost(actor, input, "question");
    },

    editReply(actor, input) {
      const question = getReplyQuestion(input);
      const planned = planEditQaReply(actor, question, input.replyId, input.body);
      if (!planned.ok) return planned;
      const reply = question.replies.find((item) => item.id === input.replyId);
      reply.body = planned.value.body;
      reply.updatedAt = new Date(clock?.now?.() ?? Date.now()).toISOString();
      audits.push(planned.value.audit);
      return qaOk(cloneQuestion(question, actor));
    },

    deleteReply(actor, input) {
      const question = getReplyQuestion(input);
      // An author's own reply is archived, not removed (the server's
      // legacy delete does the same and answers with the question).
      const own = question?.replies.find((item) => item.id === input.replyId && !item.deletedAt);
      if (actor?.userId && own?.authorId === actor.userId) {
        const result = setReplyArchived(actor, { replyId: input.replyId, archived: true });
        return result.ok ? qaOk(cloneQuestion(question, actor)) : result;
      }
      return removePost(actor, input, "reply");
    },

    list(actor, query) {
      const visible = visibleQuestions(actor);
      const live = searchQaHistory(visible.filter((question) => !question.removedAt), query)
        .slice(0, QA_LIST_LIMIT).map((question) => cloneQuestion(question, actor));
      const notices = visible.filter((question) => question.removedAt)
        .sort((a, b) => Date.parse(b.removedAt) - Date.parse(a.removedAt) || b.id.localeCompare(a.id)).slice(0, QA_LIST_LIMIT);
      return qaOk([...notices.map((question) => cloneQuestion(question, actor)), ...live]);
    },

    get(actor, questionId) {
      const question = getQuestion(questionId);
      if (!question || !canReadQuestion(actor, question)) {
        return qaFailure("not_found", "Question not found.");
      }
      return qaOk(cloneQuestion(question, actor));
    },

    officerQueue(actor, { afterCreatedAt = null, afterId = null, limit = QA_LIST_LIMIT } = {}) {
      const rows = visibleQuestions(actor)
        .filter((question) => officerQueueVisible(actor, question))
        .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.id.localeCompare(right.id))
        .filter((question) => !afterCreatedAt
          || Date.parse(question.createdAt) > Date.parse(afterCreatedAt)
          || (question.createdAt === afterCreatedAt && afterId && question.id > afterId));
      const clamped = Math.max(1, Math.min(Number(limit) || QA_LIST_LIMIT, 200));
      const page = rows.slice(0, clamped);
      const last = page.at(-1);
      return qaOk({
        questions: page.map((question) => cloneQuestion(question, actor)),
        nextAfterCreatedAt: rows.length > clamped ? last?.createdAt ?? null : null,
        nextAfterId: rows.length > clamped ? last?.id ?? null : null,
      });
    },
  };
}

export function projectQaListItem(question) {
  if (question.removedAt) return removalNotice(question);
  return {
    id: question.id,
    title: question.title,
    preview: notePreview(question.body).slice(0, 180),
    status: question.status,
    upvoteCount: question.upvoteCount,
    replyCount: question.replyCount,
    officialReplyCount: question.officialReplyCount,
    votedByMe: question.votedByMe,
    authorDisplayName: question.authorDisplayName,
    createdAt: question.createdAt,
    accepted: question.status === "accepted",
  };
}
