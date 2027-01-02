import { ArrowUpRight, ChevronDown, Search } from "lucide-react";
import { useContext, useEffect, useId, useMemo, useState } from "react";
import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import { EmptyState } from "../components/Primitives.jsx";
import { useAccessibleKnowledgeArticles } from "../features/knowledge/useAccessibleKnowledgeArticles.js";
import { formatCalendarDay } from "../lib/i18n/zonedDates.js";
import { SEARCH_PAGE_FIELD_ID } from "../lib/commandPalette.js";
import { searchWordRank } from "../lib/featureSearchWords.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { browseEntries, browseKinds, buildSearchIndex, memberOpenableCaseEntries, mergeServerCaseEntries, searchEntries } from "../lib/searchIndex.js";
import { notificationBody, notificationPresentation } from "../lib/notificationBody.js";
import { formatCount } from "../lib/formatCount.js";
import { useMemberCaseSearch } from "../features/cases/useMemberCaseSearch.js";
import { CASE_SEARCH_MAX_LIMIT } from "../features/cases/caseSearchApi.js";
import { deadlineLabel, getChapterLeadership, getMemberOrganizationStructure } from "../lib/memberApi.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { groupTimeZone, zoneDay } from "../lib/zoneTime.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "./fern-search.css";

// The Search page draws notices, so their wording comes with its chunk.
const SEARCH_NOTICES = { notificationBody, notificationPresentation };

// Member search (PR8, gap J). The index starts with the data snapshot already
// in memory, then a live session replaces the boot-time 100-article window
// with a complete one-statement knowledge snapshot. Non-knowledge results and
// the initial knowledge window remain instant and available offline.
// Every result is a jump: the parent lands the member on the item itself
// (conversation open, case dialog up, lesson selected) via onOpenResult.
// Knowledge-base articles are the exception — their whole body is right here,
// so they expand in place instead of navigating anywhere.
// Search is an app-only surface — the prototype has no page for it — so the
// header is deliberately the quietest in-page form the app already uses
// (eyebrow + h1). The avatar/bell that used to ride along in ScreenHeader now
// live once, in the shell's global mobile top bar.
// A server snippet arrives as marked segments (public.search_member_cases wraps
// each match in sentinels, never in HTML), so the highlight is React nodes and
// the string never reaches dangerouslySetInnerHTML. Local excerpts use the same
// segments, and title-only matches mark the title.
function renderSnippet(item, title = false) {
  const segments = title ? item.titleSegments : item.snippetSegments;
  if (!segments?.length) return title ? item.title : item.snippet;
  return segments.map((segment, index) => (
    segment.highlight
      ? <mark key={`${item.id}-${index}`}>{segment.text}</mark>
      : segment.text
  ));
}

function eventForSearch(event, lang, now) {
  const timeZone = groupTimeZone(event);
  const day = event.eventDate || zoneDay(event.startsAt, timeZone);
  if (!day || day.slice(0, 4) === zoneDay(now, timeZone).slice(0, 4)) return event;
  const dateLabel = formatCalendarDay(day, lang, { weekday: "short" });
  return dateLabel ? { ...event, dateLabel } : event;
}

export function SearchView({ data, onOpenResult, onAskCompass, knowledgeClient = null, caseSearchClient = null, organizationStructureClient = knowledgeClient, chapterLeadershipClient = null, memberRequestsAvailable = false, dues = true }) {
  const { t, lang } = useLang();
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const hintId = useId();
  const browseId = useId();
  // The kind an empty search is browsing; typing a query replaces it.
  const [browseType, setBrowseType] = useState(null);
  const [query, setQuery] = useDeviceParityState("search.query", "");
  const [openArticle, setOpenArticle] = useDeviceParityState("search.openArticle", null);
  const knowledgeScope = `${data.member?.id || ""}:${data.member?.organizationId || ""}:${data.member?.chapterId || ""}`;
  const [people, setPeople] = useState(null);
  // A failed people request retries on the member's next query edit, so one
  // transient error does not hide officers for the rest of the visit.
  const [peopleAttempt, setPeopleAttempt] = useState(0);
  const loadPeople = Boolean(organizationStructureClient && data.member?.id && data.member?.organizationId);
  useEffect(() => {
    if (!loadPeople) return undefined;
    let current = true;
    withLoadDeadline(getMemberOrganizationStructure(organizationStructureClient)).then(
      (structure) => { if (current) setPeople({ client: organizationStructureClient, scope: knowledgeScope, structure, phase: "ready" }); },
      () => { if (current) setPeople({ client: organizationStructureClient, scope: knowledgeScope, structure: null, phase: "error" }); },
    );
    return () => { current = false; };
  }, [organizationStructureClient, knowledgeScope, loadPeople, peopleAttempt]);
  // REQ-UG-WHO-RUNS-THIS-CHAPTER-AND-ONE-WORD-FOR-STAFF-20261006:
  // the chapter's officers and administrators are people results too. The
  // roster loads on its own: until it arrives, or if it fails, the other people
  // results stand unchanged.
  const [leadership, setLeadership] = useState(null);
  const loadLeadership = Boolean(chapterLeadershipClient && data.member?.id && data.member?.chapterId);
  useEffect(() => {
    if (!loadLeadership) return undefined;
    let current = true;
    withLoadDeadline(getChapterLeadership(chapterLeadershipClient)).then(
      (roster) => { if (current) setLeadership({ client: chapterLeadershipClient, scope: knowledgeScope, roster }); },
      () => { if (current) setLeadership({ client: chapterLeadershipClient, scope: knowledgeScope, roster: null }); },
    );
    return () => { current = false; };
  }, [chapterLeadershipClient, knowledgeScope, loadLeadership]);
  const currentPeople = loadPeople && people?.client === organizationStructureClient && people.scope === knowledgeScope ? people : null;
  const peoplePhase = loadPeople ? currentPeople?.phase || "loading" : "idle";
  const memberOrgStructure = loadPeople ? currentPeople?.structure ?? data.memberOrgStructure ?? null : data.memberOrgStructure;
  const chapterLeadership = loadLeadership && leadership?.client === chapterLeadershipClient && leadership.scope === knowledgeScope
    ? leadership.roster
    : data.chapterLeadership ?? null;
  const { articles: knowledgeArticles, phase: knowledgePhase, retry: retryKnowledge } = useAccessibleKnowledgeArticles({
    client: knowledgeClient,
    fallbackArticles: data.kbArticles,
    publishedOnly: true,
    scopeKey: knowledgeScope,
  });
  const searchableData = useMemo(
    () => {
      const now = Date.now();
      const events = data.events?.map((event) => eventForSearch(event, lang, now));
      return { ...data, events, kbArticles: knowledgeArticles, memberOrgStructure, chapterLeadership };
    },
    [data, lang, knowledgeArticles, memberOrgStructure, chapterLeadership],
  );
  // t resolves the static form-template titles, so the index follows the
  // member's language (DB templates arrive pre-resolved by loadMemberApp).
  const index = useMemo(() => buildSearchIndex(searchableData, t, { memberRequests: memberRequestsAvailable, dues, lang, notices: SEARCH_NOTICES }), [searchableData, t, memberRequestsAvailable, dues, lang]);
  const trimmed = query.trim();
  // Postgres matches stems the local substring scan cannot, so server rows
  // replace their local twin. The RPC also returns a steward's caseload and a
  // coordinator's queue, which this member page cannot open, so only the
  // member's own cases are kept. The local index still answers first and
  // still answers offline.
  const { entries: serverCases, phase: casePhase } = useMemberCaseSearch({
    client: caseSearchClient,
    query: trimmed,
    limit: CASE_SEARCH_MAX_LIMIT,
    formatDeadline: (value) => deadlineLabel(value, lang),
    t,
  });
  const openableCases = useMemo(() => memberOpenableCaseEntries(serverCases, data.cases), [serverCases, data.cases]);
  const searchIndex = useMemo(() => mergeServerCaseEntries(index, openableCases), [index, openableCases]);
  const groups = useMemo(() => searchEntries(searchIndex, query, { highlightLocal: true, pageWordRank: searchWordRank }), [searchIndex, query]);
  // An empty search offers the kinds the member has, each with its count, and
  // lists one kind on request: real entries only, no
  // remembered searches, so nothing is stored.
  const kinds = useMemo(() => (trimmed ? [] : browseKinds(searchIndex)), [trimmed, searchIndex]);
  const browsed = useMemo(
    () => (!trimmed && browseType && kinds.some((kind) => kind.type === browseType) ? browseEntries(searchIndex, browseType) : null),
    [trimmed, browseType, kinds, searchIndex],
  );
  const shownGroups = trimmed ? groups : browsed ? [browsed] : [];

  const kbBySlug = useMemo(
    () => new Map(knowledgeArticles.map((article) => [article.slug, article])),
    [knowledgeArticles],
  );

  function open(item) {
    if (item.focus.kb) {
      setOpenArticle((current) => (current === item.focus.kb ? null : item.focus.kb));
      return;
    }
    onOpenResult(item.focus);
  }

  const searchBox = (
    <label className={fern ? "search-box fern-search__field" : "search-box"}>
      <Search size={18} className={fern ? "fern-search__glyph" : undefined} aria-hidden="true" />
      <input
        id={SEARCH_PAGE_FIELD_ID}
        type="search"
        className={fern ? "fern-search__input" : undefined}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          if (peoplePhase === "error") setPeopleAttempt((attempt) => attempt + 1);
        }}
        placeholder={t("search.placeholder")}
        aria-label={t("nav.search")}
        aria-describedby={fern && !trimmed ? hintId : undefined}
        autoFocus
      />
    </label>
  );
  // In the the workspace layout layout a wait
  // is one line in the hero's hint slot, under the field, which holds the
  // hint while the field is empty. Before, each keystroke inserted a card
  // above the results and pushed them down while the case search ran.
  const waits = [
    casePhase === "loading" && t("search.casesLoading"),
    knowledgePhase === "loading" && t("search.knowledgeLoading"),
    peoplePhase === "loading" && t("search.peopleLoading"),
  ].filter(Boolean);
  const feedback = (
    <>
      {!fern && waits.map((text) => <p key={text} className="search-hint" role="status">{text}</p>)}
      {casePhase === "error" && <p className="form-error" role="alert">{t("search.casesLoadError")}</p>}
      {knowledgePhase === "error" && <div className="search-hint">
        <p className="form-error" role="alert">{t("search.knowledgeLoadError")}</p>
        <button type="button" className="dialog-secondary" onClick={retryKnowledge}>{t("app.tryAgain")}</button>
      </div>}
      {peoplePhase === "error" && <div className="search-hint">
        <p className="form-error" role="alert">{t("search.peopleLoadError")}</p>
        <button type="button" className="dialog-secondary" onClick={() => { setPeople(null); setPeopleAttempt((value) => value + 1); }}>{t("app.tryAgain")}</button>
      </div>}
    </>
  );
  const resultCount = groups.reduce((sum, group) => sum + group.items.length, 0);
  const results = shownGroups.map((group) => {
    const title = t(`search.type.${group.type}`);
    return (
      <section className="search-group" key={group.type}>
        {fern ? (
          <header className="fern-search__group-header">
            <h2 className="fern-search__group-title">{title}</h2>
            <span className="fern-search__group-count" aria-hidden="true">{group.items.length}</span>
          </header>
        ) : <h2 className="eyebrow">{title}</h2>}
        {group.items.map((item) => (
          <div key={item.id} className={fern ? "fern-search__row" : undefined}>
            <button type="button" className="search-result" style={{ minHeight: 48, overflowWrap: "anywhere" }} onClick={() => open(item)} aria-expanded={item.focus.kb ? openArticle === item.focus.kb : undefined}>
              <span className={fern ? "fern-search__result-text" : undefined}>
                <strong>{renderSnippet(item, true)}</strong>
                {item.snippet && <small style={item.snippetSegments?.length ? { whiteSpace: "normal" } : undefined}>{renderSnippet(item)}</small>}
              </span>
              {item.meta && <span className="search-result__meta">{item.meta}</span>}
              {fern && (item.focus.kb
                ? <ChevronDown className="fern-search__direction" size={18} aria-hidden="true" />
                : <ArrowUpRight className="fern-search__direction" size={18} aria-hidden="true" />)}
            </button>
            {item.focus.kb && openArticle === item.focus.kb && kbBySlug.has(item.focus.kb) && (
              <article className="search-article">
                <span className={fern ? "fern-search__article-ref" : "eyebrow"}>{kbBySlug.get(item.focus.kb).ref}</span>
                <p className={fern ? "fern-search__article-body" : undefined}>{kbBySlug.get(item.focus.kb).body}</p>
              </article>
            )}
          </div>
        ))}
        {group.total > group.items.length && <p className="search-browse__more">{t("search.browseShowing", { shown: formatCount(group.items.length, lang), total: formatCount(group.total, lang) })}</p>}
      </section>
    );
  });
  const browse = kinds.length > 0 && (
    <section className="search-group search-browse" aria-labelledby={browseId}>
      <h2 id={browseId} className={fern ? "fern-search__group-title" : "eyebrow"}>{t("search.browseTitle")}</h2>
      <div className="search-browse__kinds" role="group" aria-labelledby={browseId}>
        {kinds.map((kind) => (
          <button
            key={kind.type}
            type="button"
            className="search-browse__kind"
            aria-pressed={browseType === kind.type}
            onClick={() => setBrowseType((current) => (current === kind.type ? null : kind.type))}
          >
            <span>{t(`search.type.${kind.type}`)}</span>{" "}
            <span className="search-browse__count">{formatCount(kind.count, lang)}</span>
          </button>
        ))}
      </div>
    </section>
  );

  return (
    <div className={fern ? "screen fern-search" : "screen"}>
      {fern ? (
        <header className="fern-search__hero">
          <div className="fern-search__header">
            <h1 className="fern-search__title">{t("nav.search")}</h1>
            {resultCount > 0 && (
              <ChartArrival name="fern-search:results" className="fern-search__total">
                <strong><ArrivalCount value={resultCount} /></strong>
                <span className="fern-search__total-label">{t("search.fernResultsShown")}</span>
              </ChartArrival>
            )}
          </div>
          {searchBox}
          {!trimmed
            ? <p className="fern-search__hint" id={hintId}>{t("search.hint")}</p>
            : <p className="fern-search__hint fern-search__wait" role="status">{waits.join(" ")}</p>}
        </header>
      ) : (
        <>
          <header className="protohead">
            <span className="eyebrow">{t("search.eyebrow")}</span>
            <h1 className="protohead__title">{t("nav.search")}</h1>
          </header>
          {searchBox}
        </>
      )}
      {fern ? <div className="fern-search__feedback">{feedback}</div> : feedback}
      {!fern && !trimmed && <p className="search-hint">{t("search.hint")}</p>}
      {browse}
      {trimmed && groups.length === 0 && [knowledgePhase, casePhase, peoplePhase].every((phase) => phase !== "loading" && phase !== "error") && <EmptyState>{t("search.empty", { query: trimmed })}</EmptyState>}
      {fern ? <div className="fern-search__groups">{results}</div> : results}
      {trimmed && onAskCompass && (
        <button type="button" className="search-ask" onClick={() => onAskCompass(trimmed)}>
          {t("search.askCompass", { query: trimmed })}
        </button>
      )}
    </div>
  );
}
