import { useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { ROLE_LABEL_KEYS } from "../lib/staffPlaneStyles.js";
import { Button } from "./Button.jsx";
import { BusyInput, BusySelect } from "./BusyControls.jsx";
import SpokenMessage from "./SpokenMessage.jsx";

const keyFor = (item, field) => JSON.stringify([item.chapterId, item.caseId || item.taskId || item.memberUserId, field]);

// Build from the current preview, never from the previous plan: an item
// which disappeared or no longer needs a particular role must not be sent.
export function successorPlan(preview, choices) {
  let complete = true;
  function chosen(item, field) {
    const id = choices[keyFor(item, field)]?.userId;
    if (!id) complete = false;
    return id;
  }
  const cases = preview.cases.map(item => ({
    caseId: item.caseId,
    ...(item.steward && { stewardUserId: chosen(item, "steward") }),
    ...(item.coordinator && { coordinatorUserId: chosen(item, "coordinator") }),
  }));
  const tasks = preview.tasks.map(item => ({ taskId: item.taskId, assigneeUserId: chosen(item, "assignee") }));
  const coverage = preview.coverage.map(item => ({
    chapterId: item.chapterId, memberUserId: item.memberUserId, stewardUserId: chosen(item, "steward"),
  }));
  return complete ? { cases, tasks, coverage } : null;
}

// Add a reference only when the visible title and chapter do not identify
// the assignment. Extend the usual six-character suffix if it too collides.
function assignmentLabels(items, chapter, nameKey, idKey, reference) {
  const groups = new Map();
  const labels = new Map();
  for (const item of items) {
    const key = JSON.stringify([chapter(item.chapterId), item[nameKey]?.trim().toLowerCase()]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  for (const group of groups.values()) {
    const ids = new Set(group.map(item => item[idKey]));
    let length = 6;
    while (new Set([...ids].map(id => id.slice(-length))).size < ids.size) length++;
    for (const item of group) {
      const name = item[nameKey];
      const suffix = item[idKey].slice(-length).toUpperCase();
      labels.set(item, name && group.length === 1 ? name : [name, reference(suffix)].filter(Boolean).join(" · "));
    }
  }
  return labels;
}

// A restricted case this Admin cannot open has a number for a name, the same in
// each list, and no chapter where the chapter alone would show whose it is.
const caseName = (item, t) => item.restrictedNumber ? t("admin.exit.restrictedCase", { number: item.restrictedNumber })
  : t("admin.exit.case", { reference: item.reference || item.caseId });
const placeName = (item, chapter, t) => item.chapterHidden ? t("admin.exit.chapterHidden") : chapter(item.chapterId);

function Successors({ preview, chapter, choices, setChoices, pending, detail, loadDirectory, candidates }) {
  const { t } = useLang();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(null);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const needle = query.trim();
  const tooShort = needle.length === 1;
  const tasks = assignmentLabels(preview.tasks, chapter, "title", "taskId", suffix => t("admin.exit.taskReference", { suffix }));
  const members = assignmentLabels(preview.coverage, chapter, "memberName", "memberUserId", suffix => t("admin.memberReference", { suffix }));
  async function search(cursor) {
    if (tooShort || searching || pending) return;
    setSearching(true);
    setFailed(false);
    try {
      const next = await loadDirectory(needle, cursor);
      if (next.context && preview.organizationId !== next.context.organizationId) throw new Error("Directory changed");
      setPage(next);
    } catch {
      setFailed(true);
    } finally {
      setSearching(false);
    }
  }

  function field(item, role, label, target) {
    const key = keyFor(item, role);
    const picked = choices[key];
    // The directory lists one home chapter, not all memberships. The RPC
    // checks actual membership and case/coverage reach on confirmation.
    const options = new Map();
    for (const p of [...(page?.items || candidates), picked]) {
      if (p && p.userId !== preview.userId && p.userId !== item.memberUserId
        && (role === "assignee" || p.roles?.includes(role))) options.set(p.userId, p);
    }
    return <label key={key} className="directory-roles__item">
      <strong>{label} · {placeName(item, chapter, t)}</strong>
      {role === "assignee" ? t("admin.exit.assignee") : t(ROLE_LABEL_KEYS[role])}
      <BusySelect className="xus-input" value={picked?.userId || ""} pending={pending}
        aria-invalid={target === detail || undefined}
        onChange={e => setChoices({ ...choices, [key]: options.get(e.target.value) })}>
        <option value="">{t(options.size ? "admin.exit.choose" : "admin.exit.searchMore")}</option>
        {[...options.values()].map(p => <option key={p.userId} value={p.userId}>
          {p.fullName} · {p.chapterName} · {t("admin.memberReference", { suffix: p.userId.slice(-6).toUpperCase() })}
        </option>)}
      </BusySelect>
      {target === detail && <span role="alert">{t("admin.exit.replace")}</span>}
    </label>;
  }

  return <>
    <strong>{t("admin.exit.work")}</strong>
    <p>{t("admin.exit.searchHelp")}</p>
    <form className="directory-roles" onSubmit={e => { e.preventDefault(); void search(null); }}>
      <label>{t("admin.command.directoryFilter")}
        <BusyInput className="xus-input" type="search" value={query} pending={pending || searching}
          onChange={e => { setQuery(e.target.value); setPage(null); setFailed(false); }} />
      </label>
      <Button variant="secondary" type="submit" pending={pending || searching} disabled={tooShort}
        disabledReason={t("admin.command.directoryHelp")}>{t("admin.searchButton")}</Button>
      {failed && <p role="alert">{t("admin.command.directoryError")}</p>}
      {page && <SpokenMessage>{t("admin.command.directoryLoaded", { count: page.items.length })}</SpokenMessage>}
      {page?.nextCursor && <Button variant="secondary" pending={pending || searching}
        onClick={() => search(page.nextCursor)}>{t("admin.exit.next")}</Button>}
    </form>
    {preview.cases.map(item => {
      const label = caseName(item, t);
      return ["steward", "coordinator"].filter(role => item[role]).map(role => field(item, role, label, "case:" + item.caseId));
    })}
    {preview.tasks.map(item => field(item, "assignee", tasks.get(item), "task:" + item.taskId))}
    {preview.coverage.map(item => field(item, "steward", members.get(item), "member:" + item.memberUserId))}
  </>;
}

export function OffboardingPlan(props) {
  const { t } = useLang();
  const { preview: p, chapter } = props;
  const role = slug => slug === "secretary_treasurer" ? t("admin.command.titleSuggestion.secretaryTreasurer")
    : ROLE_LABEL_KEYS[slug] ? t(ROLE_LABEL_KEYS[slug]) : t("admin.inviteMemberRole");
  const blocks = { learning_period: "admin.exit.learning", last_organization_admin: "admin.batch.lastOrg", last_chapter_admin: "admin.batch.lastChapter" };
  const removed = [
    ...p.organizationRoles.map(r => role(r) + " · " + t("admin.batch.organization")),
    ...p.chapterRoles.map(r => [role(r.role), chapter(r.chapterId), r.unitId, r.committeeId].filter(Boolean).join(" · ")),
    ...p.stewardUnits.map(r => [role("steward"), chapter(r.chapterId), r.unitId].join(" · ")),
    ...p.regions.map(r => [role(r.role), r.groupId].join(" · ")),
    ...p.budgetOffices.map(r => [role(r.office), chapter(r.chapterId)].join(" · ")),
    ...p.caseAccess.map(r => t("admin.exit.access", { chapter: placeName(r, chapter, t), reference: r.restrictedNumber || r.caseId })),
    ...p.leadershipClaims.map(r => t("admin.exit.claim", { chapter: chapter(r.chapterId) })),
    ...p.handoffs.map(r => t("admin.exit.handoff", { chapter: chapter(r.chapterId), id: r.memberUserId.slice(-6) })),
    ...p.staleCases.map(r => r.restrictedNumber ? t("admin.exit.clearRestricted", { chapter: placeName(r, chapter, t), number: r.restrictedNumber })
      : t("admin.exit.clear", { chapter: chapter(r.chapterId), reference: r.reference || r.caseId })),
    ...p.staleCoverage.map(r => t("admin.exit.end", { chapter: chapter(r.chapterId), id: r.memberUserId.slice(-6) })),
  ];
  return <div className="directory-roles">
    {p.blocked.map(item => <p role="alert" key={item.reason + item.chapterId}>
      {item.chapterId && chapter(item.chapterId) + ": "}{t(blocks[item.reason] || "admin.exit.blocked")}
    </p>)}
    {p.scimManaged && <p>{t("admin.exit.managed")}</p>}
    <strong>{t("admin.exit.removed", { count: removed.length })}</strong>
    {removed.length > 0 && <ul>{removed.map((line, i) => <li key={i}>{line}</li>)}</ul>}
    <strong>{t("admin.exit.invites", { count: p.invitations.length })}</strong>
    {p.invitations.length > 0 && <ul>{p.invitations.map(item => <li key={item.invitationId}>
      {item.fullName} · {chapter(item.chapterId)} · {role(item.initialRole)} · {t(item.action === "keep" ? "admin.exit.keep" : "admin.exit.revoke")}
    </li>)}</ul>}
    <p>{t("admin.exit.counts", { cases: p.cases.length, tasks: p.tasks.length, members: p.coverage.length })}</p>
    {p.cases.length + p.tasks.length + p.coverage.length > 0 && <Successors {...props} />}
  </div>;
}
