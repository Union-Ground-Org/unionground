// The prototype's Campaign page (pages/campaign.js) under the alternate shell
// (REQ-UG-ALT-PORT-MEMBER-PAGES-20261030), drawn on the collective
// actions model CollectiveActionsView loads and with its handlers: join and
// withdraw, edit, export, load more and the create form all run the view's
// own server calls. The day-by-day strip lays the published actions' own
// participation windows over the 30 days around today. The prototype's
// campaign-day counter and campaign demand have no record behind them, so
// they keep their place with an honest empty state.
import { useMemo, useState } from "react";
import { digitalActionParticipationKind } from "../../features/organizationIntelligence/contract.js";
import { StaffAuthoringHint } from "../../components/StaffAuthoringHint.jsx";
import { formatReaderMoment } from "../../lib/i18n/readerMoment.js";
import { dateTimeFormatCore } from "../../lib/i18n/format.js";
import { personZoneFromGroups, useGroupTimeZones, zoneForGroup } from "../../lib/groupTimeZones.js";
import { addDays, groupTimeZone, zoneDay } from "../../lib/zoneTime.js";
import { useLang, useOrganizationTranslator } from "../../lib/LanguageContext.jsx";
import { Icon } from "../icons.jsx";
import { formatNumber } from "../format.js";
import { TakePartHero } from "./TakePartHero.jsx";
import "../../lib/i18n/features/altTakePartStrings.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { ArrivalCount, ChartArrival } from "../../components/ChartArrival.jsx";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const STRIP_DAYS = 30;
// Days before today on the strip; the rest are today and what is coming.
const STRIP_LEAD = 7;
const STATUS_TAG = { published: "ug-t-win", closed: "ug-t-vote", draft: "ug-t-meeting", cancelled: "ug-t-rights" };

// Today is the reader's day; an action opens and closes on the day of the
// chapter or organization it belongs to. Compare calendar days
// inclusively so an action is still listed on the day its window closes.
export function stripDays(actions, now = new Date(), zone = groupTimeZone(), zoneOf = (_action) => zone) {
  const today = zoneDay(now, zone);
  const scheduled = actions.filter((action) => action.status === "published" || action.status === "closed")
    .map((action) => ({ action, from: zoneDay(action.startsAt, zoneOf(action)), to: zoneDay(action.endsAt, zoneOf(action)) }))
    .filter(({ from, to }) => from || to);
  return Array.from({ length: STRIP_DAYS }, (_, index) => {
    const date = addDays(today, index - STRIP_LEAD);
    const running = scheduled.filter(({ from, to }) => (!from || from <= date) && (!to || to >= date));
    return {
      index,
      date: new Date(`${date}T00:00:00Z`), // Carry the civil day for formatting, without shifting it.
      today: index === STRIP_LEAD,
      future: index > STRIP_LEAD,
      running: running.map(({ action }) => action),
      opens: running.filter(({ from }) => from === date).map(({ action }) => action),
      closes: running.filter(({ to }) => to === date).map(({ action }) => action),
    };
  });
}

export function FernActionFigures({ model, windowOf, lang }) {
  const t = useOrganizationTranslator(lang);
  const published = model.actions.filter((action) => action.status === "published");
  const open = published.filter((action) => windowOf(action) === "open");
  const joined = model.actions.filter((action) => action.viewerParticipation).length;
  const reported = published.filter((action) => Number.isFinite(action.participantCount));
  const figures = [
    ["altTakePart.kpi_open", open.length, t("altTakePart.kpi_openSub", { count: formatNumber(published.length, lang) })],
    ["altTakePart.kpi_joined", joined, t("altTakePart.kpi_joinedSub", {
      joined: formatNumber(open.filter((action) => action.viewerParticipation).length, lang),
      open: formatNumber(open.length, lang),
    })],
  ];
  if (reported.length) {
    figures.push(["altTakePart.kpi_reportedJoins", reported.reduce((total, action) => total + action.participantCount, 0),
      t(reported.length === 1 ? "altTakePart.kpi_reportedJoinsOne" : "altTakePart.kpi_peopleSub", { count: formatNumber(reported.length, lang) })]);
  }
  return <>
    {model.hasMore && <p className="fern-action-figure-caption">{t("altTakePart.actionFiguresScope")}</p>}
    <ChartArrival as="dl" name="fern-collective-action-figures" className="fern-action-figures" aria-label={t("altTakePart.campaignFigures")}>
      {figures.map(([key, value, description], index) => <div className="fern-action-figure" key={key}>
        <dt>{t(key)}</dt>
        <dd><b><ArrivalCount value={formatNumber(value, lang)} index={index} /></b><span>{description}</span></dd>
      </div>)}
    </ChartArrival>
  </>;
}

export function CampaignPage({ lang, copy, model, loading, stateMessage, notice, participationNotice, busyKey, onRetry, onToggleJoin, onEdit, onExport, onLoadMore, moreFailed = false, createForm, onOpenHome, windowOf, now = null, fern = false }) {
  const { t } = useLang();
  const pageName = t("nav.collectiveActions");
  const accentStart = pageName.lastIndexOf(" ") + 1;
  const [picked, setPicked] = useState(STRIP_LEAD);
  const ready = model?.state === "ready";
  const unread = !ready && !loading;
  const actions = ready ? model.actions : [];
  const live = actions.filter((action) => action.status === "published");
  const openNow = live.filter((action) => windowOf(action) === "open");
  const joinedOpen = openNow.filter((action) => action.viewerParticipation).length;
  const joinedAll = actions.filter((action) => action.viewerParticipation).length;
  const counted = live.filter((action) => typeof action.participantCount === "number");
  const people = counted.reduce((sum, action) => sum + action.participantCount, 0);
  const zones = useGroupTimeZones()?.zones;
  const zoneOf = (action) => zoneForGroup(zones, { chapterId: action.chapterId });
  const viewerZone = personZoneFromGroups(zones);
  const days = stripDays(actions, now ?? new Date(), viewerZone, zoneOf);
  const day = days[picked];
  const share = openNow.length ? Math.round((100 * joinedOpen) / openNow.length) : 0;
  const kindOf = (kind) => copy.participationKinds[kind] || kind;
  const labels = useMemo(() => {
    // The strip already chose each civil day. Read it as stored in the carrier Date.
    const format = (options) => dateTimeFormatCore(lang, { ...options, timeZone: "UTC" });
    return {
      long: format({ weekday: "long", month: "long", day: "numeric", year: "numeric" }),
      weekday: format({ weekday: "short" }),
      day: format({ day: "numeric" }),
      short: format({ month: "short", day: "numeric" }),
    };
  }, [lang]);
  const boundaryTime = (key, action, instant) => `${t(key)}: ${formatReaderMoment(instant, lang, viewerZone, zoneOf(action))}`;
  const number = (value) => (ready ? formatNumber(value, lang) : "—");

  const kpi = (key, value, sub, extra = null) => (
    <div className="ug-kpi" key={key}>
      <dt><small>{t(`altTakePart.kpi_${key}`)}</small></dt>
      <dd><b className="ug-tnum">{value}</b>{sub ? <span>{sub}</span> : null}{extra}</dd>
    </div>
  );

  const actionCard = (action) => {
    const joined = Boolean(action.viewerParticipation);
    const joinWindow = action.status === "published" ? windowOf(action) : null;
    const strength = typeof action.strengthPercent === "number" ? action.strengthPercent : null;
    return (
      <article className="ug-ta-action" key={action.id} aria-labelledby={`ug-action-${action.id}`}>
        <div className="ug-ta-card-top">
          <span className="ug-ta-who">
            <span className="ug-tag ug-t-action">{copy.kinds[action.kind] || action.kind}</span>
            <span className={`ug-tag ${STATUS_TAG[action.status] ?? "ug-t-bargaining"}`}>{copy[action.status] ?? action.status}</span>
          </span>
        </div>
        <h3 id={`ug-action-${action.id}`}>{action.title}</h3>
        {action.summary ? <p className="ug-ta-muted">{action.summary}</p> : null}
        <div className="ug-ta-turnout-line ug-ta-gap">
          <span>{action.participantCount === null ? <b>{copy.withheld}</b> : <><b className="ug-tnum">{action.participantCount}</b> {copy.strength}</>}</span>
          <span>{action.targetCount} {copy.target}</span>
        </div>
        {strength !== null ? (
          <div className="ug-progress" role="progressbar" aria-label={copy.participation} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, strength)}>
            <i style={{ width: `${Math.min(100, strength)}%` }} />
          </div>
        ) : null}
        {joinWindow === "open" && !joined && action.viewerCanJoin === false ? <p className="ug-ta-muted">{copy.chapterOnlyJoin}</p> : null}
        {joinWindow === "open" && (joined || action.viewerCanJoin !== false) ? (
          <BusyButton
            type="button"
            role="checkbox"
            aria-checked={joined}
            className={`ug-opt ug-ta-join${joined ? " ug-done" : ""}`}
            pending={Boolean(busyKey)}
            onClick={() => onToggleJoin(action)}
          >
            <span className="ug-box"><Icon name="check" /></span>
            <span className="ug-ta-grow">
              <b>{busyKey === `join-${action.id}` ? copy.saving : copy.join}</b>
              <span>{joined ? `${copy.joined} · ${kindOf(action.viewerParticipation)} · ${t("altTakePart.partWithdraw")}` : kindOf(digitalActionParticipationKind(action.kind))}</span>
            </span>
          </BusyButton>
        ) : null}
        {joined && joinWindow !== "open" ? <p className="ug-ta-muted">{copy.joined} · {kindOf(action.viewerParticipation)}</p> : null}
        {joinWindow === "upcoming" ? <p className="ug-ta-muted">{copy.windowOpens.replace("{date}", formatReaderMoment(action.startsAt, lang, viewerZone, zoneOf(action)))}</p> : null}
        {joinWindow === "ended" ? <p className="ug-ta-muted">{copy.windowEnded}</p> : null}
        {action.viewerCanEdit ? <button type="button" className="ug-btn ug-btn-soft ug-btn-xs ug-ta-gap" onClick={() => onEdit(action)}>{copy.edit}</button> : null}
        {model.exportAllowed ? (
          <details className="ug-ta-export">
            <summary>{copy.export}</summary>
            <p className="ug-ta-muted">{copy.exportHint}</p>
            <div className="ug-btn-row">
              <BusyButton type="button" className="ug-link" pending={Boolean(busyKey)} onClick={() => onExport(action)}>{busyKey === `export-${action.id}-all` ? copy.exporting : copy.exportAll}</BusyButton>
            </div>
          </details>
        ) : null}
      </article>
    );
  };

  const dayTitle = (item) => item.opens[0]?.title ?? item.closes[0]?.title ?? "";
  const dayLabel = (item) => [
    `${labels.long.format(item.date)}${item.today ? ` · ${t("altTakePart.today")}` : ""}`,
    item.running.length ? item.running.map((action) => action.title).join(", ") : t("altTakePart.dayNothing"),
  ].join(": ")
    + (item.opens.length ? `, ${t("altTakePart.dayOpens")}` : "")
    + (item.closes.length ? `, ${t("altTakePart.dayCloses")}` : "");

  return (
    <div className="ug-ta-page ug-ta-campaign" data-mi1-surface="collective-actions" data-fern-campaign-workspace={fern ? "" : undefined}>
      <TakePartHero
        crumb={pageName}
        lead={pageName.slice(0, accentStart)}
        accent={pageName.slice(accentStart)}
        lede={t("altTakePart.campaignLede")}
        onOpenHome={onOpenHome}
      />
      <section className="ug-wrap" aria-label={fern ? undefined : t("altTakePart.campaignFigures")}>
        {fern ? ready && <FernActionFigures model={model} windowOf={windowOf} lang={lang} /> : <dl className="ug-kpis ug-ta-kpis">
          {kpi("day", "—", t("altTakePart.kpi_daySub"))}
          {kpi("open", number(openNow.length), ready ? t("altTakePart.kpi_openSub", { count: formatNumber(live.length, lang) }) : "")}
          {kpi("joined", number(joinedAll), ready ? t("altTakePart.kpi_joinedSub", { joined: formatNumber(joinedOpen, lang), open: formatNumber(openNow.length, lang) }) : "",
            ready ? <div className="ug-progress ug-ta-kpi-bar" aria-hidden="true"><i style={{ width: `${share}%` }} /></div> : null)}
          {kpi("people", ready && counted.length ? formatNumber(people, lang) : "—", ready ? (counted.length ? t("altTakePart.kpi_peopleSub", { count: formatNumber(counted.length, lang) }) : t("altTakePart.kpi_peopleNone")) : "")}
        </dl>}
        <div className="ug-panel ug-ta-strip" aria-labelledby="ug-campaign-days">
          <div className="ug-tl-head ug-ta-report-head">
            <h2 id="ug-campaign-days">{t("altTakePart.daysTitle")}</h2>
            <div className="ug-legend">
              <span><i className="ug-ta-dot" style={{ background: "var(--ug-act)" }} />{t("altTakePart.dayOpensLegend")}</span>
              <span><i className="ug-ta-dot" style={{ background: "var(--ug-terra)" }} />{t("altTakePart.dayClosesLegend")}</span>
            </div>
          </div>
          <div className="ug-days30" role="group" aria-label={t("altTakePart.daysTitle")}>
            {days.map((item) => (
              <button
                key={item.index}
                type="button"
                className={`ug-d30${item.today ? " ug-today" : ""}${item.future ? " ug-future" : ""}`}
                aria-pressed={picked === item.index}
                aria-label={dayLabel(item)}
                onClick={() => setPicked(item.index)}
              >
                <small><span className="ug-d30-l">{labels.weekday.format(item.date)} </span>{labels.day.format(item.date)}</small>
                <b>{dayTitle(item)}</b>
                <span className="ug-dd">
                  <span className="ug-pips" aria-hidden="true">
                    {item.opens.length ? <i style={{ background: "var(--ug-act)" }} /> : null}
                    {item.closes.length ? <i style={{ background: "var(--ug-terra)" }} /> : null}
                  </span>
                  <span>{labels.short.format(item.date)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="ug-panel-w ug-ta-day" aria-live="polite">
          <div className="ug-ta-card-top">
            <h3>{labels.long.format(day.date)}{day.today ? ` · ${t("altTakePart.today")}` : ""}</h3>
          </div>
          {day.running.length ? (
            <ul className="ug-list">
              {day.running.map((action) => (
                <li className="ug-li" key={action.id}>
                  <span className="ug-av ug-av-sm ug-ta-av" aria-hidden="true"><Icon name="megaphone" /></span>
                  <span>
                    <b>{action.title}</b>
                    <span>
                      {[
                        day.opens.includes(action) && boundaryTime("altTakePart.dayOpens", action, action.startsAt),
                        day.closes.includes(action) && boundaryTime("altTakePart.dayCloses", action, action.endsAt),
                      ].filter(Boolean).join(" · ") || t("altTakePart.dayRunning")}
                    </span>
                  </span>
                  <span className="ug-tag ug-t-action">{copy.kinds[action.kind] || action.kind}</span>
                </li>
              ))}
            </ul>
          ) : <p className="ug-ta-muted">{t("altTakePart.dayNone")}</p>}
        </div>
      </section>
      <section className="ug-wrap ug-split ug-ta-split" aria-label={t("altTakePart.partTitle")}>
        <div className="ug-panel ug-ta-part">
          <h2>{t("altTakePart.partTitle")}</h2>
          {notice ? <div className="ug-note ug-ta-gap-b" aria-live={unread ? undefined : "polite"} aria-atomic={unread ? undefined : "true"}><Icon name="info" /><span>{notice}</span></div> : null}
          {/* A saved answer and a list that could not be read come together: one line says both. */}
          {notice && unread ? <SpokenMessage className="sr-only">{`${notice} ${stateMessage}`}</SpokenMessage> : null}
          {!ready || loading ? (
            <div className="ug-empty ug-ta-empty" aria-live={notice ? undefined : "polite"} aria-atomic={notice ? undefined : "true"}>
              <b>{stateMessage}</b>
              {!loading ? <button type="button" className="ug-btn ug-btn-soft ug-btn-sm ug-ta-gap" onClick={onRetry}>{copy.retry}</button> : null}
            </div>
          ) : null}
          {ready ? (
            <>
              <p className="ug-ta-panel-lede">{t("altTakePart.partLede")}</p>
              {/* Who may export names, said once above the list;
                  everyone is told who can export the list of who joined,
                  before Join. */}
              {participationNotice}
              {actions.length > 0 && !model.exportAllowed && model.manageAllowed ? <p className="ug-ta-muted">{model.manageScope === "chapter" ? copy.exportOrganizationOnly : copy.exportDenied}</p> : null}
              {actions.length ? <div className="ug-ta-actions">{actions.map(actionCard)}</div> : (
                <>
                  <div className="ug-empty ug-ta-empty"><b>{copy.noActions}</b>{t("altTakePart.partNoneBody")}</div>
                  {!model.manageAllowed ? <div className="ug-legacy"><StaffAuthoringHint item="actions" className="oi-state staff-authoring-hint" buttonClassName="oi-button oi-button--secondary" /></div> : null}
                </>
              )}
              {model.hasMore ? <BusyButton type="button" className="ug-btn ug-btn-soft ug-btn-sm ug-ta-gap" pending={Boolean(busyKey)} onClick={onLoadMore}>{busyKey === "load-more" ? copy.loadingMore : copy.loadMore}</BusyButton> : null}
              {model.hasMore && moreFailed ? <p role="alert">{copy.loadMoreFailed}</p> : null}
              {openNow.length ? (
                <div className="ug-ta-gap">
                  <div className="ug-ta-turnout-line"><span>{t("altTakePart.partProgress", { joined: formatNumber(joinedOpen, lang), open: formatNumber(openNow.length, lang) })}</span><span>{share}%</span></div>
                  <div className="ug-progress" aria-hidden="true"><i style={{ width: `${share}%` }} /></div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
        {!fern && <aside className="ug-panel ug-ta-demand" aria-labelledby="ug-campaign-demand">
          <h3 id="ug-campaign-demand">{t("altTakePart.demandTitle")}</h3>
          <div className="ug-empty ug-ta-empty"><b>{t("altTakePart.statsNotYet")}</b>{t("altTakePart.demandEmpty")}</div>
        </aside>}
      </section>
      {createForm ? <section className="ug-wrap ug-ta-form-wrap"><div className="ug-legacy">{createForm}</div></section> : null}
    </div>
  );
}
