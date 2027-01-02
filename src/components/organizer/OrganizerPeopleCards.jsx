import { useId, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { organizerPeopleT } from "../../lib/i18n/organizerPeople.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { Button } from "../Button.jsx";
import { CardSurface } from "../CardSurface.jsx";
import { Chip } from "../Chip.jsx";
import "./organizerPeopleCards.css";
import SpokenMessage from "../SpokenMessage.jsx";

const isVisibleCount = (value) => Number.isSafeInteger(value) && value >= 0;

function FilterPill({ selected, count, children, onClick, t }) {
  return <button type="button" className="organizer-people__pill" aria-pressed={selected} onClick={onClick}>
    {children} · {isVisibleCount(count) ? count : t("countHidden")}{selected && <span> · {t("selected")}</span>}
  </button>;
}

function GoalProgress({ goal, t }) {
  const labelId = useId();
  const wordsId = useId();
  if (goal?.hidden) return <p className="organizer-people__goal-note">{t("hidden")}</p>;
  if (!Number.isFinite(goal?.completed) || goal.completed < 0 || !Number.isFinite(goal?.target) || goal.target <= 0) {
    return <p className="organizer-people__goal-note">{t("noGoal")}</p>;
  }
  const percent = Math.round(goal.completed / goal.target * 100);
  return <div className="organizer-people__goal">
    <p id={labelId}>{goal.label || t("goal")}</p>
    <p id={wordsId}>{t("progress", { completed: goal.completed, target: goal.target, percent })}</p>
    <progress aria-labelledby={labelId} aria-describedby={wordsId} max={goal.target} value={Math.min(goal.completed, goal.target)} />
  </div>;
}

function PersonCard({ person, lang, t, onEdit, onHistory }) {
  const headingId = useId();
  const contact = formatGroupMoment(person.lastContactAt, lang, person.timeZone);
  return <CardSurface as="article" aria-labelledby={headingId} className="organizer-people__card" interactive>
    <h3 id={headingId}>{person.name}</h3>
    <p className="organizer-people__identity">{person.role || t("noRole")} · {person.chapter || t("noChapter")}</p>
    <div className="organizer-people__tags">
      <Chip>{person.stage || t("noStage")}</Chip>
      {person.needsFollowUp && <Chip tone="due">{t("followUp")}</Chip>}
    </div>
    <dl>
      <div><dt>{t("lastContact")}</dt><dd>{contact ? <time dateTime={person.lastContactAt}>{contact}</time> : t("noContact")}</dd></div>
      <div><dt>{t("nextStep")}</dt><dd>{person.nextStep || t("noStep")}</dd></div>
    </dl>
    {(onEdit || onHistory) && <div className="organizer-people__card-actions">
      {onEdit && <Button variant="secondary" onClick={() => onEdit(person)}>{t("updatePerson", { name: person.name })}</Button>}
      {onHistory && <Button variant="text" onClick={() => onHistory(person)}>{t("timelineButton", { name: person.name })}</Button>}
    </div>}
  </CardSurface>;
}

/** Presentation only: no live read, persistence or authorization is supplied here.
 * The Kit passes fictional, bounded lists. A future live caller must provide
 * only server-authorized people and approved aggregate disclosure;
 * never infer a campaign total from a page of people. Not mounted in a desk.
 * Key this part by tenant/list when a future caller changes its read scope.
 * filterCounts is a caller-approved, whole-list payload: total, chapter and
 * stage dictionaries (keyed by the same displayed labels), needsFollowUp.
 * Omit it only for complete fictional lists. In page mode omission hides counts.
 * A supplied payload is authoritative:
 * null, missing or invalid counts stay Hidden; no raw counts fill their place.
 * The caller applies its approved privacy policy; this part chooses no floor.
 * page hands filtering and pagination to the caller: filters, onFiltersChange,
 * chapter/stage options as {value,label}, first, hasMore, onFirst, onNext.
 * In page mode counts use stable option values, not translated display labels.
 * Never pass a partial list without page. Neither mode grants editing authority.
 */
export function OrganizerPeopleCards({ people = [], goal = null, status = "ready", onRetry, initialFilters = {}, filterCounts, page = null, onEdit, onHistory }) {
  const { lang } = useLang();
  const t = (key, vars) => organizerPeopleT(lang, key, vars);
  const headingId = useId();
  const [localFilters, setLocalFilters] = useState({ chapter: initialFilters.chapter ?? null, stage: initialFilters.stage ?? null, followUp: Boolean(initialFilters.followUp) });
  const { chapter = null, stage = null, followUp = false } = page?.filters ?? localFilters;
  const changeFilters = (next) => page ? page.onFiltersChange(next) : setLocalFilters(next);
  const select = (key, value) => changeFilters({ chapter, stage, followUp, [key]: value });
  const clear = () => changeFilters({ chapter: null, stage: null, followUp: false });
  const filtered = chapter !== null || stage !== null || followUp;
  // Loading, failure and access revocation remove the old names AND totals.
  if (status !== "ready") return <section className="organizer-people" aria-labelledby={headingId} aria-busy={status === "loading" || undefined}>
    <h2 id={headingId}>{t("title")}</h2>
    <SpokenMessage urgent={status === "error"}>{t(status === "loading" ? "loading" : status === "error" ? "error" : "revoked")}</SpokenMessage>
    {status === "error" && onRetry && <Button variant="secondary" onClick={onRetry}>{t("retry")}</Button>}
  </section>;
  const chapters = [...new Set(people.map((person) => person.chapter).filter(Boolean))];
  const stages = [...new Set(people.map((person) => person.stage).filter(Boolean))];
  const chapterOptions = page ? page.chapters : chapters.map((value) => ({ value, label: value }));
  const stageOptions = page ? page.stages : stages.map((value) => ({ value, label: value }));
  const shown = page ? people : people.filter((person) => (chapter === null || person.chapter === chapter) && (stage === null || person.stage === stage) && (!followUp || person.needsFollowUp));
  const counts = filterCounts === undefined && !page ? {
    total: people.length,
    chapter: Object.fromEntries(chapters.map((value) => [value, people.filter((person) => person.chapter === value).length])),
    stage: Object.fromEntries(stages.map((value) => [value, people.filter((person) => person.stage === value).length])),
    needsFollowUp: people.filter((person) => person.needsFollowUp).length,
  } : filterCounts;
  const hiddenCounts = [counts?.total, counts?.needsFollowUp, ...chapterOptions.map(({ value }) => counts?.chapter?.[value]), ...stageOptions.map(({ value }) => counts?.stage?.[value])].some((value) => !isVisibleCount(value));
  // The first page of the whole list has nobody on it: there is nothing to
  // filter, and "Hidden" beside every filter would say otherwise.
  const nobodyYet = people.length === 0 && (!page || (!filtered && page.first && !page.hasMore));
  return <section className="organizer-people" aria-labelledby={headingId}>
    <h2 id={headingId}>{t("title")}</h2>
    {/* The server hides the goal of a list with nobody on it as a small group; there is nothing to hide. */}
    {!(nobodyYet && goal?.hidden) && <GoalProgress goal={goal} t={t} />}
    {page && !nobodyYet && <p className="organizer-people__goal-note">{t("wholeListGoal")}</p>}
    {!nobodyYet && <div className="organizer-people__filters">
      {[{ label: "chapter", values: chapterOptions, selected: chapter }, { label: "stage", values: stageOptions, selected: stage }].map((filter) => <div key={filter.label} role="group" aria-label={t(filter.label)} className="organizer-people__filter-group">
        <span className="organizer-people__filter-label">{t(filter.label)}</span>
        <FilterPill selected={filter.selected === null} count={counts?.total} t={t} onClick={() => select(filter.label, null)}>{t("all")}</FilterPill>
        {filter.values.map(({ value, label }) => <FilterPill key={value} selected={filter.selected === value} count={counts?.[filter.label]?.[value]} t={t} onClick={() => select(filter.label, value)}>{label}</FilterPill>)}
      </div>)}
      <div className="organizer-people__filter-group">
        <FilterPill selected={followUp} count={counts?.needsFollowUp} t={t} onClick={() => select("followUp", !followUp)}>{t("followUp")}</FilterPill>
        {filtered && <Button variant="text" onClick={clear}>{t("clear")}</Button>}
      </div>
      {hiddenCounts && <p role="status">{t("countsHidden")}</p>}
    </div>}
    <SpokenMessage>{shown.length === 0 ? t(filtered ? "noMatch" : "empty") : hiddenCounts ? t("resultsHidden") : t(shown.length === 1 ? "resultOne" : "results", { count: shown.length })}</SpokenMessage>
    <div className="organizer-people__grid">{shown.map((person) => <PersonCard key={person.id} person={person} lang={lang} t={t} onEdit={onEdit} onHistory={onHistory} />)}</div>
    {page && (!page.first || page.hasMore) && <nav className="organizer-people__filter-group" aria-label={t("pages")}>
      {!page.first && <Button variant="secondary" onClick={page.onFirst}>{t("firstPage")}</Button>}
      {page.hasMore && <Button variant="secondary" onClick={page.onNext}>{t("nextPage")}</Button>}
    </nav>}
  </section>;
}
