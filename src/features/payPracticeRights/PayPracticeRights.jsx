import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { SourceLine } from "../../components/SourceLine.jsx";
import { sourceLineModel } from "../../lib/sourceLine.js";
import { useWorkspace, workspaceHref } from "../../components/WorkspacePages.jsx";
import { loadPayPracticeCards, payPracticeCardsMatching, payPracticeInputs } from "./payPracticeRights.js";
import "../../lib/i18n/features/payPracticeRightsStrings.js";
import "./payPracticeRights.css";

// "Pay and proof"
// section on the Rights page, behind features.rights.pay_practice_cards (held
// with no release date until the owner releases the set). Renders only for US
// organizations alongside the built-in rights guide. General information, not
// legal advice.

const MESSAGES_PATH = "/m/messages";
const CASES_PATH = "/m/cases";

function CardSources({ provenance, inputs, byId, lang, t }) {
  const model = sourceLineModel(provenance, { lang, inputs });
  if (!model?.inputs.length || model.inputs.some((input) => input.reference)) {
    return <SourceLine provenance={null} className="pay-practice__source" />;
  }
  return (
    <div className="pay-practice__source">
      <p className="pay-practice__sources-label">{t("payPracticeRights.sources")}</p>
      <ul className="pay-practice__sources">
        {model.inputs.map((input) => (
          <li key={input.key}><SourceLine provenance={byId.get(input.key)} /></li>
        ))}
      </ul>
    </div>
  );
}

function PayPracticeCard({ card, locale, inputs, byId, noSteward, canMessageSteward, onTellSteward, onOpenCases, t }) {
  const openLink = (handler) => (event) => {
    if (!handler || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    handler();
  };
  return (
    <details className="pay-practice__card" id={`pay-practice-${card.id}`}>
      <summary>{card.title[locale]}</summary>
      <div className="pay-practice__body" lang={locale}>
        <h3>{t("payPracticeRights.whatItIs")}</h3>
        <p>{card.what_it_is[locale]}</p>

        <h3>{t("payPracticeRights.signs")}</h3>
        <ol className="pay-practice__list">
          {card.signs[locale].map((sign) => <li key={sign}>{sign}</li>)}
        </ol>

        <h3>{t("payPracticeRights.recordNow")}</h3>
        <ul className="pay-practice__list">
          {card.record_now[locale].map((item) => <li key={item}>{item}</li>)}
        </ul>

        <h3>{t("payPracticeRights.filingWindow")}</h3>
        <p><strong>{t("payPracticeRights.federalLabel")}:</strong> {card.filing_window.federal[locale]}</p>
        <p><strong>{t("payPracticeRights.stateLabel")}:</strong> {card.filing_window.state_and_contract[locale]}</p>
        <CardSources provenance={card.provenance} inputs={inputs} byId={byId} lang={locale} t={t} />

        <h3>{t("payPracticeRights.nextStep")}</h3>
        <p>{noSteward ? t("payPracticeRights.noStewardNote") : card.next_steps.tell_steward[locale]}</p>
        <p>{card.next_steps.start_case[locale]}</p>
        <div className="pay-practice__actions">
          {canMessageSteward ? (
            <a className="pay-practice__action pay-practice__action--primary" href={workspaceHref(MESSAGES_PATH)} onClick={openLink(onTellSteward)}>
              {t("payPracticeRights.tellSteward")}
            </a>
          ) : null}
          <a className="pay-practice__action" href={workspaceHref(CASES_PATH)} onClick={openLink(onOpenCases)}>
            {t("payPracticeRights.startCase")}
          </a>
        </div>

        <p className="pay-practice__disclaimer" role="note">{t("payPracticeRights.notLegalAdvice")}</p>
      </div>
    </details>
  );
}

export function PayPracticeRights({
  onMessageSteward = null,
  onStartCase = null,
  noSteward = false,
  query = "",
  onMatchCount = null,
  load = loadPayPracticeCards,
}) {
  const { t, lang } = useLang();
  const locale = lang === "es" ? "es" : "en";
  const workspace = useWorkspace();
  const titleId = useId();
  const [state, setState] = useState({ status: "loading", file: null });
  const [attempt, setAttempt] = useState(0);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    load().then(
      (file) => { if (live.current) setState({ status: "ready", file }); },
      () => { if (live.current) setState({ status: "failed", file: null }); },
    );
    return () => { live.current = false; };
  }, [load, attempt]);

  const retry = useCallback(() => {
    setState({ status: "loading", file: null });
    setAttempt((value) => value + 1);
  }, []);

  const file = state.file;
  const inputs = useMemo(() => payPracticeInputs(file), [file]);
  const byId = useMemo(() => new Map(inputs.map((record) => [record?.provenance_id, record])), [inputs]);
  const visibleCards = useMemo(() => payPracticeCardsMatching(file?.cards, locale, query), [file, locale, query]);

  useEffect(() => {
    onMatchCount?.(state.status === "ready" ? visibleCards.length : 0);
  }, [onMatchCount, state.status, visibleCards.length]);
  useEffect(() => () => { onMatchCount?.(0); }, [onMatchCount]);

  const handleTellSteward = onMessageSteward || (workspace ? () => workspace.open(MESSAGES_PATH, "messages") : null);
  const handleStartCase = onStartCase || (workspace ? () => workspace.open(CASES_PATH, "cases") : null);
  const canMessageSteward = !noSteward && Boolean(handleTellSteward);

  if (state.status === "loading") {
    return (
      <section className="pay-practice" aria-busy="true">
        <p>{t("payPracticeRights.loading")}</p>
      </section>
    );
  }
  if (state.status === "failed") {
    return (
      <section className="pay-practice">
        <p role="alert">
          {t("payPracticeRights.loadFailed")}{" "}
          <button type="button" className="xus-btn" onClick={retry}>{t("payPracticeRights.retry")}</button>
        </p>
      </section>
    );
  }

  return (
    <section className="pay-practice" aria-labelledby={titleId}>
      <header className="pay-practice__header">
        <h2 id={titleId}>{t("payPracticeRights.title")}</h2>
        <p>{t("payPracticeRights.subtitle")}</p>
        <p className="pay-practice__note" role="note">{file.disclaimer[locale]}</p>
      </header>
      <div className="pay-practice__cards">
        {visibleCards.length ? visibleCards.map((card) => (
          <PayPracticeCard
            key={card.id}
            card={card}
            locale={locale}
            inputs={inputs}
            byId={byId}
            noSteward={noSteward}
            canMessageSteward={canMessageSteward}
            onTellSteward={handleTellSteward}
            onOpenCases={handleStartCase}
            t={t}
          />
        )) : <p className="pay-practice__note">{t("payPracticeRights.noMatches")}</p>}
      </div>
    </section>
  );
}
