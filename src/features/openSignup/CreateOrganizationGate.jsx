import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BrandMark } from "../../components/BrandMark.jsx";
import { BusyButton } from "../../components/BusyControls.jsx";
import { prepareBusyWrite } from "../../lib/busyWrite.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useLeaveQuestion } from "../../lib/leaveQuestion.jsx";
import { useUnsentForm } from "../../lib/unsentForm.js";
import { createMyOrganization, normalizeOrganizationName, ORGANIZATION_NAME_MAX, organizationNameProblem } from "../../lib/openSignup.js";
import { createOperationKeys, operationIntent } from "../../lib/operationKey.js";
import { publicContact } from "../../lib/publicContact.js";
import { UnionCatalogPicker } from "./UnionCatalogPicker.jsx";

const OUTCOME_KEYS = {
  name_unavailable: "createOrg.nameUnavailable",
  limit_reached: "createOrg.limitReached",
  unavailable: "createOrg.unavailable",
  "not-permitted": "createOrg.notPermitted",
  "has-organization": "createOrg.hasOrganization",
  "invalid-name": "createOrg.nameCharacters",
  unanswered: "createOrg.unanswered",
  error: "createOrg.error",
};

const NAME_PROBLEM_KEYS = { length: "createOrg.nameLength", characters: "createOrg.nameCharacters" };

// Rendered by MemberApp in place of the member shell when a signed-in account
// on the SaaS host has no organization. It creates one unverified organization
// through public.create_my_organization and then hands the creator to two-step
// sign-in (require_staff_mfa stays true for every new organization). The union
// catalog picker above the name suggests a name and the local to set up under
// (REQ-UG-SIGNUP-UNION-CATALOG-PICKER-20261109); onCreated receives
// that placement, which grants nothing.
export function CreateOrganizationGate({ client, onCreated, onSignOut }) {
  const { t } = useLang();
  // One key for one name. The same name sent again after a lost answer
  // is the same request; the server knows a changed name for another one. It
  // makes no second organization for an account that has one: it refuses, and
  // the first name's own key then tells which organization that is.
  const keys = useRef(null);
  keys.current ??= createOperationKeys(undefined, { maxAgeMs: Infinity });
  const unanswered = useRef([]);
  const [existing, setExisting] = useState(null);
  const existingRef = useRef(null);
  useEffect(() => { if (existing) existingRef.current?.focus(); }, [existing]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [created, setCreated] = useState(false);
  const [placement, setPlacement] = useState(null);
  // There is no menu here, only Sign out, a reload and a closed tab.
  const typed = !created && !existing && Boolean(name.trim());
  const { ask, question } = useLeaveQuestion();
  const leaving = { name: t("createOrg.leave"), ask };
  useUnsentForm(typed, leaving);
  // Synchronous create lock (#8435): the name check sends nothing and runs
  // without it; the create holds it until it settles.
  const busyWriteRef = useRef(new Set());

  function choosePlacement(next) {
    setPlacement(next);
    if (next?.name) {
      setName(next.name);
      setProblem("");
    }
  }

  function submit(event) {
    event.preventDefault();
    return prepareBusyWrite(busyWriteRef, "create", () => {
      if (created) return undefined;
      const nameProblem = organizationNameProblem(name);
      if (nameProblem) {
        setProblem(NAME_PROBLEM_KEYS[nameProblem]);
        return undefined;
      }
      return submitNow;
    }, event);
  }

  async function submitNow() {
    setBusy(true);
    setProblem("");
    const chosen = placement ? { unionKey: placement.unionKey, scope: placement.scope } : null;
    const create = (value) => createMyOrganization(client, value, keys.current.keyFor(operationIntent("create_my_organization", { name: value })));
    // As the server stores it: two spaces make no other name.
    const sent = normalizeOrganizationName(name);
    const result = await create(sent);
    if (result.status === "unanswered") {
      unanswered.current = [...unanswered.current.filter((attempt) => attempt.name !== sent), { name: sent, chosen }];
    }
    // Asked only once the server said that this account has an organization:
    // an earlier name whose request never arrived cannot be made by asking.
    if (result.status === "has-organization") {
      for (const attempt of unanswered.current) {
        const made = await create(attempt.name);
        if (made.status !== "created") continue;
        setBusy(false);
        setExisting({ ...attempt, chosen, unused: sent, result: made });
        return;
      }
    }
    setBusy(false);
    if (result.status === "created") {
      // The question of the browser is gone before the next page opens.
      flushSync(() => setCreated(true));
      onCreated(result, chosen);
      return;
    }
    setProblem(OUTCOME_KEYS[result.status] || OUTCOME_KEYS.error);
  }

  const noteId = "create-org-unverified";
  return (
    <main className="auth-screen">
      <div className="sgauth-column">
        <section className="auth-card" aria-labelledby="create-org-title">
          <span className="iac-brand"><BrandMark size={40} /></span>
          <span className="eyebrow">{t("createOrg.eyebrow")}</span>
          <h1 id="create-org-title">{t("createOrg.title")}</h1>
          {existing ? <div ref={existingRef} role="status" tabIndex="-1">
            <p className="auth-message auth-message--success">{t("createOrg.existing", { name: existing.name })}</p>
            <p>{t("createOrg.existingUnused", { name: existing.unused })}</p>
            {publicContact("support") && <p>{t("createOrg.existingRename")} <a href={publicContact("support").href}>{publicContact("support").email}</a></p>}
            <BusyButton className="auth-submit" type="button" onClick={() => onCreated(existing.result, existing.chosen)}>{t("createOrg.existingOpen")}</BusyButton>
          </div> : <>
          <p>{t("createOrg.intro")}</p>
          <p className="auth-requirements" id={noteId}>{t("createOrg.unverified")}</p>
          <UnionCatalogPicker client={client} pending={busy} disabled={created} onChoose={choosePlacement} />
          <form onSubmit={submit} noValidate aria-describedby={noteId}>
            <label>
              <span>{t("createOrg.name")}</span>
              <div><input name="organizationName" type="text" autoComplete="organization" required maxLength={ORGANIZATION_NAME_MAX * 2} value={name} onChange={(event) => setName(event.target.value)} /></div>
            </label>
            {placement?.name && name === placement.name && <p className="auth-requirements" role="status">{t("createOrg.pick.prefilled")}</p>}
            <BusyButton className="auth-submit" type="submit" pending={busy} disabled={created || !name.trim()}
              disabledReason={created ? t("createOrg.blockedCreated") : t("createOrg.blockedName")}>
              {busy ? t("createOrg.working") : t("createOrg.submit")}
            </BusyButton>
          </form>
          {problem && <p className="auth-message auth-message--error" role="alert">{t(problem)}</p>}
          {created && <p className="auth-message auth-message--success" role="status">{t("createOrg.created")}</p>}
          <p className="sgauth-recovery">{t("createOrg.invite")}</p>
          </>}
          <button className="auth-switch" type="button" onClick={() => (typed ? ask([leaving.name], onSignOut) : onSignOut())}>{t("createOrg.signOut")}</button>
        </section>
      </div>
      {question}
    </main>
  );
}
