import { useContext } from "react";
import { MyWorkLinkAccess } from "../lib/myWorkLinkAccess.js";

// Before a member casts a secret ballot, the
// ballot links to the rights guide's own words on retaliation, under its
// secrecy line, with the guide's not-legal-advice line, as Member questions
// and Collective actions do. `onOpen` is qaRetaliationGuideOpener's result:
// null where the member's rights guide has no retaliation guide (outside the
// United States), and then nothing shows. The note takes its place's own muted
// text class, so it reads in that place's colours; only the link is underlined.
// Know your rights shows the same note before Request: `advice` is false
// where the page's own introduction already says it is not legal advice.
export function BallotRetaliationNote({ t, onOpen, className, advice = true }) {
  const canOpen = useContext(MyWorkLinkAccess);
  if (typeof onOpen !== "function") return null;
  return (
    <p className={className} data-ballot-retaliation-note="">
      {advice && <>{t("qaProtection.notLegalAdvice")}{" "}</>}
      {canOpen && !canOpen("rights", "/m/rights")
        ? <span role="status">{t("qaProtection.retaliationRole")}</span>
        : <a className="voting-retaliation__link" href="/m/rights" onClick={(event) => { event.preventDefault(); onOpen(); }}>
          {t("qaProtection.retaliationLink")}
        </a>}
    </p>
  );
}
