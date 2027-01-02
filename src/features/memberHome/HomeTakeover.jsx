import { prepareBusyWrite } from "../../lib/busyWrite.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Mail, Megaphone } from "lucide-react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { useViewerTimeZone } from "../../lib/groupTimeZones.js";
import { isFeatureEnabled } from "../../lib/featureSwitches.js";
import { noticeSenderLabel } from "../messaging/systemLabels.js";
import { messageWords } from "../messaging/sharedChart.js";
import {
  HOME_TAKEOVER_RPC,
  HOME_TAKEOVER_SWITCH,
  hideReadTakeoverItems,
  homeTakeoverFromSnapshot,
  homeTakeoverSignature,
  normalizeHomeTakeover,
} from "./takeover.js";
import "./homeTakeover.css";

const EMPTY = Object.freeze({ enabled: false, message: null, broadcast: null });

// REQ-UG-HOME-OVERRIDE-UNREAD-STEWARD-MESSAGE-20261001: the old override
// slot. The newest unread steward message and the newest unread broadcast sit
// above everything else on member Home until the member opens them or marks
// them read; the next unread item then takes the slot.
//
// Live accounts read get_member_home_takeover(), which enforces the
// organization switch on the server. Fixture sessions (SAMPLE/PREVIEW) derive
// the same items from the snapshot they already hold. `transport` is App's
// learningContent wiring: the per-session captured-client factory and session.
export function HomeTakeover({
  data,
  transport = null,
  onOpenConversation,
  onOpenBroadcast,
  onMarkConversationRead,
  onMarkBroadcastRead,
  onShownBroadcastChange = null,
}) {
  const { t } = useLang();
  const switchOn = isFeatureEnabled(data?.organizationConfiguration, HOME_TAKEOVER_SWITCH, true);
  const preview = transport?.preview === true;
  const accessToken = typeof transport?.session?.access_token === "string" ? transport.session.access_token : null;
  const createSessionClient = typeof transport?.createSessionClient === "function" ? transport.createSessionClient : null;
  const signature = homeTakeoverSignature(data);
  const [read, setRead] = useState(null);
  const [dismissed, setDismissed] = useState(() => new Set());
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (preview || !switchOn || !accessToken || !createSessionClient) {
      setRead(null);
      return undefined;
    }
    let active = true;
    const settle = (value, failed) => {
      if (active) setRead({ accessToken, createSessionClient, reloadKey, value, failed });
    };
    void Promise.resolve()
      .then(() => createSessionClient({ access_token: accessToken }).rpc(HOME_TAKEOVER_RPC))
      .then((result) => {
        if (result?.error) {
          // An authoritative refusal leaves the slot empty; other failures
          // offer another read without blocking Home.
          settle(EMPTY, result.error.code !== "42501");
        } else {
          settle(normalizeHomeTakeover(result?.data), false);
        }
      })
      .catch(() => settle(EMPTY, true));
    return () => { active = false; };
  }, [preview, switchOn, accessToken, createSessionClient, signature, reloadKey]);

  const current = !preview && switchOn && accessToken && read?.accessToken === accessToken
    && read.createSessionClient === createSessionClient ? read : null;
  const live = current?.value ?? EMPTY;
  // While the live read is pending, the lead draws the
  // announcement the member snapshot predicts it will show (the same newest
  // unread rule), so the Announcement card can start on the right one and the
  // predicted announcement is on screen, never shown nowhere, even if the
  // read stalls. The steward message still waits for the read.
  const pendingLive = switchOn && !preview && Boolean(accessToken) && Boolean(createSessionClient) && !current;
  const takeover = useMemo(() => {
    if (!switchOn) return EMPTY;
    const source = preview ? homeTakeoverFromSnapshot(data)
      : pendingLive ? { enabled: true, message: null, broadcast: homeTakeoverFromSnapshot(data).broadcast } : live;
    const visible = hideReadTakeoverItems(source, data);
    return {
      enabled: visible.enabled,
      message: visible.message && !dismissed.has(`m:${visible.message.id}`) ? visible.message : null,
      broadcast: visible.broadcast && !dismissed.has(`b:${visible.broadcast.id}`) ? visible.broadcast : null,
    };
  }, [switchOn, preview, pendingLive, data, live, dismissed]);

  // Home's Announcement card shows the newest
  // announcement this lead is not showing, so the lead says which one it
  // shows: none while switched off, while its read has failed, or when every
  // announcement is read or dismissed. It reports in a layout effect, so the
  // card changes in the same commit as the lead, never a frame later.
  const shownBroadcastId = current?.failed ? null : takeover.broadcast?.id ?? null;
  useLayoutEffect(() => {
    if (!onShownBroadcastChange) return undefined;
    onShownBroadcastChange(shownBroadcastId);
    return () => onShownBroadcastChange(null);
  }, [onShownBroadcastChange, shownBroadcastId]);

  if (current?.failed) {
    const pending = current.reloadKey !== reloadKey;
    return <section className="home-takeover" aria-label={t("homeTakeover.region")}>
      <p role="alert">{t("homeTakeover.loadFailed")}</p>
      <BusyButton type="button" className="dialog-secondary" pending={pending} onClick={() => setReloadKey((value) => value + 1)}>
        {t(pending ? "app.tryingAgain" : "app.tryAgain")}
      </BusyButton>
    </section>;
  }
  if (!takeover.message && !takeover.broadcast) return null;

  const markedRead = (key) => {
    setDismissed((current) => new Set(current).add(key));
    setReloadKey((value) => value + 1);
  };

  return (
    <HomeTakeoverRegion
      takeover={takeover}
      onOpenConversation={onOpenConversation}
      onOpenBroadcast={onOpenBroadcast}
      onMarkConversationRead={onMarkConversationRead}
      onMarkBroadcastRead={onMarkBroadcastRead}
      onMarkedRead={markedRead}
    />
  );
}

function HomeTakeoverRegion({ takeover, onOpenConversation, onOpenBroadcast, onMarkConversationRead, onMarkBroadcastRead, onMarkedRead }) {
  const { lang, t } = useLang();
  return (
    <section className="home-takeover" aria-label={t("homeTakeover.region")}>
      {takeover.message ? (
        <TakeoverCard
          kind="message"
          key={`m:${takeover.message.id}`}
          eyebrow={t("homeTakeover.messageEyebrow")}
          title={takeover.message.senderName
            ? t("homeTakeover.messageFrom", { name: takeover.message.senderName })
            : t("homeTakeover.messageFromSteward")}
          body={messageWords(takeover.message.body, t)}
          truncated={takeover.message.truncated}
          at={takeover.message.createdAt}
          openLabel={t("homeTakeover.openConversation")}
          onOpen={onOpenConversation ? () => onOpenConversation(takeover.message.conversationId) : null}
          onMarkRead={onMarkConversationRead ? () => onMarkConversationRead(takeover.message.conversationId) : null}
          onMarkedRead={() => onMarkedRead(`m:${takeover.message.id}`)}
        />
      ) : null}
      {takeover.broadcast ? (
        <TakeoverCard
          kind="broadcast"
          key={`b:${takeover.broadcast.id}`}
          eyebrow={takeover.broadcast.audience === "chapter" ? t("homeTakeover.broadcastEyebrowChapter") : t("homeTakeover.broadcastEyebrow")}
          title={takeover.broadcast.title}
          byline={lang === "en" ? takeover.broadcast.sender : noticeSenderLabel(takeover.broadcast.sender, t)}
          body={takeover.broadcast.body}
          truncated={takeover.broadcast.truncated}
          at={takeover.broadcast.publishedAt}
          openLabel={t("homeTakeover.openBroadcast")}
          onOpen={onOpenBroadcast ? () => onOpenBroadcast(takeover.broadcast.id) : null}
          onMarkRead={onMarkBroadcastRead ? () => onMarkBroadcastRead(takeover.broadcast.id) : null}
          onMarkedRead={() => onMarkedRead(`b:${takeover.broadcast.id}`)}
        />
      ) : null}
    </section>
  );
}

function TakeoverCard({ kind, eyebrow, title, byline = null, body, truncated, at, openLabel, onOpen, onMarkRead, onMarkedRead }) {
  const busyWriteRef = useRef(new Set());
  const { t, lang } = useLang();
  const viewerZone = useViewerTimeZone();
  const titleId = useId();
  const [state, setState] = useState("idle");
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const when = formatGroupMoment(at, lang, viewerZone);
  const Icon = kind === "message" ? Mail : Megaphone;

  async function markRead() {
    return prepareBusyWrite(busyWriteRef, "markRead:145", () => {
      if (!onMarkRead) return;
      return async (releaseBusyWrite) => {
      try {
      setState("busy");
      try {
        await onMarkRead();
        if (!mounted.current) { return; }
        setState("idle");
        onMarkedRead();
      } catch {
        if (mounted.current) setState("failed");
      }

      } finally { releaseBusyWrite(); }
    };
    });
  }

  return (
    <article className={`home-takeover__card home-takeover__card--${kind}`} aria-labelledby={titleId}>
      <header className="home-takeover__head">
        <span className="home-takeover__icon" aria-hidden="true"><Icon size={17} /></span>
        <span className="home-takeover__eyebrow">{eyebrow}</span>
        <span className="home-takeover__when">{when}</span>
      </header>
      <h2 id={titleId} className="home-takeover__title">{title}</h2>
      {byline ? <p className="home-takeover__byline">{byline}</p> : null}
      {body ? <p className="home-takeover__body">{truncated ? `${body.trimEnd()}…` : body}</p> : null}
      <div className="home-takeover__actions">
        {onOpen ? (
          <button type="button" className="home-takeover__open" onClick={onOpen}>{openLabel}</button>
        ) : null}
        {onMarkRead ? (
          <BusyButton type="button" className="home-takeover__read" onClick={markRead} pending={state === "busy"} aria-busy={state === "busy"}>
            {state === "busy" ? t("homeTakeover.marking") : t("homeTakeover.markRead")}
          </BusyButton>
        ) : null}
      </div>
      {state === "failed" ? <p className="home-takeover__error" role="alert">{t("homeTakeover.markFailed")}</p> : null}
    </article>
  );
}
