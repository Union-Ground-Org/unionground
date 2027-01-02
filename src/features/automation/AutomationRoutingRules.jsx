import { useEffect, useMemo, useState } from "react";
import { workspaceHref } from "../../components/WorkspacePages.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { AUTOMATION_ROUTING_EVENT_KINDS, AUTOMATION_ROUTING_TARGETS, ROUTING_RULE_NAME_LIMITS, routingRuleNameIssue, validRoutingRuleDraft } from "./controlPlane.js";
import { AUTOMATION_TRIGGER_METADATA } from "./capabilities.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useRequestGeneration } from "../../lib/useRequestGeneration.js";
import { Chip } from "../../components/Chip.jsx";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// Restored old-app alert routing (de7df4b57c^: lib/notifications/alert-routing.ts,
// supabase/migrations/0529_alert_routing_rules.sql) and default recipes
// (lib/crm/automation-recipes.ts). Approvers change rules; every automation
// author can see them. The server enforces both switches.
const PRIORITY_FILTERS = Object.freeze({ any: null, high: ["high"], mediumHigh: ["high", "medium"] });
const EMPTY_RULE = Object.freeze({ name: "", eventKind: "overdue_task", routeTo: "source_owner", priorityFilter: "any" });

function priorityFilterKey(priorities) {
  if (!priorities) return "any";
  const sorted = [...priorities].sort().join(",");
  return sorted === "high" ? "high" : sorted === "high,medium" ? "mediumHigh" : "custom";
}

export function AutomationDefaultRecipes({ control, open }) {
  const { t } = useLang();
  const defaults = control.defaultRecipes;
  const recipes = control.definitions.filter((definition) => definition.recipeKey);
  if (!defaults) return null;
  return <section className="automation-pages__body" aria-labelledby="automation-default-recipes-title">
    <h2 id="automation-default-recipes-title">{t("automation.defaults.title")}</h2>
    <p>{t("automation.defaults.intro")}</p>
    <dl className="automation-pages__facts">
      <dt>{t("automation.defaults.switch")}</dt>
      <dd>{t(defaults.enabled ? "admin.automation.enabled" : "admin.automation.disabled")}</dd>
      <dt>{t("automation.defaults.routingSwitch")}</dt>
      <dd>{t(defaults.alertRoutingEnabled ? "admin.automation.enabled" : "admin.automation.disabled")}</dd>
    </dl>
    <p>{t("automation.defaults.switchHelp")} <a href={workspaceHref("/m/admin/configuration")}>{t("automation.defaults.switchLink")}</a></p>
    {defaults.enabled && !control.settings.enabled && <p className="automation-pages__disabled-reason" role="status">{t("automation.defaults.waitingOnMaster")}</p>}
    {recipes.length === 0
      ? <p>{t(defaults.enabled ? "automation.defaults.pending" : "automation.defaults.off")}</p>
      : <ul className="automation-pages__list">{recipes.map((definition) => <li key={definition.id}>
        <h3>{definition.name}</h3>
        <p><Chip tone={definition.status === "active" ? "ok" : definition.status === "paused" ? "due" : "neutral"} size="compact" data-status={definition.status}>{t(`admin.automation.status.${definition.status}`)}</Chip> {t(`automation.defaults.recipe.${definition.recipeKey}`)}</p>
        <div><button className="xus-btn" onClick={() => open("definition", { definition: definition.id })}>{t("automation.defaults.openRecipe")}: {definition.name}</button></div>
      </li>)}</ul>}
  </section>;
}

export function AutomationRoutingRules({ api, session, act, busy, revision }) {
  const { t, lang } = useLang();
  const [state, setState] = useState({ status: "loading", data: null });
  const [draft, setDraft] = useState(EMPTY_RULE);
  const [saveError, setSaveError] = useState("");
  const [reload, setReload] = useState(0);
  const [ruleFailure, setRuleFailure] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [archived, setArchived] = useState({ status: "idle", data: null });
  const [archivedReload, setArchivedReload] = useState(0);
  const [restoreFailure, setRestoreFailure] = useState(null);
  useEffect(() => {
    let current = true;
    if (!api.getRoutingRules) { setState({ status: "unavailable", data: null }); return undefined; }
    setState((previous) => ({ status: previous.data ? "ready" : "loading", data: previous.data }));
    Promise.resolve(api.getRoutingRules(session)).then((result) => {
      if (current) setState(result?.ok ? { status: "ready", data: result.data } : { status: "unavailable", data: null });
    }).catch(() => { if (current) setState({ status: "unavailable", data: null }); });
    return () => { current = false; };
  }, [api, session, revision, reload]);
  const canManage = Boolean(state.data?.canManage);
  const archiveScope = useMemo(
    () => ({ api, session, revision, reload, archivedReload, showArchived, canManage }),
    [api, session, revision, reload, archivedReload, showArchived, canManage],
  );
  const archiveRequests = useRequestGeneration(archiveScope);
  useEffect(() => {
    if (!showArchived || !canManage || !api.listArchivedRoutingRules) return;
    const request = archiveRequests.begin();
    setArchived({ status: "loading", data: null });
    Promise.resolve(api.listArchivedRoutingRules(session)).then((result) => {
      if (!request.isCurrent()) return;
      if (result?.ok) setArchived({ status: "ready", data: result.data });
      else setArchived({ status: "unavailable", data: null });
    }).catch(() => { if (request.isCurrent()) setArchived({ status: "unavailable", data: null }); });
  }, [api, session, showArchived, canManage, archiveRequests]);
  const eventLabel = (kind) => AUTOMATION_TRIGGER_METADATA.find((item) => item.id === kind)?.label[lang] || kind;
  async function writeRule(ruleId, work, notice, { onError = (message) => setRuleFailure({ id: ruleId, message }) } = {}) {
    setRuleFailure(null);
    setRestoreFailure(null);
    const result = await act(work, notice, { onFormError: onError });
    if (result) setReload((value) => value + 1);
  }
  function toggleRule(rule) {
    return writeRule(
      rule.id,
      () => api.saveRoutingRule(session, { id: rule.id, name: rule.name, eventKind: rule.eventKind, routeTo: rule.routeTo, enabled: !rule.enabled, priorities: rule.priorities, chapterId: rule.chapterId, sortOrder: rule.sortOrder }),
      t(rule.enabled ? "automation.routing.disabledNotice" : "automation.routing.enabledNotice"),
    );
  }
  function archiveRule(rule) {
    if (!window.confirm(t("automation.routing.archiveConfirm", { name: rule.name }))) return;
    return writeRule(rule.id, () => api.deleteRoutingRule(session, rule.id), t("automation.routing.archivedNotice"));
  }
  function restoreRule(rule) {
    if (!api.restoreRoutingRule) return undefined;
    return writeRule(
      rule.id,
      () => api.restoreRoutingRule(session, rule.id),
      t("automation.routing.restoredNotice"),
      { onError: (message) => setRestoreFailure({ id: rule.id, message }) },
    );
  }
  function loadMoreArchived() {
    const request = archiveRequests.begin();
    const { nextBefore, nextBeforeId } = archived.data;
    setArchived((previous) => ({ ...previous, status: "more" }));
    Promise.resolve(api.listArchivedRoutingRules(session, { before: nextBefore, beforeId: nextBeforeId })).then((result) => {
      if (!request.isCurrent()) return;
      if (!result?.ok) { setArchived((previous) => ({ status: "unavailable", data: previous.data })); return; }
      setArchived((previous) => ({
        status: "ready",
        data: {
          ...result.data,
          rules: [...(previous.data?.rules ?? []), ...result.data.rules],
        },
      }));
    }).catch(() => { if (request.isCurrent()) setArchived((previous) => ({ status: "unavailable", data: previous.data })); });
  }
  const nextRule = { name: draft.name, eventKind: draft.eventKind, routeTo: draft.routeTo, enabled: true, priorities: PRIORITY_FILTERS[draft.priorityFilter] ?? null };
  const canSaveRule = validRoutingRuleDraft(nextRule);
  const nameIssue = routingRuleNameIssue(nextRule.name.trim());
  const nameReason = nameIssue === "length"
    ? t("automation.routing.nameLength", ROUTING_RULE_NAME_LIMITS)
    : nameIssue === "characters" ? t("automation.routing.nameCharacters") : null;
  async function saveRule(event) {
    event.preventDefault();
    if (!canSaveRule) return;
    setSaveError("");
    const saved = await act(() => api.saveRoutingRule(session, nextRule), t("automation.routing.savedNotice"), { onFormError: setSaveError });
    // Reload only after success; a failed read would hide the refused draft.
    if (saved) {
      setDraft(EMPTY_RULE);
      setReload((value) => value + 1);
    }
  }
  const data = state.data;
  const ruleMeta = (rule) => {
    const filter = priorityFilterKey(rule.priorities);
    return `${eventLabel(rule.eventKind)} · ${t(`automation.routing.target.${rule.routeTo}`)} · ${t(`automation.routing.priority.${filter}`)}${rule.chapterId ? ` · ${t("automation.routing.oneChapter")}` : ""}`;
  };
  return <section className="automation-pages__body" aria-labelledby="automation-routing-title">
    <h2 id="automation-routing-title">{t("automation.routing.title")}</h2>
    <p>{t("automation.routing.intro")}</p>
    {state.status === "loading" && <p className="automation-pages__loading" role="status">{t("automation.pages.loadingRecords")}</p>}
    {state.status === "unavailable" && <SpokenMessage>{t("automation.pages.recordUnavailable")}</SpokenMessage>}
    {data && <>
      {!data.enabled && <p className="automation-pages__disabled-reason" role="status">{t("automation.routing.switchedOff")}</p>}
      {data.rules.length === 0 ? <p>{t("automation.routing.empty")}</p> : <ul className="automation-pages__list">{data.rules.map((rule) => (
        <li key={rule.id}>
          <h3>{rule.name}</h3>
          <p>{ruleMeta(rule)}</p>
          <p>{t(rule.enabled ? "admin.automation.enabled" : "admin.automation.disabled")}{rule.isDefault ? ` · ${t("automation.routing.defaultRule")}` : ""}</p>
          {data.canManage && <div className="xus-btnrow">
            <BusyButton className="xus-btn" pending={busy} onClick={() => void toggleRule(rule)}>{t(rule.enabled ? "automation.routing.disable" : "automation.routing.enable")}: {rule.name}</BusyButton>
            <BusyButton className="xus-btn" pending={busy} onClick={() => void archiveRule(rule)}>{t("automation.routing.archive")}: {rule.name}</BusyButton>
          </div>}
          {data.canManage && ruleFailure?.id === rule.id && <p className="automation-pages__error" role="alert">{ruleFailure.message}</p>}
        </li>
      ))}</ul>}
      {data.canManage && api.listArchivedRoutingRules && <div className="xus-btnrow">
        <button type="button" className="xus-btn" aria-expanded={showArchived} onClick={() => { setRestoreFailure(null); setShowArchived((value) => !value); }}>
          {t(showArchived ? "automation.routing.hideArchived" : "automation.routing.showArchived")}
        </button>
      </div>}
      {data.canManage && showArchived && api.listArchivedRoutingRules && <section aria-labelledby="automation-routing-archived-title">
        <h3 id="automation-routing-archived-title">{t("automation.routing.archivedTitle")}</h3>
        <p>{t("automation.routing.archivedIntro")}</p>
        {archived.status === "loading" && <p className="automation-pages__loading" role="status">{t("automation.pages.loadingRecords")}</p>}
        {archived.status === "unavailable" && <>
          <p className="automation-pages__error" role="alert">{t("automation.routing.archivedUnavailable")}</p>
          <button type="button" className="xus-btn" onClick={() => setArchivedReload((value) => value + 1)}>{t("app.tryAgain")}</button>
        </>}
        {(archived.status === "ready" || archived.status === "more") && (archived.data.rules.length === 0
          ? <p>{t("automation.routing.archivedEmpty")}</p>
          : <>
            <ul className="automation-pages__list">{archived.data.rules.map((rule) => (
              <li key={rule.id}>
                <h4>{rule.name}</h4>
                <p>{ruleMeta(rule)}</p>
                <p>{t("admin.automation.archived")}{rule.isDefault ? ` · ${t("automation.routing.defaultRule")}` : ""}</p>
                <div className="xus-btnrow">
                  <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => void restoreRule(rule)}>{t("automation.routing.restore")}: {rule.name}</BusyButton>
                </div>
                {restoreFailure?.id === rule.id && <p className="automation-pages__error" role="alert">{restoreFailure.message}</p>}
              </li>
            ))}</ul>
            {archived.data?.hasMore && <div className="xus-btnrow">
              <BusyButton type="button" className="xus-btn" pending={busy || archived.status === "more"} onClick={loadMoreArchived}>{t("automation.routing.loadMoreArchived")}</BusyButton>
            </div>}
          </>)}
      </section>}
      {data.canManage ? <form onSubmit={saveRule}>
        <h3>{t("automation.routing.add")}</h3>
        <label className="xus-field">{t("automation.routing.name")}<input className="xus-input" value={draft.name} maxLength={ROUTING_RULE_NAME_LIMITS.max} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <label className="xus-field">{t("automation.routing.event")}<select className="xus-input" value={draft.eventKind} onChange={(event) => setDraft({ ...draft, eventKind: event.target.value })}>{AUTOMATION_ROUTING_EVENT_KINDS.map((kind) => <option key={kind} value={kind}>{eventLabel(kind)}</option>)}</select></label>
        <label className="xus-field">{t("automation.routing.notify")}<select className="xus-input" value={draft.routeTo} onChange={(event) => setDraft({ ...draft, routeTo: event.target.value })}>{AUTOMATION_ROUTING_TARGETS.map((target) => <option key={target} value={target}>{t(`automation.routing.target.${target}`)}</option>)}</select></label>
        <label className="xus-field">{t("automation.routing.priorityFilter")}<select className="xus-input" value={draft.priorityFilter} onChange={(event) => setDraft({ ...draft, priorityFilter: event.target.value })}>{Object.keys(PRIORITY_FILTERS).map((key) => <option key={key} value={key}>{t(`automation.routing.priority.${key}`)}</option>)}</select></label>
        <p>{t("automation.routing.visibilityNote")}</p>
        {saveError && <p className="automation-pages__error" role="alert">{saveError}</p>}
        <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy} disabled={!canSaveRule} disabledReason={nameReason}>{t("automation.routing.save")}</BusyButton>
      </form> : <p role="status">{t("automation.routing.readOnly")}</p>}
    </>}
  </section>;
}
