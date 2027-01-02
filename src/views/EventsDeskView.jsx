import { useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { EventAuthoringCard } from "../components/EventAuthoringCard.jsx";
import { EventCheckinDesk } from "../components/EventCheckinDesk.jsx";
import { PlaneHeader } from "../components/PlaneHeader.jsx";
import { EmptyState } from "../components/Primitives.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { useDesk } from "../lib/useDesk.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "./fern-events-desk.css";
import "./eventsDeskButtons.css";

// UB-EVT-06. Event authoring is a staff TOOL, not a plane: it carries no hat
// and no role of its own, and any of the five staff hats may open it — the same
// shape Tasks has had since 2026-07-27.
//
// It deliberately does NOT reuse loadAdminDesk. That loader also calls the
// roster, audit, MFA and reward-queue RPCs, every one of which is still
// admin-only; a steward opening this desk would take a 42501 on the first of
// them and see an empty screen. loadEventsDesk reads the one RPC the five hats
// are now allowed.
//
// Like the admin desk, a chapter switch fences the tool until the new scope
// commits, and the scope key mounts a fresh desk so no draft, late save or
// event row from the old chapter survives the switch.
export function EventsDeskView({ scope = "", chapterTransition = null, onRetryChapter, ...props }) {
  const { t } = useLang();
  const fernDesk = usesFernLayout(useContext(WorkspaceThemeContext));
  if (chapterTransition) return (
    <div className="screen" data-fern-events-desk={fernDesk ? "" : undefined}>
      <PlaneHeader title={t("eventsDesk.navLabel")} sub={t("eventsDesk.sub")} />
      {chapterTransition === "error" ? <EmptyState>
        <p role="alert">{t("eventsDesk.chapterRefreshFailed")}</p>
        <button type="button" className="xus-btn admin-panel-retry" onClick={onRetryChapter}>{t("app.tryAgain")}</button>
      </EmptyState> : <p className="empty-state" role="status">{t("eventsDesk.loading")}</p>}
    </div>
  );
  return <EventsDesk key={scope} {...props} fernDesk={fernDesk} />;
}

// canCheckIn is true for an account holding Steward, Advisor or Admin,
// the roles scan_event_checkin and get_event_checkin_expected admit.
// The other staff hats that reach this desk see no Check in action.
function EventsDesk({ api, onNotice, chapterName = "", chapterId = null, renderConnectedActions = null, fernDesk, canCheckIn = false }) {
  const { t } = useLang();
  // A save reads the list again. When that read gets no answer, the
  // page, the open form and what is typed in it stay under a notice. An event
  // can be typed before the first read is in, so a first read that fails keeps
  // the form too. Only a refusal closes the desk, until the next good read.
  const { desk, error, lost, refused, load } = useDesk(api);
  // "New event" is rendered into the page header's actions.
  const [actionSlot, setActionSlot] = useState(null);
  const [checkinEventId, setCheckinEventId] = useState(null);
  const eventsRef = useRef(null);
  const returnToEvent = useRef(null);
  const checkinAvailable = canCheckIn && typeof api?.scan === "function" && typeof api?.loadCheckinExpected === "function";
  const refreshDesk = useCallback(() => { void load(); }, [load]);
  // Try again leaves with the notice, so the keyboard goes on from the desk.
  const tryAgain = () => { eventsRef.current?.focus(); refreshDesk(); };
  const checkinEvent = checkinAvailable && checkinEventId ? (desk?.events || []).find((item) => item.id === checkinEventId) ?? null : null;

  useLayoutEffect(() => {
    if (!returnToEvent.current) return;
    const desk = eventsRef.current;
    const opener = [...desk.querySelectorAll(".xus-event-checkin-open")]
      .find((button) => button.closest("[data-automation-source-id]").dataset.automationSourceId === returnToEvent.current);
    (opener ?? desk).focus();
    returnToEvent.current = null;
  }, [checkinEventId]);

  if (checkinEvent) return (
    <div className="screen" data-fern-events-desk={fernDesk ? "" : undefined}>
      <EventCheckinDesk
        event={checkinEvent}
        api={api}
        onBack={() => {
          returnToEvent.current = checkinEventId;
          setCheckinEventId(null);
        }}
        onRefresh={refreshDesk}
      />
    </div>
  );

  return (
    <div ref={eventsRef} tabIndex={-1} className="screen" data-fern-events-desk={fernDesk ? "" : undefined}>
      <PlaneHeader chapterName={fernDesk ? chapterName : null} title={t("eventsDesk.navLabel")} sub={t("eventsDesk.sub")}>
        {!refused && <span ref={setActionSlot} className="events-desk__header-action" />}
      </PlaneHeader>
      {error && <EmptyState>
        <p role="alert">{t(lost ? "toast.loadFailed" : "toast.reloadFailed")}</p>
        <button type="button" className="xus-btn admin-panel-retry" onClick={tryAgain}>{t("app.tryAgain")}</button>
      </EmptyState>}
      {refused && !error && <p className="empty-state" role="status">{t("eventsDesk.loading")}</p>}
      {!refused && (
          <EventAuthoringCard
            events={desk?.events || []}
            api={api}
            onNotice={onNotice}
            reload={load}
            titleKey="eventsDesk.title"
            subKey="eventsDesk.sub"
            emptyKey="eventsDesk.empty"
            chapterName={chapterName}
            chapterId={chapterId}
            showHeading={false}
            headerActionSlot={actionSlot}
            loading={desk === null}
            unread={lost}
            fernDesk={fernDesk}
            renderConnectedActions={renderConnectedActions}
            onOpenCheckin={checkinAvailable ? setCheckinEventId : null}
          />
        )}
    </div>
  );
}
