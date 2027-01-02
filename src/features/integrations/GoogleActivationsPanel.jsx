import { useCallback, useEffect, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import "./integrations.css";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { useGroupTimeZone } from "../../lib/groupTimeZones.js";
import { MemberApiError } from "../../lib/memberApiError.js";
import {
  disconnectOrganizationCalendar,
  loadGoogleActivations,
  saveOrganizationCalendarId,
  startOrganizationCalendarConnection,
} from "./googleActivations.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const CALENDAR_ID_RULE = { max: 255, symbols: "._@#+-" };
const CALENDAR_ID_PATTERN = new RegExp(`^[A-Za-z0-9${CALENDAR_ID_RULE.symbols}]{1,${CALENDAR_ID_RULE.max}}$`);
const CALENDAR_SAVE_REFUSALS = new Map([
  ["22023:Save organization calendar: invalid calendar id", "googleActivations.calendarIdInvalid"],
  ["42501:Save organization calendar: mfa required", "googleActivations.calendarSaveMfa"],
  ["55000:Save organization calendar: organization calendar is not connected", "googleActivations.calendarSaveDisconnected"],
]);

// Honest setup surface for the optional organization calendar activation
// (REQ-UG-ORG-CALENDAR-PUSH-SYNC-20261001). The Google Wallet pass was
// retired with its button.
// Each says exactly what is missing: the operator's credentials, the
// administrator's Connect step, or the organization switch. No control is shown
// that cannot complete.
function callbackNotice() {
  if (typeof window === "undefined") return "";
  const value = new URLSearchParams(window.location.search).get("calendar_push");
  return ["connected", "failed", "unset"].includes(value) ? value : "";
}

export function GoogleActivationsPanel({ client }) {
  const { t, lang } = useLang();
  const organizationTimeZone = useGroupTimeZone();
  const [state, setState] = useState({ status: "loading", data: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [calendarDraft, setCalendarDraft] = useState(null);
  const [calendarFeedback, setCalendarFeedback] = useState("");
  const [notice] = useState(callbackNotice);
  const busyWriteRef = useRef(new Set());

  const refresh = useCallback(async () => {
    try {
      const data = await loadGoogleActivations(client);
      setState({ status: "ready", data });
    } catch (failure) {
      setState({ status: failure?.status === 403 ? "forbidden" : "error", data: null });
    }
  }, [client]);

  useEffect(() => { void refresh(); }, [refresh]);

  // One calendar change at a time: the Connect, Save and Disconnect controls
  // share one busy state, so they share one lock. Every action is async, so
  // none can settle in the same turn it starts.
  function run(action, options) {
    return runBusyWrite(busyWriteRef, "calendar", () => runNow(action, options));
  }

  async function runNow(action, { onError, refreshAfter = true } = {}) {
    setBusy(true);
    setError("");
    setCalendarFeedback("");
    try {
      await action();
      if (refreshAfter) await refresh();
    } catch (failure) {
      if (onError) onError(failure);
      else setError(t("googleActivations.actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  if (state.status === "forbidden") return null;
  const data = state.data;
  const calendar = data?.calendar;
  const connection = calendar?.connection || null;
  const calendarId = calendarDraft ?? connection?.calendarId ?? "primary";
  const saveConfirmed = calendarFeedback === "googleActivations.calendarSaved";
  const invalidCalendarId = calendarFeedback === "googleActivations.calendarIdInvalid";

  function submitCalendar(event) {
    event.preventDefault();
    void run(async () => {
      const submittedId = calendarId.trim();
      if (!CALENDAR_ID_PATTERN.test(submittedId)) {
        setCalendarFeedback("googleActivations.calendarIdInvalid");
        return;
      }
      const saved = await saveOrganizationCalendarId(client, calendarId);
      const confirmedId = saved?.connection?.calendarId;
      if (confirmedId !== submittedId) {
        setCalendarFeedback("googleActivations.calendarSaveUnconfirmed");
        return;
      }
      // The save RPC already returns the updated, redacted status.
      setState((current) => {
        if (current !== state) return current;
        const savedConnection = { ...connection, calendarId: confirmedId };
        return { ...current, data: { ...data, calendar: { ...calendar, connection: savedConnection } } };
      });
      setCalendarDraft((draft) => draft === calendarDraft ? null : draft);
      setCalendarFeedback("googleActivations.calendarSaved");
    }, {
      refreshAfter: false,
      onError: (failure) => {
        const refusal = failure instanceof MemberApiError && CALENDAR_SAVE_REFUSALS.get(`${failure.code}:${failure.message}`);
        setCalendarFeedback(refusal || "googleActivations.calendarSaveUnconfirmed");
      },
    });
  }

  return (
    <article id="integration-google-activations" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
      <header className="xus-cardhead">
        <div className="xus-cardhead__copy">
          <h2 className="xus-cardttl">{t("googleActivations.title")}</h2>
          <p className="xus-cardsub">{t("googleActivations.sub")}</p>
        </div>
      </header>
      <div className="xus-cardbody">
        {notice === "connected" ? <SpokenMessage className="xus-note">{t("googleActivations.calendarConnectedNotice")}</SpokenMessage> : null}
        {notice === "failed" ? <p className="xus-note xus-note--error" role="alert">{t("googleActivations.calendarFailedNotice")}</p> : null}
        {error ? <p className="xus-note xus-note--error" role="alert">{error}</p> : null}
        {state.status === "loading" ? <p className="xus-note" role="status">{t("googleActivations.loading")}</p> : null}
        {state.status === "error" ? (
          <>
            <p className="xus-note xus-note--error" role="alert">{t("googleActivations.loadFailed")}</p>
            <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => void refresh()}>{t("integrations.retry")}</BusyButton>
          </>
        ) : null}
        {/* An organization administrator reads this card. Notes for Union
            Ground's operator ("the operator has not added ...") and the
            repository path of the setup guide are not theirs to act on, so an
            activation that is not set up shows only its title and summary
            under the card's "stays off until it is set up" line
            (BUG-UG-ADMIN-INTEGRATIONS-SHOWS-OPERATOR-NOTES-AND-REPO-PATH-20261106). */}
        {data ? (
          <ul className="integration-rows">
            <li className="xus-erow">
              <div className="xus-emain">
                <strong className="xus-etitle">{t("googleActivations.calendarTitle")}</strong>
                <p className="xus-eline">{t("googleActivations.calendarSummary")}</p>
                {!calendar.configured ? null : !connection ? (
                  <>
                    <p className="xus-eline" role="status">{t("googleActivations.calendarNotConnected")}</p>
                    <BusyButton type="button" className="xus-btn xus-btn--go" pending={busy}
                      onClick={() => run(() => startOrganizationCalendarConnection(client))}>
                      {t("googleActivations.calendarConnect")}
                    </BusyButton>
                  </>
                ) : (
                  <>
                    <p className="xus-eline" role="status">
                      {t(connection.status === "error" ? "googleActivations.calendarError" : "googleActivations.calendarConnected", { account: connection.accountEmail || t("googleActivations.googleAccount") })}
                    </p>
                    {connection.lastErrorCode ? <p className="xus-eline">{t(connection.lastErrorCode === "grant_revoked" ? "googleActivations.calendarReconnect" : "googleActivations.calendarLastError")}</p> : null}
                    {!calendar.enabled ? <p className="xus-eline">{t("googleActivations.calendarSwitchOff")}</p> : null}
                    <small className="xus-meta">
                      {t("googleActivations.calendarScope", { scope: t(calendar.scope === "all_events" ? "googleActivations.scopeAll" : "googleActivations.scopePublic") })}
                      {" · "}{t("googleActivations.calendarCopied", { count: Number(calendar.copiedEvents || 0) })}
                      {Number(calendar.failingEvents || 0) > 0 ? ` · ${t("googleActivations.calendarFailing", { count: Number(calendar.failingEvents) })}` : ""}
                      {connection.lastRunAt ? ` · ${t("googleActivations.calendarLastRun", { date: formatGroupMoment(connection.lastRunAt, lang, organizationTimeZone) })}` : ""}
                    </small>
                    <form className="xus-form" onSubmit={submitCalendar}>
                      <label className="xus-field">
                        {t("googleActivations.calendarId")}
                        <input className="xus-input" value={calendarId} autoComplete="off"
                          aria-describedby="google-activations-calendar-id-hint"
                          aria-invalid={invalidCalendarId || undefined}
                          aria-errormessage={invalidCalendarId ? "google-activations-calendar-save-feedback" : undefined}
                          onChange={(event) => {
                            setCalendarDraft(event.target.value);
                            setCalendarFeedback("");
                          }} />
                      </label>
                      <small className="xus-meta" id="google-activations-calendar-id-hint">
                        {t("googleActivations.calendarIdHint")}{" "}
                        {t("googleActivations.calendarIdFormat", { max: CALENDAR_ID_RULE.max, symbols: [...CALENDAR_ID_RULE.symbols].join(" ") })}
                      </small>
                      <div className="xus-btnrow">
                        <BusyButton type="submit" className="xus-btn" pending={busy}>{t("googleActivations.calendarSave")}</BusyButton>
                        {connection.lastErrorCode === "grant_revoked" ? (
                          <BusyButton type="button" className="xus-btn xus-btn--go" pending={busy}
                            onClick={() => run(() => startOrganizationCalendarConnection(client))}>
                            {t("googleActivations.calendarConnect")}
                          </BusyButton>
                        ) : null}
                        <BusyButton type="button" className="xus-btn xus-btn--destructive" pending={busy}
                          onClick={() => window.confirm(t("googleActivations.calendarDisconnectConfirm")) && run(() => disconnectOrganizationCalendar(client))}>
                          {t("googleActivations.calendarDisconnect")}
                        </BusyButton>
                      </div>
                      {calendarFeedback && (
                        <SpokenMessage id="google-activations-calendar-save-feedback" className={saveConfirmed ? "xus-note" : "xus-note xus-note--error"} urgent={!saveConfirmed}>
                          {t(calendarFeedback)}
                        </SpokenMessage>
                      )}
                    </form>
                  </>
                )}
              </div>
            </li>
          </ul>
        ) : null}
      </div>
    </article>
  );
}
