import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { EvidenceUpload } from "../../components/EvidenceUpload.jsx";
import { assignmentNoticeText } from "../../lib/assignmentNoticeText.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { labelCaseMemberCandidates, normalizeCaseMemberLabel } from "../../lib/caseMemberLabel.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { guardSignal } from "../../lib/transportGuard.js";
import "../../lib/i18n/features/caseIntakeStrings.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const unavailable = "caseIntake.followUp.scopeUnavailable";
const scopeChanged = "caseIntake.followUp.scopeChanged";

async function checkCaseScope(readCase, receipt, { current, signal }) {
  const { caseId, selectedChapterId, organizationId, memberId } = receipt;
  if (!current() || !selectedChapterId || !organizationId) return scopeChanged;
  try {
    const row = await withLoadDeadline(readCase(caseId, signal));
    if (!current()) return scopeChanged;
    if (!row) return unavailable;
    if (row.id !== caseId || row.chapterId !== selectedChapterId || row.organizationId !== organizationId
      || row.userId !== memberId) return scopeChanged;
    return null;
  } catch {
    return unavailable;
  }
}

// The picker and each upload ask the same two things, in this order: is the
// coordinator still a member of the selected chapter, and is the filed case
// still the one on the receipt.
async function checkReceiptScope({ readCase, verifyChapter }, receipt, operation) {
  try {
    if (!operation.current() || !(await withLoadDeadline(verifyChapter(receipt.selectedChapterId)))) return scopeChanged;
  } catch {
    return unavailable;
  }
  return checkCaseScope(readCase, receipt, operation);
}

export function CoordinatorIntakeFollowUp({ receipt, actions, isScopeCurrent, onChanged, onDone }) {
  const { t, lang } = useLang();
  const heading = useId();
  const focus = useRef(null);
  const lifetime = useRef(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadProblem, setUploadProblem] = useState(null);
  const [chapterCheck, setChapterCheck] = useState(null);
  const [picker, setPicker] = useState(null);
  const [page, setPage] = useState(null);
  const [choice, setChoice] = useState("");
  const [pending, setPending] = useState(null);
  const [result, setResult] = useState(null);
  const assignmentLock = useRef(false);
  const { caseId, practice, selectedChapterId } = receipt;
  const { readCase, verifyChapter, uploadFile, stewardPickerInstalled } = actions;
  const canCheckChapter = Boolean(!practice && readCase && verifyChapter && uploadFile && selectedChapterId);
  // The membership check is a new function after every token refresh. Each
  // check calls the newest one; a new one alone starts no check and leaves
  // the picker, its chosen file and a running upload as they are.
  const verifyChapterRef = useRef(verifyChapter);
  useLayoutEffect(() => { verifyChapterRef.current = verifyChapter; });
  const verifyLatestChapter = (chapterId) => verifyChapterRef.current(chapterId);

  useLayoutEffect(() => {
    const controller = new AbortController();
    const signal = guardSignal(controller.signal, () => !controller.signal.aborted && isScopeCurrent());
    lifetime.current = { signal, current: () => !signal.aborted && isScopeCurrent() };
    return () => { controller.abort(); };
  }, [isScopeCurrent]);

  useEffect(() => { focus.current?.focus(); }, []);
  useEffect(() => {
    if (!canCheckChapter) return;
    const operation = lifetime.current;
    let live = true;
    void checkReceiptScope({ readCase, verifyChapter: (chapterId) => verifyChapterRef.current(chapterId) }, receipt, operation).then((error) => {
      if (live && operation.current()) setChapterCheck({ receipt, readCase, isScopeCurrent, matches: !error });
    });
    return () => { live = false; };
  }, [canCheckChapter, isScopeCurrent, readCase, receipt]);

  const checked = chapterCheck?.receipt === receipt && chapterCheck.readCase === readCase
    && chapterCheck.isScopeCurrent === isScopeCurrent;

  async function upload(file, options) {
    const operation = lifetime.current;
    const { current, signal } = operation;
    if (current()) setUploadProblem(null);
    const assertUploadScopeCurrent = async () => {
      const error = await checkReceiptScope({ readCase, verifyChapter: verifyLatestChapter }, receipt, operation);
      if (error || !current()) {
        if (current()) setUploadProblem(error);
        throw new Error("Case upload scope unavailable");
      }
    };
    await assertUploadScopeCurrent();
    await uploadFile(caseId, file, { ...options, expectedChapterId: receipt.selectedChapterId, signal, isScopeCurrent: current, assertUploadScopeCurrent });
    if (current()) onChanged();
  }

  // A database without the scoped Steward list has no picker, as before it.
  useEffect(() => {
    if (practice || !stewardPickerInstalled) return undefined;
    let live = true;
    Promise.resolve().then(stewardPickerInstalled).then(
      (installed) => { if (live) setPicker({ ask: stewardPickerInstalled, installed: installed === true }); },
      () => { /* swallow-ok: without an answer the receipt keeps its text about the unassigned case */ },
    );
    return () => { live = false; };
  }, [practice, stewardPickerInstalled]);

  const candidates = labelCaseMemberCandidates(page?.rows ?? [], (field) => t(`caseIntake.distinction.${field}`));
  const eligible = candidates.filter((row) => !row.ambiguous && normalizeCaseMemberLabel(row.fullName)
    && !/[a-f0-9]{8}(?:-?[a-f0-9]{4}){3}-?[a-f0-9]{12}/i.test(normalizeCaseMemberLabel(row.label)));
  const chosen = eligible.find((row) => row.userId === choice);
  async function handleSteward(write) {
    const operation = lifetime.current;
    if (!operation?.current() || assignmentLock.current || (write && !chosen)) return;
    assignmentLock.current = true;
    setPending(write ? "assign" : "load");
    setResult(null);
    try {
      const problem = await checkReceiptScope({ readCase, verifyChapter: verifyLatestChapter }, receipt, operation);
      if (!operation.current()) return;
      if (problem) { setResult({ key: problem }); return; }
      if (write) {
        const told = await actions.assignSteward(caseId, choice);
        if (!operation.current()) return;
        setResult({ key: "caseIntake.followUp.assigned", name: chosen.label, told });
        onChanged();
      } else {
        const rows = page?.rows ?? [];
        const next = await withLoadDeadline(actions.listStewards(caseId, rows.length));
        if (!operation.current()) return;
        const combined = rows.concat(next.candidates);
        if (new Set(combined.map((row) => row.userId)).size !== combined.length) {
          setPage(null);
          setChoice("");
          setResult({ key: "caseIntake.followUp.loadFailed", retry: true });
          return;
        }
        setPage({ rows: combined, more: next.has_more });
      }
    } catch (error) {
      if (operation.current()) setResult(write
        ? { key: error?.code === "PT409" ? "caseIntake.followUp.changed" : "caseIntake.followUp.unknown" }
        : { key: "caseIntake.followUp.loadFailed", retry: true });
    } finally {
      assignmentLock.current = false;
      if (operation.current()) setPending(null);
    }
  }

  return <section className="stack-form" aria-labelledby={heading}>
    <h3 id={heading} ref={focus} tabIndex={-1}>{t(receipt.key, { reference: receipt.reference })}</h3>
    {!practice && !receipt.recovered && !result && <p>{t("caseIntake.followUp.unassigned")}</p>}
    {result && <SpokenMessage urgent={!result.name}>{t(result.key, { name: result.name })}{result.name && ` ${assignmentNoticeText(lang, result.told)}`}</SpokenMessage>}
    {!practice && checked && chapterCheck.matches && picker?.installed && picker.ask === stewardPickerInstalled && actions.listStewards && actions.assignSteward && (!result || result.retry) && <>
      {page && !candidates.length && <SpokenMessage>{t("caseIntake.followUp.none")}</SpokenMessage>}
      {eligible.length < candidates.length && <SpokenMessage>{t("caseIntake.followUp.ambiguous")}</SpokenMessage>}
      {eligible.length > 0 && <label>{t("caseIntake.followUp.choose")}
        <select value={choice} onChange={(event) => setChoice(event.target.value)} disabled={Boolean(pending)}>
          <option value="">—</option>
          {eligible.map((row) => <option key={row.userId} value={row.userId}>{row.label}</option>)}
        </select>
      </label>}
      <div className="cwk-actions">
        {(!page || page.more) && <BusyButton type="button" className="cwk-btn cwk-btn--soft" pending={Boolean(pending)}
          onClick={() => handleSteward(false)}>
          {t(page ? "caseIntake.followUp.more" : "caseIntake.followUp.choose")}
        </BusyButton>}
        {chosen && <BusyButton type="button" className="cwk-btn" pending={Boolean(pending)}
          onClick={() => handleSteward(true)}>{t("caseIntake.followUp.assign")}</BusyButton>}
      </div>
    </>}
    {practice || (canCheckChapter && checked && chapterCheck.matches) ? <>
      <EvidenceUpload scopeKey={caseId} label={t("cases.addDocument")} onUpload={upload} onBusyChange={setUploadBusy}
        practiceOnly={practice} showUnconfirmedWrite holdUnconfirmedRetry />
      {uploadProblem && <p className="case-files__error" role="alert">{t(uploadProblem)}</p>}
    </> : <p role="status">{t(canCheckChapter && !checked
      ? "caseIntake.followUp.checkingChapter" : "caseIntake.followUp.uploadFromCase")}</p>}
    <div className="cwk-actions">
      <BusyButton type="button" className="cwk-btn cwk-btn--soft" pending={uploadBusy || Boolean(pending)}
        onClick={() => { if (lifetime.current?.current() && !uploadBusy && !assignmentLock.current) onDone(); }}>{t("caseIntake.followUp.done")}</BusyButton>
    </div>
  </section>;
}
