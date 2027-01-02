import { Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { formatEasternInstant } from "../../lib/easternTime.js"; // fixed-zone: the owner reads this platform-wide operator page in his own zone
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { ACCOUNT_KINDS, KNOWN_METHODS, createSignInAccountsApi, maskedAddress } from "./signInAccounts.js";

// Sign-in accounts: the total, new accounts per day and per week,
// and every account with its created and last sign-in times, its linked
// sign-in methods and whether it is a bot, a test account, a closed account
// (a person's account that is soft-deleted or banned) or a person, for a
// stepped-up platform operator only. Read only: the panel changes no account.
// The address shows as its first letter and domain; the whole address never
// leaves the database. The list is read again on Refresh and whenever the
// page becomes visible.
const PAGE = 25;
// The kind filter offers every kind the read returns, and all of them.
const FILTERS = Object.freeze(["all", ...ACCOUNT_KINDS]);
// The read's marker words, as their translation keys.
const MARKER_KEYS = Object.freeze({ tamarack: "tamarack", "role-play": "rolePlay", assurance: "assurance", "test-address": "testAddress", deleted: "deleted", banned: "banned" });

export function SignInAccountsPanel({ client, api: injectedApi = null }) {
  const { t, lang } = useLang();
  const api = useMemo(() => injectedApi ?? createSignInAccountsApi(client), [client, injectedApi]);
  const [answer, setAnswer] = useState({ state: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const sequence = useRef(0);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    const requestId = ++sequence.current;
    setRefreshing(true);
    try {
      const next = await api.read();
      if (mounted.current && requestId === sequence.current) setAnswer(next);
    } finally {
      if (mounted.current && requestId === sequence.current) setRefreshing(false);
    }
  }, [api]);

  useEffect(() => {
    mounted.current = true;
    void load();
    const onVisible = () => {
      if (globalThis.document?.visibilityState === "visible") void load();
    };
    globalThis.document?.addEventListener("visibilitychange", onVisible);
    return () => {
      mounted.current = false;
      sequence.current += 1;
      globalThis.document?.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  // fixed-zone: a platform-wide operator page belongs to no group; it reads in Eastern time
  const when = (value) => formatEasternInstant(value, lang) ?? value;
  const day = (value) => formatCalendarDay(value, lang, { weekday: "short" }) || value;
  const methodWord = (method) => (KNOWN_METHODS.includes(method) ? t(`operations.signInAccounts.method.${method}`) : method);
  const loaded = answer.state === "ready" || answer.state === "empty";
  const accounts = answer.accounts ?? [];
  const filtered = filter === "all" ? accounts : accounts.filter((row) => row.kind === filter);
  const retry = <BusyButton type="button" className="xus-btn" pending={refreshing} onClick={() => void load()}>{t("operations.signInAccounts.retry")}</BusyButton>;

  return (
    <article id="admin-sign-in-accounts" className="plane-card xus-card role-section-target" tabIndex="-1" data-testid="sign-in-accounts">
      <header className="xus-cardhead">
        <span className="xus-glyph" aria-hidden="true"><Users size={18} /></span>
        <div className="xus-cardhead__copy">
          <h3 className="xus-cardttl">{t("operations.signInAccounts.title")}</h3>
          <p className="xus-cardsub">{t("operations.signInAccounts.sub")}</p>
        </div>
      </header>

      {answer.state === "loading" && <div className="xus-cardbody"><p className="xus-note">{t("operations.signInAccounts.loading")}</p></div>}
      {answer.state === "error" && <div className="xus-cardbody xus-inline"><p className="xus-note" role="alert">{t("operations.signInAccounts.error")}</p>{retry}</div>}
      {answer.state === "refused" && <div className="xus-cardbody xus-inline"><p className="xus-note" role="status">{t("operations.signInAccounts.refused")}</p>{retry}</div>}
      {answer.state === "unavailable" && <div className="xus-cardbody"><p className="xus-note">{t("operations.signInAccounts.unavailable")}</p></div>}

      {loaded && (
        <>
          <div className="xus-cardbody xus-inline">
            <p className="xus-note" data-testid="sign-in-accounts-clock">{t("operations.signInAccounts.asOf", { when: when(answer.now) })}</p>
            <BusyButton type="button" className="xus-btn" pending={refreshing} onClick={() => void load()}>{t("operations.signInAccounts.refresh")}</BusyButton>
          </div>
          <div className="xus-cardbody xus-cardbody--divided">
            <ul className="xus-list" data-testid="sign-in-accounts-totals">
              <li data-total="all"><strong>{t("operations.signInAccounts.totals.all", { count: answer.totals.all })}</strong></li>
              <li data-total="people">{t("operations.signInAccounts.totals.people", { count: answer.totals.people })}</li>
              <li data-total="bots">{t("operations.signInAccounts.totals.bots", { count: answer.totals.bots })}</li>
              <li data-total="tests">{t("operations.signInAccounts.totals.tests", { count: answer.totals.tests })}</li>
              <li data-total="closed">{t("operations.signInAccounts.totals.closed", { count: answer.totals.closed })}</li>
            </ul>
          </div>
          <div className="xus-cardbody xus-cardbody--divided">
            <h4 className="xus-eyebrow">{t("operations.signInAccounts.daysTitle")}</h4>
            <ul className="xus-list" data-testid="sign-in-accounts-days">
              {answer.days.map((row) => (
                <li key={row.start} data-day={row.start}>{t("operations.signInAccounts.periodCount", { when: day(row.start), all: row.all, people: row.people })}</li>
              ))}
            </ul>
            <h4 className="xus-eyebrow">{t("operations.signInAccounts.weeksTitle")}</h4>
            <ul className="xus-list" data-testid="sign-in-accounts-weeks">
              {answer.weeks.map((row) => (
                <li key={row.start} data-week={row.start}>{t("operations.signInAccounts.periodCount", { when: t("operations.signInAccounts.weekOf", { day: day(row.start) }), all: row.all, people: row.people })}</li>
              ))}
            </ul>
          </div>
          <div className="xus-cardbody xus-cardbody--divided">
            <h4 className="xus-eyebrow">{t("operations.signInAccounts.accountsTitle")}</h4>
            {accounts.length < answer.totals.all && (
              <p className="xus-note" data-testid="sign-in-accounts-listed">{t("operations.signInAccounts.listedNote", { listed: accounts.length, all: answer.totals.all })}</p>
            )}
            <label className="xus-field">
              {t("operations.signInAccounts.filterLabel")}
              <select
                className="xus-input"
                data-testid="sign-in-accounts-filter"
                value={filter}
                onChange={(event) => { setFilter(event.target.value); setShown(PAGE); }}
              >
                {FILTERS.map((value) => <option key={value} value={value}>{t(`operations.signInAccounts.filter.${value}`)}</option>)}
              </select>
            </label>
            {answer.state === "empty" && <p className="xus-note">{t("operations.signInAccounts.empty")}</p>}
            {answer.state === "ready" && filtered.length === 0 && <p className="xus-note">{t("operations.signInAccounts.filterEmpty")}</p>}
          </div>
          {filtered.slice(0, shown).map((row) => (
            <div key={row.id} className="xus-arow" data-account-id={row.id} data-account-kind={row.kind}>
              <p className="xus-atext">
                <strong>{maskedAddress(row) ?? t("operations.signInAccounts.noAddress")}</strong>
                {row.you ? <> · {t("operations.signInAccounts.you")}</> : null}
                {" · "}{t(`operations.signInAccounts.kind.${row.kind}`)}
                {row.marker ? <> ({t(`operations.signInAccounts.marker.${MARKER_KEYS[row.marker]}`)})</> : null}
                <br /><small>{t("operations.signInAccounts.created", { when: when(row.createdAt) })}
                  {" · "}{row.lastSignInAt ? t("operations.signInAccounts.lastSignIn", { when: when(row.lastSignInAt) }) : t("operations.signInAccounts.neverSignedIn")}</small>
                <br /><small data-testid="sign-in-accounts-methods">{row.methods.length
                  ? t("operations.signInAccounts.methods", { methods: row.methods.map(methodWord).join(", ") })
                  : t("operations.signInAccounts.noMethods")}</small>
              </p>
            </div>
          ))}
          {filtered.length > shown && (
            <div className="xus-cardbody">
              <button type="button" className="xus-btn xus-show-more" onClick={() => setShown((current) => current + PAGE)}>
                {t("coordinator.showMore", { count: filtered.length - shown })}
              </button>
            </div>
          )}
        </>
      )}
    </article>
  );
}
