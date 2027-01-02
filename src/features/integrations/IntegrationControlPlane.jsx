import { useEffect, useId, useRef, useState } from "react";
import { useKeptAgain, useKeptForm } from "../../lib/keptDrafts.jsx";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { useGroupTimeZone } from "../../lib/groupTimeZones.js";
import { WEBHOOK_EVENTS } from "./webhooks.js";
import { INTEGRATION_PROVIDER_CATALOG } from "./catalog.js";
import { ScimSetup } from "./ScimSetup.jsx";
import { RoutedTabPages, WorkspaceTabSection, useWorkspace, workspaceHref } from "../../components/WorkspacePages.jsx";
import { WorkspaceStatusState } from "../../components/WorkspaceStatusState.jsx";
import { usePhoneWidth } from "../../lib/usePhoneWidth.js";
import { PageExplainer } from "../pageExplainers/PageExplainer.jsx";
import { BusyButton } from "../../components/BusyControls.jsx";
import { FernOperationsFigures } from "../../components/FernOperationsFigures.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import "./integrations.css";
import { Chip } from "../../components/Chip.jsx";
import { CoordinatorLoadingBody } from "../../components/CoordinatorLoading.jsx";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// A status is a
// toned chip, so a failure no longer looks like a success. Connected, done,
// sent and delivered are green; waiting and running blue; needs attention,
// a sync with warnings and a member's own reply amber; failed, not delivered
// and stopped retrying red; set aside or turned off neutral.
const INTEGRATION_TONES = new Map([["requested", "due"], ["configured", "info"], ["connected", "ok"], ["degraded", "due"]]);
const SYNC_RUN_TONES = new Map([["success", "ok"], ["warning", "due"], ["failed", "danger"]]);
const JOB_TONES = new Map([["queued", "info"], ["running", "info"], ["success", "ok"], ["failed", "danger"], ["dead", "danger"]]);
const PROVIDER_JOB_TONES = new Map([
  ["queued", "info"], ["accepted", "ok"], ["scheduled", "info"], ["sending", "info"], ["sent", "ok"], ["delivered", "ok"], ["read", "ok"],
  ["undelivered", "danger"], ["failed", "danger"], ["suppressed", "due"], ["help", "due"], ["opt_in", "ok"],
]);
function jobTone(job) {
  return (job.providerStatus ? PROVIDER_JOB_TONES.get(job.providerStatus) : JOB_TONES.get(job.status)) ?? "neutral";
}

function Card({ id, title, sub, children }) {
  return (
    <article id={id} className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
      <header className="xus-cardhead">
        <div className="xus-cardhead__copy">
          <h2 className="xus-cardttl">{title}</h2>
          <p className="xus-cardsub">{sub}</p>
        </div>
      </header>
      <div className="xus-cardbody">{children}</div>
    </article>
  );
}

function orToken(t, key, fallback) {
  const label = t(key);
  return label === key ? fallback : label;
}

function statusLabel(t, status) {
  return orToken(t, `integrations.status.${status}`, t("integrations.statusUnavailable"));
}

// The provider catalog carries the English label and setup summary as data.
// The catalogue carries both locales; a provider it does not name falls back to
// the catalog entry, which is what the Spanish table used to do.
function providerLabel(t, row) {
  return orToken(t, `integrations.provider.${row.provider}.label`, row.catalog.label);
}

// A job row names its service, kind and status in words (#10033, B-56 of
// #9529): it used to read "twilio provider_health · queued".
function jobProviderLabel(t, provider) {
  return orToken(t, `integrations.provider.${provider}.label`, INTEGRATION_PROVIDER_CATALOG[provider]?.label || t("integrations.jobServiceUnavailable"));
}

function jobKindLabel(t, kind) {
  return orToken(t, `integrations.jobKind.${kind}`, t("integrations.jobKindUnavailable"));
}

function jobStatusLabel(t, job) {
  const key = job.providerStatus ? `integrations.providerStatus.${job.providerStatus}` : `integrations.jobStatus.${job.status}`;
  return orToken(t, key, t("integrations.statusUnavailable"));
}

function providerSummary(t, row) {
  return orToken(t, `integrations.provider.${row.provider}.summary`, row.catalog.setupSummary);
}

const API_KEY_NAME_MAX_LENGTH = 80;
const SMS_PURPOSES = Object.freeze(["urgent_alert", "policy_notice", "onboarding"]);
const SMS_QUERY_MIN_LENGTH = 2;
const SMS_BODY_MAX_LENGTH = 1600;

const E164_PHONE = /^\+[1-9][0-9]{7,14}$/;

// Keep only the persisted chapter settings the organization still allows, so a
// status change never erases them and never trips the RPC's allowed-key check.
function allowedChapterSettings(row) {
  const settings = row.chapterOverride?.overrideSettings;
  if (!settings || typeof settings !== "object") return {};
  const allowed = row.allowedChapterOverrideKeys || [];
  return Object.fromEntries(Object.entries(settings).filter(([key]) => allowed.includes(key)));
}

// A chapter control is only real when the provider has an override catalog. The
// server keeps `allow_chapter_overrides` false for a provider with no keys, so
// offering the opt-in there is a button that can never change anything.
function offersChapterControls(row) {
  if (row.provider === "scim") return false;
  if (row.allowChapterOverrides) return true;
  return Boolean(row.allowedChapterOverrideKeys?.length || row.catalog?.chapterOverrideKeys?.length);
}

// A webhook delivery's status reads as a word, in the history and on its
// webhook's row: it used to print "failed" or "dead".
function deliveryStatusLabel(t, status) {
  return orToken(t, `integrations.deliveryStatus.${status}`, status);
}

// A delivered row reads green, one that failed or stopped reads amber, and
// one still waiting, sending or skipped reads quiet.
function deliveryChipTone(status) {
  if (status === "ok") return "cwk-chip--live";
  return ["failed", "blocked", "dead"].includes(status) ? "cwk-chip--new" : "cwk-chip--rest";
}

function webhookEventLabel(t, eventName) {
  return orToken(t, `integrations.webhookEvent.${eventName}`, eventName);
}

// Sync-run statuses arrive as the provider tokens the table constrains
// (success / warning / failed). A token this release does not know still has to
// read as a word, never as a bare provider string.
// The control read returns null totals when the backend withholds them (a
// platform organization's results); 0 is a measured zero (#6277).
const CONSTANT_CONTACT_TOTALS = ["memberCount", "activeContactCount", "sendCount", "openCount", "clickCount"];
function constantContactTotalsWithheld(constantContact) {
  return CONSTANT_CONTACT_TOTALS.some((key) => constantContact?.[key] === null);
}

function syncRunStatusLabel(t, status) {
  return orToken(t, `integrations.ccRunStatus.${status}`, t("integrations.ccRunStatus.unknown"));
}

export function IntegrationControlPlane({ store, actor, notice = "", noticeRole = "status", googleActivations = null }) {
  const workspace = useWorkspace();
  const helpLast = usePhoneWidth();
  const { lang, t } = useLang();
  const organizationTimeZone = useGroupTimeZone();
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  // The confirmation line stays mounted (its text changes), is
  // scrolled into view when it is set off screen, and clears on a tab change.
  // Tooling ledger 892: the clear happens during render, so no commit shows the
  // old tab's line and the scroll effect never scrolls to text about to empty.
  const actionNoticeRef = useRef(null);
  const activeTab = workspace?.page?.group === "integrations" ? workspace.page.tab : null;
  const [shownTab, setShownTab] = useState(activeTab);
  if (shownTab !== activeTab) {
    setShownTab(activeTab);
    setActionNotice("");
  }
  useEffect(() => {
    const line = actionNoticeRef.current;
    if (!actionNotice || !line || typeof window === "undefined") return;
    const box = line.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight) line.scrollIntoView?.({ block: "nearest" });
  }, [actionNotice]);
  const [secretOnce, setSecretOnce] = useState(null);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookEvents, setWebhookEvents] = useState([]);
  const [apiKeyName, setApiKeyName] = useState("");
  const [apiKeyNameInvalid, setApiKeyNameInvalid] = useState(false);
  const apiKeyNameNoticeId = useId();
  const [smsMemberId, setSmsMemberId] = useState("");
  const [smsMemberQuery, setSmsMemberQuery] = useState("");
  const [smsMemberResults, setSmsMemberResults] = useState([]);
  const [smsPurpose, setSmsPurpose] = useState("urgent_alert");
  const [smsBody, setSmsBody] = useState("");
  const smsCountId = useId();
  const smsQueryTooShort = smsMemberQuery.trim().length < SMS_QUERY_MIN_LENGTH;
  const [smsIdempotencyKey, setSmsIdempotencyKey] = useState(() => globalThis.crypto.randomUUID());
  const [smsNotice, setSmsNotice] = useState("");
  const [chapterFromNumberDraft, setChapterFromNumberDraft] = useState(null);
  // What is typed here stays over a menu press (lib/keptDrafts.jsx); a key or
  // secret that was issued never does. A text message keeps its send key, so
  // one whose answer was lost is not a second message.
  const keptWebhook = useKeptForm("integration:webhook", {
    read: () => (webhookUrl.trim() ? { webhookUrl, webhookEvents } : null),
    restore: (value) => { setWebhookUrl(value.webhookUrl); setWebhookEvents(value.webhookEvents); },
    label: () => t("leave.webhook"), reset: () => { setWebhookUrl(""); setWebhookEvents([]); },
  });
  const keptKeyName = useKeptForm("integration:api-key", {
    read: () => (apiKeyName.trim() ? apiKeyName : null), restore: setApiKeyName, label: () => t("leave.apiKeyName"), reset: () => setApiKeyName(""),
  });
  const keptSms = useKeptForm("integration:sms", {
    read: () => (smsBody.trim() ? { smsBody, smsPurpose, smsIdempotencyKey, member: smsMemberResults.find((row) => row.userId === smsMemberId) ?? null } : null),
    restore: (value) => {
      setSmsBody(value.smsBody); setSmsPurpose(value.smsPurpose); setSmsIdempotencyKey(value.smsIdempotencyKey);
      if (value.member) { setSmsMemberResults([value.member]); setSmsMemberId(value.member.userId); }
    },
    label: () => t("leave.textMessage"), reset: () => setSmsBody(""),
  });
  const [running, setBusy] = useState(false);
  const busy = running || keptWebhook.saving || keptKeyName.saving || keptSms.saving;
  // Every action here shares one busy state, so they share one synchronous
  // lock: a second activation is refused before React commits busy (#8435).
  const busyWriteRef = useRef(new Set());
  const exclusive = (work) => runBusyWrite(busyWriteRef, "integration", work);
  const [again, setAgain] = useState(0);
  useKeptAgain("integration:", () => setAgain((count) => count + 1));
  const smsMemberIdRef = useRef(smsMemberId);
  const smsMemberResultsRef = useRef(smsMemberResults);
  smsMemberIdRef.current = smsMemberId;
  smsMemberResultsRef.current = smsMemberResults;

  // Every provider timestamp on this screen is an ISO-8601 instant. Route them
  // all through the repository's single locale source so the stamps read in the
  // member's language beside the COPY labels instead of as machine UTC.
  const stamp = (value) => formatGroupMoment(value, lang, organizationTimeZone);

  // Directory sync (SCIM) is on the release calendar: its tab, setup
  // and Providers row show only once public.get_scim_control() answers
  // released, the same way. Try again reads it again too,
  // and a setup write that answers held hides it at once.
  const [scimReleased, setScimReleased] = useState(null);
  const [scimAttempt, setScimAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    Promise.resolve(store.getScimControl?.(actor))
      .then((result) => { if (active) setScimReleased(result?.ok === true && result.data?.released !== false); })
      .catch(() => { if (active) setScimReleased(false); });
    return () => { active = false; };
  }, [actor, store, scimAttempt]);
  const heldTabs = ["sso", ...(scimReleased ? [] : ["scim"])];

  useEffect(() => {
    let active = true;
    Promise.resolve(store.getSnapshot(actor)).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setSnapshot(null);
        setError(result.reason === "unauthorized"
          ? t("integrations.unauthorized")
          : t("integrations.unavailable"));
        return;
      }
      setError("");
      setSnapshot(result.data);
    }).catch(() => {
      if (!active) return;
      setSnapshot(null);
      setError(t("integrations.unavailable"));
    });
    return () => { active = false; };
  }, [actor, lang, store, t, again]);

  async function refresh({ preserveError = false } = {}) {
    const result = await store.getSnapshot(actor);
    if (!result.ok) {
      setSnapshot(null);
      setError(result.reason === "unauthorized"
        ? t("integrations.unauthorized")
        : t("integrations.unavailable"));
      return;
    }
    if (!preserveError) setError("");
    setSnapshot(result.data);
  }

  // #9936: successKey (a key, or a function of the result giving one) is the
  // confirmation shown at the top of the page on every tab; onSuccess runs
  // only when the action succeeded.
  function run(action, successKey = "", onSuccess = null) {
    return exclusive(() => runNow(action, successKey, onSuccess));
  }

  async function runNow(action, successKey = "", onSuccess = null) {
    setBusy(true);
    setError("");
    setActionNotice("");
    try {
      const result = await action();
      const actionFailed = !result?.ok;
      if (actionFailed) setError(publicError(result?.reason, t));
      // The key, not its text: a language change re-renders the confirmation.
      else {
        const key = typeof successKey === "function" ? successKey(result) : successKey;
        if (key) setActionNotice(key);
        onSuccess?.();
      }
      if (result?.signingSecret) setSecretOnce({
        label: t("integrations.signingSecret"),
        value: result.signingSecret.plaintext,
        custody: t("integrations.signingCustody"),
      });
      if (result?.secret) setSecretOnce({
        label: t("integrations.apiKey"),
        value: result.secret.plaintext,
        custody: t("integrations.keyCustody"),
      });
      await refresh({ preserveError: actionFailed });
    } catch {
      setError(t("integrations.changeFailed"));
    } finally {
      setBusy(false);
    }
  }

  function saveChapterFromNumber(event, row) {
    event.preventDefault();
    const fromNumber = (chapterFromNumberDraft ?? row.chapterOverride?.overrideSettings?.fromNumber ?? "").trim();
    if (fromNumber && !E164_PHONE.test(fromNumber)) {
      setError(t("integrations.invalidFromNumber"));
      return;
    }
    const { fromNumber: _previous, ...rest } = allowedChapterSettings(row);
    run(async () => {
      const result = await store.setChapterOverride(actor, {
        provider: row.provider,
        chapterId: actor.chapterId,
        status: "enabled",
        overrideSettings: fromNumber ? { ...rest, fromNumber } : rest,
      });
      if (result?.ok) setChapterFromNumberDraft(null);
      return result;
    });
  }

  function startConstantContact() {
    return exclusive(() => startConstantContactNow());
  }

  async function startConstantContactNow() {
    setBusy(true);
    setError("");
    try {
      const result = await store.beginConstantContactOAuth(actor);
      if (!result?.ok || !result.authorizationUrl) {
        setError(publicError(result?.reason, t));
        return;
      }
      window.location.assign(result.authorizationUrl);
    } catch {
      setError(t("integrations.changeFailed"));
    } finally {
      setBusy(false);
    }
  }

  function loadOlderDeliveries() {
    return exclusive(() => loadOlderDeliveriesNow());
  }

  async function loadOlderDeliveriesNow() {
    if (!snapshot?.deliveryCursor) return;
    setBusy(true);
    setError("");
    try {
      const result = await store.listWebhookDeliveries(actor, snapshot.deliveryCursor);
      if (!result?.ok) {
        setError(publicError(result?.reason, t));
        return;
      }
      const page = result.data || {};
      setSnapshot((current) => ({
        ...(current || {}),
        deliveries: [
          ...(Array.isArray(current?.deliveries) ? current.deliveries : []),
          ...(Array.isArray(page.items)
            ? page.items.filter((item) => !(current?.deliveries || []).some((existing) => existing.id === item.id))
            : []),
        ],
        deliveryCursor: page.nextBeforeCreatedAt && page.nextBeforeId
          ? { beforeCreatedAt: page.nextBeforeCreatedAt, beforeId: page.nextBeforeId }
          : null,
      }));
    } catch {
      setError(t("integrations.olderFailed"));
    } finally {
      setBusy(false);
    }
  }

  function loadOlderJobs() {
    return exclusive(() => loadOlderJobsNow());
  }

  async function loadOlderJobsNow() {
    if (!snapshot?.jobCursor) return;
    setBusy(true);
    setError("");
    try {
      const result = await store.listIntegrationJobs(actor, snapshot.jobCursor);
      if (!result?.ok) {
        setError(publicError(result?.reason, t));
        return;
      }
      const page = result.data || {};
      setSnapshot((current) => ({
        ...(current || {}),
        jobs: [
          ...(Array.isArray(current?.jobs) ? current.jobs : []),
          ...(Array.isArray(page.items)
            ? page.items
              .map((job) => ({ ...job, kind: job.kind || job.jobKind || "unknown" }))
              .filter((item) => !(current?.jobs || []).some((existing) => existing.id === item.id))
            : []),
        ],
        jobCursor: page.nextBeforeCreatedAt && page.nextBeforeId
          ? { beforeCreatedAt: page.nextBeforeCreatedAt, beforeId: page.nextBeforeId }
          : null,
      }));
    } catch {
      setError(t("integrations.olderJobsFailed"));
    } finally {
      setBusy(false);
    }
  }

  function searchSmsRecipients(event) {
    event.preventDefault();
    if (smsQueryTooShort) return;
    return exclusive(searchSmsRecipientsNow);
  }

  async function searchSmsRecipientsNow() {
    setBusy(true);
    setError("");
    try {
      const result = await store.searchSmsRecipients(actor, smsMemberQuery);
      if (!result?.ok) setError(publicError(result?.reason, t));
      else {
        const next = Array.isArray(result.data) ? result.data : [];
        const selectedId = smsMemberIdRef.current;
        const selected = selectedId
          ? smsMemberResultsRef.current.find((member) => member.userId === selectedId)
          : null;
        setSmsMemberResults(
          selected && !next.some((member) => member.userId === selected.userId)
            ? [selected, ...next]
            : next,
        );
      }
    } catch {
      setError(t("integrations.changeFailed"));
    } finally {
      setBusy(false);
    }
  }

  if (!snapshot) {
    return (
      <section aria-label={t("integrations.plane")}>
        {secretOnce ? (
          <Card id="integration-secret-once" title={t("integrations.copyNow")} sub={secretOnce.custody}>
            <p className="xus-note">{secretOnce.label}</p>
            <input readOnly value={secretOnce.value} aria-label={secretOnce.label} onFocus={(event) => event.target.select()} />
            <button type="button" className="xus-btn" onClick={() => setSecretOnce(null)}>{t("integrations.copied")}</button>
          </Card>
        ) : null}
        <Card id="integration-control" title={t("integrations.integrations")} sub={t("integrations.integrationSub")}>
          {/* While it loads the card holds a card-shaped
              placeholder at its final place, not one bare line. */}
          {error ? <SpokenMessage className="xus-note">{error}</SpokenMessage> : <CoordinatorLoadingBody label={t("integrations.loading")} showMetrics={false} />}
          {error ? <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => { setScimAttempt((value) => value + 1); return refresh(); }}>{t("integrations.retry")}</BusyButton> : null}
        </Card>
      </section>
    );
  }

  // The single
  // sign-on and directory sync tabs are explained only once the server says
  // they are released (held means invisible); WorkspacePages leaves them out.
  const heldTab = workspace?.page?.tab;
  const heldTabHelp = heldTab === "scim" && scimReleased === true
    ? <PageExplainer pathname={`/m/integrations/${heldTab}`} hat={workspace?.hat || "member"} view="integrations" allowDeferred /> : null;
  const visibleProviders = snapshot.providers.filter((row) => row.catalog?.setupSurface !== "dues" && (row.provider !== "scim" || scimReleased));
  const runningProviders = visibleProviders.filter((row) => row.effective.enabled).length;
  return (
    <section aria-label={t("integrations.plane")}>
      {!helpLast && heldTabHelp}
      <RoutedTabPages group="integrations" hidden={heldTabs} redirectHidden={scimReleased !== null} labels={{ title: t("integrations.integrations"), providers: t("integrations.providers"), "constant-contact": t("integrations.ccTitle"), jobs: t("integrations.jobs"), sms: t("integrations.smsSend"), webhooks: t("integrations.webhooks"), "api-keys": t("integrations.apiKeys"), scim: t("integrations.scim"), sso: t("integrations.sso") }} />
      {notice ? <SpokenMessage className="xus-note" urgent={noticeRole === "alert"}>{notice}</SpokenMessage> : null}
      {error ? <p className="xus-note xus-note--error" role="alert">{error}</p> : null}
      <SpokenMessage ref={actionNoticeRef} className="xus-note xus-note--live">{actionNotice ? t(actionNotice) : ""}</SpokenMessage>
      {secretOnce ? (
        <Card id="integration-secret-once" title={t("integrations.copyNow")} sub={secretOnce.custody}>
          <p className="xus-note">{secretOnce.label}</p>
          <input readOnly value={secretOnce.value} aria-label={secretOnce.label} onFocus={(event) => event.target.select()} />
          <button type="button" className="xus-btn" onClick={() => setSecretOnce(null)}>{t("integrations.copied")}</button>
        </Card>
      ) : null}

      <WorkspaceTabSection group="integrations" name="providers"><Card
        id="integration-providers"
        title={t("integrations.providers")}
        sub={t("integrations.providersSub")}
      >
        {store.persistenceKind !== "unset" && (
          <FernOperationsFigures name="integrations:providers" figures={[
            { label: t("integrations.effectiveOn"), value: runningProviders },
            { label: t("integrations.effectiveOff"), value: visibleProviders.length - runningProviders },
          ]} />
        )}
        <ul className="integration-rows">
          {visibleProviders.map((row) => (
            <li className="xus-erow" key={row.provider}>
              <div className="xus-etop">
                <div className="xus-emain">
                  <strong className="xus-etitle">{providerLabel(t, row)}</strong>
                  <p className="xus-eline">{providerSummary(t, row)}</p>
                  <small className="xus-meta">{statusLabel(t, row.status)} · {row.effective.enabled ? t("integrations.effectiveOn") : t("integrations.effectiveOff")}</small>
                </div>
                {row.provider === "scim" ? (
                  <a className="xus-btn" href={workspaceHref("/m/integrations/scim")} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); workspace.open("/m/integrations/scim"); }}>{t("integrations.scimOpenSetup")}</a>
                ) : row.status === "unset" ? (
                  <BusyButton
                    type="button"
                    className="xus-btn xus-btn--go"
                    aria-label={`${t("integrations.requestSetup")} ${providerLabel(t, row)}`}
                    pending={busy}
                    onClick={() => run(() => store.requestActivation(actor, { provider: row.provider }), "integrations.done.setupRequested")}
                  >
                    {t("integrations.requestSetup")}
                  </BusyButton>
                ) : (
                  <div className="xus-btnrow">
                    <Chip tone={INTEGRATION_TONES.get(row.status) ?? "neutral"} size="compact" className="xus-chip" data-status={row.status}>{statusLabel(t, row.status)}</Chip>
                    {/* Inventory A1: off, or ask again, without resending credentials or settings. */}
                    {row.status === "disabled" ? (
                      <BusyButton
                        type="button"
                        className="xus-btn"
                        aria-label={`${t("integrations.requestAgain")} ${providerLabel(t, row)}`}
                        pending={busy}
                        onClick={() => run(() => store.setProviderStatus(actor, { provider: row.provider, status: "requested" }), "integrations.done.setupRequestedAgain")}
                      >
                        {t("integrations.requestAgain")}
                      </BusyButton>
                    ) : (
                      <BusyButton
                        type="button"
                        className="xus-btn"
                        aria-label={`${t("integrations.turnOff")} ${providerLabel(t, row)}`}
                        pending={busy}
                        onClick={() => run(() => store.setProviderStatus(actor, { provider: row.provider, status: "disabled" }), "integrations.done.providerDisabled")}
                      >
                        {t("integrations.turnOff")}
                      </BusyButton>
                    )}
                  </div>
                )}
              </div>
              {actor.chapterId && offersChapterControls(row) ? (
                <div className="xus-btnrow" role="group" aria-label={`${providerLabel(t, row)} ${t("integrations.chapterControls")}`}>
                  {!row.allowChapterOverrides ? (
                    <BusyButton
                      type="button"
                      className="xus-btn"
                      pending={busy}
                      onClick={() => run(() => store.configureProvider(actor, {
                        provider: row.provider,
                        allowChapterOverrides: true,
                        allowedChapterOverrideKeys: row.allowedChapterOverrideKeys.length
                          ? row.allowedChapterOverrideKeys
                          : row.catalog.chapterOverrideKeys,
                      }))}
                    >
                      {t("integrations.enableChapter")}
                    </BusyButton>
                  ) : [
                    ["inherit", t("integrations.inherit")],
                    ["enabled", t("integrations.enableHere")],
                    ["disabled", t("integrations.disableHere")],
                  ].map(([status, label]) => (
                    <BusyButton
                      type="button"
                      className="xus-btn"
                      pending={busy} disabled={(row.chapterOverride?.status || "inherit") === status} disabledReason={t("integrations.currentChoice")}
                      key={status}
                      onClick={() => run(() => store.setChapterOverride(actor, {
                        provider: row.provider,
                        chapterId: actor.chapterId,
                        status,
                        overrideSettings: allowedChapterSettings(row),
                      }))}
                    >
                      {label}
                    </BusyButton>
                  )).concat(
                    // Inventory A1: chapter controls could be switched on but never off.
                    <BusyButton
                      type="button"
                      className="xus-btn"
                      key="chapter-controls-off"
                      pending={busy}
                      onClick={() => run(() => store.configureProvider(actor, {
                        provider: row.provider,
                        allowChapterOverrides: false,
                        allowedChapterOverrideKeys: [],
                      }))}
                    >
                      {t("integrations.disableChapter")}
                    </BusyButton>,
                  )}
                </div>
              ) : null}
              {actor.chapterId
                && row.provider === "twilio"
                && row.allowChapterOverrides
                && row.chapterOverride?.status === "enabled"
                && (row.allowedChapterOverrideKeys || []).includes("fromNumber") ? (
                <form className="xus-form" onSubmit={(event) => saveChapterFromNumber(event, row)}>
                  <label className="xus-field">
                    {t("integrations.chapterFromNumber")}
                    <input
                      className="xus-input"
                      type="tel"
                      inputMode="tel"
                      autoComplete="off"
                      aria-describedby="integration-chapter-from-number-hint"
                      value={chapterFromNumberDraft ?? row.chapterOverride.overrideSettings?.fromNumber ?? ""}
                      onChange={(event) => setChapterFromNumberDraft(event.target.value)}
                    />
                  </label>
                  <small className="xus-meta" id="integration-chapter-from-number-hint">{t("integrations.chapterFromNumberHint")}</small>
                  <BusyButton type="submit" className="xus-btn" pending={busy}>{t("integrations.saveChapterFromNumber")}</BusyButton>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      </Card></WorkspaceTabSection>

      {googleActivations ? <WorkspaceTabSection group="integrations" name="providers">{googleActivations}</WorkspaceTabSection> : null}

      <WorkspaceTabSection group="integrations" name="constant-contact"><Card id="integration-constant-contact" title={t("integrations.ccTitle")} sub={t("integrations.ccSub")}>
        {!snapshot.constantContact?.available ? (
          <p className="xus-note" role="status">{t("integrations.ccUnavailable")}</p>
        ) : snapshot.constantContact.connected ? (
          <>
            {/* A null total is withheld by the backend (a platform organization's
                results); only an absent key falls back to zero (#6277). */}
            <div className="xus-erow">
              <div className="xus-emain">
                <strong className="xus-etitle">{snapshot.constantContact.accountLabel || t("integrations.ccConnected")}</strong>
                <p className="xus-eline">
                  {t("integrations.ccLastSync")}: {stamp(snapshot.constantContact.lastSyncAt) || t("integrations.ccNeverSynced")}
                </p>
                {constantContactTotalsWithheld(snapshot.constantContact) ? null : (
                  <small className="xus-meta">
                    {snapshot.constantContact.memberCount || 0} {t("integrations.ccMembers")} · {snapshot.constantContact.activeContactCount || 0} {t("integrations.ccActive")}
                  </small>
                )}
              </div>
              <div className="xus-btnrow">
                <BusyButton type="button" className="xus-btn xus-btn--go" pending={busy} onClick={() => run(() => store.syncConstantContact(actor, { limit: 25 }), (result) => (result?.skipped ? "integrations.done.syncNothing" : "integrations.done.syncFinished"))}>{t("integrations.ccSync")}</BusyButton>
                <BusyButton type="button" className="xus-btn xus-btn--destructive" pending={busy} onClick={() => run(() => store.disconnectConstantContact(actor), "integrations.done.ccDisconnected")}>{t("integrations.ccDisconnect")}</BusyButton>
              </div>
            </div>
            <p className="xus-note">
              {constantContactTotalsWithheld(snapshot.constantContact)
                ? t("integrations.ccTotalsWithheld")
                : <>{snapshot.constantContact.sendCount || 0} {t("integrations.ccSends")} · {snapshot.constantContact.openCount || 0} {t("integrations.ccOpens")} · {snapshot.constantContact.clickCount || 0} {t("integrations.ccClicks")}</>}
            </p>
            <p className="xus-note">{t("integrations.ccAnalyticsLimit")}</p>
          </>
        ) : snapshot.providers.find((row) => row.provider === "constant_contact")?.status === "unset" ? (
          <p className="xus-note">{t("integrations.ccRequestFirst")}</p>
        ) : (
          <BusyButton type="button" className="xus-btn xus-btn--go" pending={busy} onClick={startConstantContact}>{t("integrations.ccConnect")}</BusyButton>
        )}

        <h3 className="xus-etitle">{t("integrations.ccHistory")}</h3>
        {snapshot.constantContact?.syncRuns?.length ? (
          <ol className="integration-rows">
            {snapshot.constantContact.syncRuns.map((runItem) => (
              <li className="xus-row" key={runItem.id}>
                <Chip tone={SYNC_RUN_TONES.get(runItem.status) ?? "neutral"} size="compact" data-status={runItem.status}>{syncRunStatusLabel(t, runItem.status)}</Chip>
                <span>{runItem.processedCount} · {runItem.matchedCount} {t("integrations.ccMembers")} · {stamp(runItem.finishedAt)}</span>
              </li>
            ))}
          </ol>
        ) : <p className="xus-note">{t("integrations.ccNoHistory")}</p>}

        <h3 className="xus-etitle">{t("integrations.ccAnalytics")}</h3>
        {snapshot.constantContact?.analytics?.length ? (
          <ul className="integration-rows">
            {snapshot.constantContact.analytics.map((row) => (
              <li className="xus-row" key={row.memberId}>
                <strong>{row.memberName}</strong>
                <span>{row.sendsCount} {t("integrations.ccSends")} · {row.opensCount} {t("integrations.ccOpens")} · {row.clicksCount} {t("integrations.ccClicks")} · {t("integrations.ccActivity")}: {stamp(row.lastActivityAt) || t("integrations.ccNoActivity")}</span>
              </li>
            ))}
          </ul>
        ) : <p className="xus-note">{t("integrations.ccNoAnalytics")}</p>}
      </Card></WorkspaceTabSection>

      <WorkspaceTabSection group="integrations" name="jobs"><Card id="integration-jobs" title={t("integrations.jobs")} sub={t("integrations.jobsSub")}>
        <p className="xus-note">{t("integrations.queuePermission")}</p>
        {snapshot.jobs.length === 0 ? <p className="xus-note">{t("integrations.noJobs")}</p> : (
          <ul className="integration-rows">
            {snapshot.jobs.map((job) => (
              <li className="xus-row" key={job.id}>
                <strong>{jobProviderLabel(t, job.provider)}</strong>
                <span className="integration-job"> {jobKindLabel(t, job.kind)} · <Chip tone={jobTone(job)} size="compact" data-status={job.providerStatus || job.status}>{jobStatusLabel(t, job)}</Chip></span>
                {job.errorCode ? <small className="xus-meta">{orToken(t, `integrations.jobReason.${job.errorCode}`, t("integrations.jobReason.unavailable"))}</small> : null}
                {job.status === "failed"
                  && ["provider_health", "connection_probe"].includes(job.kind)
                  && Number(job.attemptCount || 0) < 5
                  && snapshot.capabilities?.jobsWrite !== false ? (
                  <BusyButton type="button" className="xus-btn" aria-label={`${t("integrations.retryJob")} ${jobProviderLabel(t, job.provider)} ${jobKindLabel(t, job.kind)}`} pending={busy} onClick={() => run(() => store.retryJob(actor, { jobId: job.id }), "integrations.done.jobRequeued")}>{t("integrations.retryJob")}</BusyButton>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {snapshot.jobCursor ? <BusyButton type="button" className="xus-btn" pending={busy} onClick={loadOlderJobs}>{t("integrations.loadOlderJobs")}</BusyButton> : null}
        {snapshot.capabilities?.jobsWrite !== false ? <div className="xus-btnrow">
          <BusyButton
            type="button"
            className="xus-btn"
            pending={busy}
            onClick={() => run(() => store.enqueueJob(actor, { provider: "twilio", kind: "provider_health" }), "integrations.readinessQueued")}
          >
            {t("integrations.queueCheck")}
          </BusyButton>
          <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => run(() => store.runNextJob(actor), "integrations.done.nextJobProcessed")}>{t("integrations.runNext")}</BusyButton>
        </div> : <p className="xus-note">{t("integrations.workerOnly")}</p>}
      </Card></WorkspaceTabSection>

      {snapshot.providers.some((row) => row.provider === "twilio" && row.status === "connected" && row.effective.enabled) ? (
        <WorkspaceTabSection group="integrations" name="sms"><Card id="integration-sms-send" title={t("integrations.smsSend")} sub={t("integrations.smsSendSub")}>
          {smsNotice ? <SpokenMessage className="xus-note">{smsNotice}</SpokenMessage> : null}
          <div className="xus-form">
          <form className="xus-form" onSubmit={searchSmsRecipients}>
            <label className="xus-field">{t("integrations.memberSearch")}<input className="xus-input" type="search" minLength={SMS_QUERY_MIN_LENGTH} value={smsMemberQuery} onChange={(event) => setSmsMemberQuery(event.target.value)} autoComplete="off" /></label>
            <BusyButton type="submit" className="xus-btn" pending={busy} disabled={smsQueryTooShort}
              disabledReason={t("integrations.smsSearchMinimum", { min: SMS_QUERY_MIN_LENGTH })}>{t("integrations.searchMembers")}</BusyButton>
          </form>
          <form className="xus-form" onSubmit={(event) => {
            event.preventDefault();
            if (keptSms.saving) return;
            exclusive(() => {
              setBusy(true);
              setError("");
              setSmsNotice("");
              return Promise.resolve(keptSms.save(() => store.sendSms(actor, {
                memberId: smsMemberId.trim(),
                purpose: smsPurpose,
                body: smsBody.trim(),
                idempotencyKey: smsIdempotencyKey,
              }))).then(async (result) => {
                if (!result?.ok) setError(publicError(result?.reason, t));
                else {
                  keptSms.forget();
                  // Text typed while it was sent stays, with the key it got.
                  setSmsBody((now) => (now === smsBody ? "" : now));
                  setSmsIdempotencyKey((now) => (now === smsIdempotencyKey ? globalThis.crypto.randomUUID() : now));
                  setSmsNotice(t("integrations.messageQueued"));
                }
                await refresh({ preserveError: !result?.ok });
              }).catch(() => setError(t("integrations.changeFailed"))).finally(() => setBusy(false));
            });
          }}>
            <label className="xus-field">{t("integrations.chooseMember")}<select className="xus-input" required value={smsMemberId} onChange={(event) => { setSmsMemberId(event.target.value); setSmsIdempotencyKey(globalThis.crypto.randomUUID()); }}><option value="">{smsMemberResults.length ? t("integrations.chooseMember") : t("integrations.noMembers")}</option>{smsMemberResults.map((member) => <option value={member.userId} key={member.userId}>{member.fullName} · ••••{member.phoneLast4}</option>)}</select></label>
            <label className="xus-field">{t("integrations.purpose")}<select className="xus-input" value={smsPurpose} onChange={(event) => { setSmsPurpose(event.target.value); setSmsIdempotencyKey(globalThis.crypto.randomUUID()); }}>{SMS_PURPOSES.map((value) => <option value={value} key={value}>{t(`integrations.smsPurpose.${value}`)}</option>)}</select></label>
            <label className="xus-field">{t("integrations.message")}<textarea className="xus-input xus-input--area" required maxLength={SMS_BODY_MAX_LENGTH} aria-describedby={smsCountId} value={smsBody} onChange={(event) => { setSmsBody(event.target.value); setSmsIdempotencyKey(globalThis.crypto.randomUUID()); }} /></label>
            <p id={smsCountId} className="xus-note">{t("integrations.smsCharacterCount", {
              count: smsBody.length.toLocaleString(lang),
              limit: SMS_BODY_MAX_LENGTH.toLocaleString(lang),
            })}</p>
            <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy}>{t("integrations.sendMessage")}</BusyButton>
          </form>
          </div>
        </Card></WorkspaceTabSection>
      ) : workspace ? <WorkspaceTabSection group="integrations" name="sms">
        {/* The shared state block, not one sentence
            and a link: what is missing, why, and where to connect it. */}
        <WorkspaceStatusState
          title={t("integrations.smsUnavailableTitle")}
          body={t("integrations.smsUnavailableSub")}
          links={[{ label: t("integrations.providers"), path: "/m/integrations/providers" }]}
        />
      </WorkspaceTabSection> : null}

      <WorkspaceTabSection group="integrations" name="webhooks"><Card id="integration-webhooks" title={t("integrations.webhooks")} sub={t("integrations.webhooksSub")}>
        {snapshot.webhooks.length === 0 ? <p className="xus-note">{t("integrations.noWebhooks")}</p> : (
          <ul className="integration-rows">
            {snapshot.webhooks.map((hook) => (
              <li className="xus-erow" key={hook.id}>
                <div className="xus-emain">
                  <strong className="xus-etitle">{hook.url}</strong>
                  <p className="xus-eline">{hook.events.map((eventName) => webhookEventLabel(t, eventName)).join(", ")}</p>
                  <small className="xus-meta">{hook.active ? t("integrations.active") : t("integrations.paused")}{hook.lastDeliveryStatus ? ` · ${t("integrations.last")} ${deliveryStatusLabel(t, hook.lastDeliveryStatus)}${stamp(hook.lastDeliveryAt) ? ` · ${stamp(hook.lastDeliveryAt)}` : ""}` : ""}</small>
                </div>
                <div className="xus-btnrow">
                  <BusyButton
                    type="button"
                    className="xus-btn"
                    aria-label={`${hook.active ? t("integrations.pause") : t("integrations.resume")} ${hook.url}`}
                    pending={busy}
                    onClick={() => run(
                      () => store.toggleWebhook(actor, { webhookId: hook.id, active: !hook.active }),
                      hook.active ? "integrations.done.endpointPaused" : "integrations.done.endpointResumed",
                    )}
                  >
                    {hook.active ? t("integrations.pause") : t("integrations.resume")}
                  </BusyButton>
                  {snapshot.capabilities?.webhookDelivery !== false ? (
                    <BusyButton type="button" className="xus-btn" aria-label={`${t("integrations.sendTest")} ${hook.url}`} pending={busy} onClick={() => run(() => store.enqueueWebhookDelivery(actor, { webhookId: hook.id, eventName: hook.events[0] }), "integrations.done.testQueued")}>
                      {t("integrations.sendTest")}
                    </BusyButton>
                  ) : null}
                  {snapshot.capabilities?.webhookSecretRotation !== false ? (
                    <BusyButton type="button" className="xus-btn" aria-label={`${t("integrations.rotateWebhookSecret")} ${hook.url}`} pending={busy} onClick={() => run(() => store.rotateWebhookSecret(actor, { webhookId: hook.id }))}>
                      {t("integrations.rotateWebhookSecret")}
                    </BusyButton>
                  ) : null}
                  <BusyButton type="button" className="xus-btn xus-btn--destructive" aria-label={`${t("integrations.remove")} ${hook.url}`} pending={busy} onClick={() => run(() => store.deleteWebhook(actor, { webhookId: hook.id }), "integrations.done.endpointRemoved")}>{t("integrations.remove")}</BusyButton>
                </div>
              </li>
            ))}
          </ul>
        )}
        {snapshot.deliveries.length > 0 ? (
          <>
            {/* The delivery history is a table with
                its time, a status chip and attempts, capped so it scrolls in place. */}
            <div className="integration-history" role="region" tabIndex={0} aria-label={t("integrations.history")}>
              <table className="integration-history__table">
                <thead><tr>
                  <th scope="col">{t("integrations.historyWhen")}</th>
                  <th scope="col">{t("integrations.historyEvent")}</th>
                  <th scope="col">{t("integrations.historyResult")}</th>
                  <th scope="col" className="integration-history__num">{t("integrations.historyAttempts")}</th>
                  <th scope="col">{t("integrations.historyDestination")}</th>
                </tr></thead>
                <tbody>
                  {snapshot.deliveries.map((delivery) => (
                    <tr key={delivery.id}>
                      <td>{stamp(delivery.createdAt) || t("integrations.historyNoTime")}</td>
                      <td>{webhookEventLabel(t, delivery.eventName)}</td>
                      <td><span className={`cwk-chip integration-history__chip ${deliveryChipTone(delivery.status)}`}>{deliveryStatusLabel(t, delivery.status)}</span></td>
                      <td className="integration-history__num">{Number.isInteger(delivery.attemptCount) ? delivery.attemptCount : t("integrations.historyNoAttempts")}</td>
                      <td>{delivery.destinationHost}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {snapshot.deliveryCursor ? (
              <BusyButton type="button" className="xus-btn" pending={busy} onClick={loadOlderDeliveries}>{t("integrations.loadOlder")}</BusyButton>
            ) : null}
          </>
        ) : null}
        <form className="xus-form" onSubmit={(event) => {
          event.preventDefault();
          // Clear each field only if it still holds what was sent.
          const sentUrl = webhookUrl;
          const sentEvents = webhookEvents;
          if (keptWebhook.saving) return;
          run(async () => {
            const result = await keptWebhook.save(() => store.createWebhook(actor, { url: sentUrl, events: sentEvents }));
            if (result?.ok) keptWebhook.forget((value) => value.webhookUrl === sentUrl);
            return result;
          }, "integrations.done.endpointAdded", () => {
            setWebhookUrl((current) => (current === sentUrl ? "" : current));
            setWebhookEvents((current) => (current.length === sentEvents.length && current.every((name) => sentEvents.includes(name)) ? [] : current));
          });
        }}>
          <label className="setin-quiet-wide">
            {t("integrations.endpoint")}
            <input value={webhookUrl} onChange={(event) => setWebhookUrl(event.target.value)} placeholder="https://hooks.example.com/union-ground" />
          </label>
          <fieldset>
            <legend>{t("integrations.events")}</legend>
            {WEBHOOK_EVENTS.map((eventName) => (
              <label key={eventName}>
                <input
                  type="checkbox"
                  checked={webhookEvents.includes(eventName)}
                  onChange={(event) => {
                    setWebhookEvents((current) => event.target.checked
                      ? [...current, eventName]
                      : current.filter((item) => item !== eventName));
                  }}
                />
                {webhookEventLabel(t, eventName)}
              </label>
            ))}
          </fieldset>
          <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy}>{t("integrations.addWebhook")}</BusyButton>
        </form>
      </Card></WorkspaceTabSection>

      <WorkspaceTabSection group="integrations" name="api-keys"><Card id="integration-api-keys" title={t("integrations.apiKeys")} sub={t("integrations.apiKeysSub")}>
        {snapshot.apiKeys.length === 0 ? <p className="xus-note">{t("integrations.noApiKeys")}</p> : (
          <ul className="integration-rows">
            {snapshot.apiKeys.map((key) => (
              <li className="xus-row" key={key.id}>
                <strong>{key.name}</strong>
                <span> {key.keyPrefix}{key.revokedAt ? ` · ${t("integrations.revoked")}` : ""}</span>
                {!key.revokedAt ? (
                  <>
                    {snapshot.capabilities?.apiKeyRotation !== false ? (
                      <BusyButton type="button" className="xus-btn" aria-label={`${t("integrations.rotate")} ${key.name}`} pending={busy} onClick={() => run(() => store.rotateApiKey(actor, { keyId: key.id }))}>{t("integrations.rotate")}</BusyButton>
                    ) : null}
                    <BusyButton type="button" className="xus-btn xus-btn--destructive" aria-label={`${t("integrations.revoke")} ${key.name}`} pending={busy} onClick={() => run(() => store.revokeApiKey(actor, { keyId: key.id }), "integrations.done.apiKeyRevoked")}>{t("integrations.revoke")}</BusyButton>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <form className="xus-form" noValidate onSubmit={(event) => {
          event.preventDefault();
          const nameLength = apiKeyName.trim().length;
          if (nameLength === 0 || nameLength > API_KEY_NAME_MAX_LENGTH) {
            setApiKeyNameInvalid(true);
            event.currentTarget.elements.namedItem("apiKeyName").focus();
            return;
          }
          if (keptKeyName.saving) return;
          run(async () => {
            const result = await keptKeyName.save(() => store.issueApiKey(actor, { name: apiKeyName }));
            if (result?.ok) keptKeyName.forget((value) => value === apiKeyName);
            return result;
          });
        }}>
          <label className="setin-quiet-wide">
            {t("integrations.keyName")}
            <input
              name="apiKeyName"
              required
              maxLength={API_KEY_NAME_MAX_LENGTH}
              value={apiKeyName}
              onChange={(event) => { setApiKeyName(event.target.value); setApiKeyNameInvalid(false); }}
              placeholder={t("integrations.keyPlaceholder")}
              aria-invalid={apiKeyNameInvalid || undefined}
              aria-describedby={apiKeyNameNoticeId}
            />
          </label>
          <p
            key={apiKeyNameInvalid ? "error" : "hint"}
            id={apiKeyNameNoticeId}
            className={apiKeyNameInvalid ? "xus-note xus-note--error" : "xus-note"}
            role={apiKeyNameInvalid ? "alert" : undefined}
          >{t("integrations.keyNameRule", { max: API_KEY_NAME_MAX_LENGTH })}</p>
          <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy}>{t("integrations.issueKey")}</BusyButton>
        </form>
      </Card></WorkspaceTabSection>

      {scimReleased ? <WorkspaceTabSection group="integrations" name="scim"><Card id="integration-scim" title={t("integrations.scim")} sub={t("integrations.scimPublicMessage")}>
        <ScimSetup store={store} actor={actor} onHeld={() => setScimReleased(false)} />
      </Card></WorkspaceTabSection> : null}

      {/* No single sign-on section: SSO sign-in is left out of Union Ground. */}
      {helpLast && heldTabHelp}
    </section>
  );
}

function publicError(reason, t) {
  switch (reason) {
    case "readiness_setup_required":
      return t("integrations.readinessSetupRequired");
    case "mfa_required":
      return t("integrations.error.mfa");
    case "unauthorized":
      return t("integrations.error.unauthorized");
    case "cross_organization_denied":
      return t("integrations.error.cross");
    case "https_required":
    case "invalid_url":
    case "port_forbidden":
    case "host_required":
    case "encoded_host_forbidden":
    case "private_or_metadata_ip":
    case "blocked_host":
    case "blocked_suffix":
    case "credentials_forbidden":
    case "invalid_ip":
      return t("integrations.error.webhook");
    case "scim_setup_on_scim_tab":
      return t("integrations.error.scim");
    case "events_required":
    case "unknown_events":
      return t("integrations.error.events");
    case "activation_unset":
    case "provider_not_connected":
      return t("integrations.ccRequestFirst");
    default:
      return t("integrations.changeFailed");
  }
}
