import { useEffect, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { escalationWord, GROUP_STEP_KINDS, groupProposalBody } from "../lib/stewardEscalation.js";
import { StewardMessage } from "./StewardMessage.jsx";

/**
 * One tap from an open case to its named
 * Grievance coordinator, or to one who covers the member when the case names
 * none who can receive it.
 */
export function StewardHelpRequest({ item, api }) {
  const { lang } = useLang();
  if (!item?.id || !item.reference || item.status === "resolved") return null;
  return <StewardMessage key={item.id} api={api} purpose="case_help" caseId={item.id} fixed
    heading={escalationWord(lang, "help")}
    body={escalationWord(lang, "helpBody", { reference: item.reference })}
    label={(name) => escalationWord(lang, "helpLabel", { name })} />;
}

/**
 * Every type the reports chart shows
 * offers a group step; a Hidden type is never named here. It draws nothing
 * where this person may not propose one, or before the server has the function.
 */
export function GroupStepProposals({ types, api }) {
  const { lang } = useLang();
  const [offered, setOffered] = useState(false);
  const [open, setOpen] = useState(null);
  const [kind] = GROUP_STEP_KINDS;
  const list = api?.listStewardMessageRecipients;
  const any = types.length > 0;
  useEffect(() => {
    if (!list || !any) { setOffered(false); return undefined; }
    let current = true;
    Promise.resolve().then(() => list("group_proposal", null)).then(
      (people) => { if (current) setOffered(people !== null); },
      // Where the step has never been offered, a failed read changes nothing;
      // otherwise its own part says what could not be read, and offers Try again.
      (error) => { if (current) setOffered(error?.offered !== false); },
    );
    return () => { current = false; };
  }, [list, any]);
  if (!offered || !any) return null;
  const word = (key, values) => escalationWord(lang, key, values);
  return <section className="steward-message group-step" aria-label={word("together")}>
    <h4 className="steward-message__heading">{word("together")}</h4>
    <p className="steward-message__text">{word("togetherIntro")}</p>
    <ul className="group-step__types">
      {types.map((type) => <li className="group-step__type" key={type.key}>
        <div className="group-step__row">
          <span className="group-step__name">{type.label}</span>
          <button type="button" className="dialog-secondary steward-message__action" aria-expanded={open === type.key}
            aria-label={open === type.key ? `${word("close")}: ${type.label}` : word("togetherAbout", { topic: type.label })}
            onClick={() => setOpen(open === type.key ? null : type.key)}>{open === type.key ? word("close") : word("together")}</button>
        </div>
        {open === type.key && <>
          <StewardMessage key={`${type.key}:${kind}`} api={api} purpose="group_proposal" fixed heading={word(kind)}
            body={groupProposalBody(lang, kind, type.label)} label={(name) => word("propose", { name })} />
        </>}
      </li>)}
    </ul>
  </section>;
}
