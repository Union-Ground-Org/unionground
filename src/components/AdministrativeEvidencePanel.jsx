import { useRoutedTab, RoutedTabLink } from "../components/WorkspacePages.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PLANE_CARD_CLASS } from "../lib/staffPlaneStyles.js";
import { useKeptAgain, useKeptDraft } from "../lib/keptDrafts.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { caseRowLine } from "../lib/caseRowLine.js";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { useGroupTimeZone } from "../lib/groupTimeZones.js";
import { runBusyWrite } from "../lib/busyWrite.js";
import { BusyButton, BusyRegion } from "./BusyControls.jsx";
import { FileSearch } from "lucide-react";
import { Chip } from "./Chip.jsx";
import "./AdministrativeEvidencePanel.css";
import { saveMayHaveLanded } from "../lib/lostReply.js";
import SpokenMessage from "./SpokenMessage.jsx";

// An evidence item's packet state is a chip. In the
// packet is green, a draft still waits on a decision (amber), left out is
// neutral; a packet marked ready for review is green.
const EVIDENCE_TONES = new Map([["included", "ok"], ["draft", "due"], ["review_ready", "ok"]]);

const COPY = {
  en: {
    title: "Evidence operations", sub: "Gather Field Notes evidence into packets, and apply actions to evidence, packets, issues, tasks and workers. Actions applied here are logged.",
    notes: "Field Notes", actions: "Action Lab", loading: "Loading evidence operations…",
    unavailable: "Evidence operations are unavailable. Try again without assuming the workspace is empty.", retry: "Try again", unavailableLabel: "Unavailable",
    sourceTitle: "Source title", annotation: "Explanation (optional)",
    // A saved card names its facts without the form's wording.
    provenanceFact: "Provenance", annotationFact: "Explanation",
    addNote: "Add Field Notes evidence", sourceType: "Source type", provenance: "Source provenance", issue: "Topic", body: "Evidence text", emptyNotes: "No Field Notes evidence yet.", include: "Include", exclude: "Exclude",
    packetTitle: "Packet title", packetContents: "Packet contents", draftPacket: "Draft packet", emptyPackets: "No evidence packets yet.", reviewReady: "Mark review ready",
    packetNeedsEvidence: "Include evidence for an issue before drafting a packet.", packetNeedsIssue: "Choose an issue for the packet.", packetNeedsTitle: "Enter a title for the packet.",
    memberNameUnavailable: "Worker name unavailable",
    taskTitleUnavailable: "Task #{number} (title unavailable)",
    action: "Action", target: "Applies to", note: "Note (optional)", execute: "Apply action", history: "Action history", emptyHistory: "No actions have been recorded yet.",
    chooseAction: "Choose an action to apply.", noActionTargets: "Nothing is eligible for this action right now.", chooseActionTarget: "Choose a target for this action.",
    working: "Operation in progress…", saved: "Saved.", savedRefreshFailed: "Saved, but the refreshed view is unavailable. Reload before repeating the action.", failed: "The operation failed. Nothing was reported as saved.", previous: "Previous", next: "Next", page: "Page {page}",
    actionLabels: { include: "Include evidence in packet", exclude: "Exclude evidence from packet", mark_review_ready: "Mark packet review ready", case_record_review: "Record issue review", task_record_review: "Record task review", member_record_review: "Record worker review" },
    // Each history entry is one sentence that names what was acted on.
    historyTitles: { include: "Included in the packet: {subject}", exclude: "Left out of the packet: {subject}", mark_review_ready: "Marked ready for review: {subject}", case_record_review: "Issue review recorded: {subject}", task_record_review: "Task review recorded: {subject}", member_record_review: "Worker review recorded: {subject}" },
    historyUnknown: "{action}: {subject}", historyBy: "Done by {actor} · {when}", historyByOnly: "Done by {actor}", historyNote: "“{note}”",
  },
  es: {
    title: "Operaciones de evidencia", sub: "Reúne evidencia de Notas de campo en paquetes y aplica acciones a evidencia, paquetes, asuntos, tareas y trabajadores. Las acciones aplicadas aquí quedan registradas.",
    notes: "Notas de campo", actions: "Laboratorio de acciones", loading: "Cargando operaciones de evidencia…",
    unavailable: "Las operaciones de evidencia no están disponibles. Inténtalo de nuevo sin asumir que el espacio está vacío.", retry: "Intentar de nuevo", unavailableLabel: "No disponible",
    sourceTitle: "Título de la fuente", annotation: "Explicación (opcional)",
    provenanceFact: "Procedencia", annotationFact: "Explicación",
    addNote: "Agregar evidencia de Notas de campo", sourceType: "Tipo de fuente", provenance: "Procedencia de la fuente", issue: "Tema", body: "Texto de evidencia", emptyNotes: "Aún no hay evidencia de Notas de campo.", include: "Incluir", exclude: "Excluir",
    packetTitle: "Título del paquete", packetContents: "Contenido del paquete", draftPacket: "Crear borrador", emptyPackets: "Aún no hay paquetes de evidencia.", reviewReady: "Marcar listo para revisión",
    packetNeedsEvidence: "Incluye evidencia de un asunto antes de crear un borrador.", packetNeedsIssue: "Elige un asunto para el paquete.", packetNeedsTitle: "Escribe un título para el paquete.",
    memberNameUnavailable: "Nombre del trabajador no disponible",
    taskTitleUnavailable: "Tarea n.º {number} (título no disponible)",
    action: "Acción", target: "Se aplica a", note: "Nota (opcional)", execute: "Aplicar acción", history: "Historial de acciones", emptyHistory: "Aún no se han registrado acciones.",
    chooseAction: "Elige una acción para aplicar.", noActionTargets: "No hay elementos disponibles para esta acción en este momento.", chooseActionTarget: "Elige un elemento para esta acción.",
    working: "Operación en curso…", saved: "Guardado.", savedRefreshFailed: "Se guardó, pero la vista actualizada no está disponible. Recarga antes de repetir la acción.", failed: "La operación falló. No se informó que se guardó nada.", previous: "Anterior", next: "Siguiente", page: "Página {page}",
    actionLabels: { include: "Incluir evidencia en el paquete", exclude: "Excluir evidencia del paquete", mark_review_ready: "Marcar paquete listo para revisión", case_record_review: "Registrar revisión del asunto", task_record_review: "Registrar revisión de la tarea", member_record_review: "Registrar revisión del trabajador" },
    historyTitles: { include: "Incluida en el paquete: {subject}", exclude: "Excluida del paquete: {subject}", mark_review_ready: "Marcado listo para revisión: {subject}", case_record_review: "Revisión del asunto registrada: {subject}", task_record_review: "Revisión de la tarea registrada: {subject}", member_record_review: "Revisión del trabajador registrada: {subject}" },
    historyUnknown: "{action}: {subject}", historyBy: "Hecho por {actor} · {when}", historyByOnly: "Hecho por {actor}", historyNote: "«{note}»",
  },
};

const SOURCE_TYPES = {
  en: { interview: "Interview", document: "Document", observation: "Observation", recording: "Recording", other: "Other" },
  es: { interview: "Entrevista", document: "Documento", observation: "Observación", recording: "Grabación", other: "Otro" },
};

const STATE_LABELS = {
  en: { draft: "Draft", included: "Included", excluded: "Excluded", review_ready: "Review ready", active: "Active", resolved: "Resolved", revoked: "Revoked", backlog: "Backlog", to_do: "To do", in_progress: "In progress", needs_review: "Ready for review", done: "Done" },
  es: { draft: "Borrador", included: "Incluido", excluded: "Excluido", review_ready: "Listo para revisión", active: "Activo", resolved: "Resuelto", revoked: "Revocada", backlog: "Pendiente", to_do: "Por hacer", in_progress: "En curso", needs_review: "Pendiente de revisión", done: "Terminada" },
};

const EMPTY = { fieldNoteBlocks: [], packets: [], actions: [], actionTargets: [], history: [] };

// Short forms a topic slug spells in lower case but people read in capitals
// ("ot-mandates-2025" is "OT mandates 2025").
const TOPIC_ACRONYMS = new Set(["ada", "cba", "fmla", "hr", "loa", "mou", "osha", "ot", "ppe", "pto", "ulp"]);

// Preserve free-form names and use the original topic key for grouping and writes.
function issueLabel(key) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)+$/u.test(key)) return key;
  const words = key.split("-").map((word) => (TOPIC_ACRONYMS.has(word) ? word.toUpperCase() : word));
  return words.join(" ").replace(/^./u, (first) => first.toUpperCase());
}

// A case is chosen by its reference, type and step in the reader's language; its
// topic shows only where the server says so. A server
// without the parts sends a label.
function targetLabel(row, t) {
  return row.targetKind === "member_case" && row.reference ? `${row.reference} · ${caseRowLine(row, t)}` : row.label;
}

function targetOptions(desk, targetKind, actionKey, t) {
  if (targetKind === "field_note_block") return desk.fieldNoteBlocks.filter((row) => row.packetState !== (actionKey === "include" ? "included" : "excluded")).map((row) => ({ id: row.id, label: `${issueLabel(row.issueKey)} · ${row.sourceTitle}` }));
  if (targetKind === "field_note_packet") return desk.packets.filter((row) => row.status === "draft").map((row) => ({ id: row.id, label: row.title }));
  return desk.actionTargets.filter((row) => row.targetKind === targetKind).map((row) => ({ id: row.id, label: targetLabel(row, t) }));
}

function historyTargetLabel(row, targets, copy) {
  if (row.targetKind === "field_note_block") {
    // Historical labels store the topic key followed by the original source title.
    return row.targetLabel.replace(/^[a-z0-9]+(?:-[a-z0-9]+)+(?= · )/u, issueLabel);
  }
  // Task review records store the chapter id followed by the task number. Chapter
  // ids are text (slugs such as "wor" or "c-1a2b3c4d5e", older ones UUIDs), so the
  // pattern takes any id without spaces.
  const taskReference = row.targetKind === "chapter_task"
    ? /^\S+ task #(\d+)$/.exec(row.targetLabel)
    : null;
  const memberReference = row.targetKind === "member_profile" && row.targetLabel === `Member ${row.targetId?.slice(0, 8)}`;
  if (!taskReference && !memberReference) return row.targetLabel;

  // The server's targetName is the current name under the same scope as the
  // action targets; this page's listed targets remain the fallback for an older server.
  const currentLabel = (typeof row.targetName === "string" ? row.targetName.trim() : "")
    || targets.find((target) => target.targetKind === row.targetKind && target.id === row.targetId)?.label?.trim();
  return currentLabel || (taskReference
    ? fill(copy.taskTitleUnavailable, { number: taskReference[1] })
    : copy.memberNameUnavailable);
}

const TARGET_KIND_LABELS = {
  en: { field_note_block: "Field Notes evidence", field_note_packet: "Evidence packet", member_case: "Worker issue", member_profile: "Worker profile" },
  es: { field_note_block: "Evidencia de Notas de campo", field_note_packet: "Paquete de evidencia", member_case: "Asunto de trabajador/a", member_profile: "Perfil de trabajador/a" },
};

const STATE_FIELD_LABELS = {
  en: { status: "Status", packetState: "Packet state", blocked: "Blocked", membershipStatus: "Membership", reviewRecorded: "Review recorded", yes: "Yes", no: "No", none: "None" },
  es: { status: "Estado", packetState: "Estado del paquete", blocked: "Bloqueado", membershipStatus: "Membresía", reviewRecorded: "Revisión registrada", yes: "Sí", no: "No", none: "Ninguno" },
};

function evidenceLabel(labels, value, unavailable) {
  return Object.hasOwn(labels, value) ? labels[value] : unavailable;
}

function targetKindLabel(lang, kind, t, unavailable) {
  if (kind === "chapter_task") return t("operations.evidence.chapterTask");
  return evidenceLabel(TARGET_KIND_LABELS[lang] ?? TARGET_KIND_LABELS.en, kind, unavailable);
}

// Only the fields the action changed, each as
// "Field: before → after"; a field it set for the first time shows its new
// value alone. An unknown field or value still reads as unavailable.
function stateChanges(previous, resulting, labels, lang, unavailable) {
  const fields = STATE_FIELD_LABELS[lang] ?? STATE_FIELD_LABELS.en;
  const known = ["status", "packetState", "blocked", "membershipStatus", "reviewRecorded"];
  const shown = (item) => item == null ? fields.none
    : typeof item === "boolean" ? (item ? fields.yes : fields.no)
    : typeof item === "string" ? evidenceLabel(labels, item, unavailable)
    : unavailable;
  const before = previous ?? {};
  const after = resulting ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const parts = keys.filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map((key) => {
    if (!known.includes(key)) return unavailable;
    if (!Object.hasOwn(before, key)) return `${fields[key]}: ${shown(after[key])}`;
    return `${fields[key]}: ${shown(before[key])} → ${Object.hasOwn(after, key) ? shown(after[key]) : fields.none}`;
  });
  return [...new Set(parts)].join(" · ");
}

// names, notes and labels come from people, so each slot is
// filled by a function, never a replacement string; a note holding "$&" or
// "$1" prints as written.
function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (slot, key) => (Object.hasOwn(values, key) ? String(values[key]) : slot));
}

function historyTitle(row, subject, copy) {
  return Object.hasOwn(copy.historyTitles, row.actionKey)
    ? fill(copy.historyTitles[row.actionKey], { subject })
    : fill(copy.historyUnknown, { action: copy.unavailableLabel, subject });
}

// A missing stamp prints nothing (Main printed the 1970 epoch for null); an
// unreadable one keeps Main's fallback, the stored text.
function formatStamp(lang, value, timeZone) {
  if (value === null || value === undefined || value === "") return "";
  return formatGroupMoment(value, lang, timeZone) || String(value);
}

export function AdministrativeEvidencePanel({ api, scopeKey = api }) {
  // The host supplies the authorization scope separately from adapters that
  // can be rebuilt for a language change. Only a new scope retires drafts.
  const [scope, setScope] = useState({ key: scopeKey, version: 0 });
  if (scope.key !== scopeKey) setScope({ key: scopeKey, version: scope.version + 1 });
  return <AdministrativeEvidenceWorkspace key={scope.version} api={api} />;
}

const NO_NOTE = { sourceTitle: "", sourceType: "document", provenance: "", issueKey: "", body: "", annotation: "" };
const NO_PACKET = { issueKey: "", title: "" };
const NO_ACTION = { actionKey: "", targetKind: "", targetId: "", note: "" };
function AdministrativeEvidenceWorkspace({ api }) {
  const { lang, t } = useLang();
  const organizationTimeZone = useGroupTimeZone();
  const c = COPY[lang] ?? COPY.en;
  const sourceTypes = SOURCE_TYPES[lang] ?? SOURCE_TYPES.en;
  const stateLabels = STATE_LABELS[lang] ?? STATE_LABELS.en;
  const [tab, setTab] = useRoutedTab("evidence", "notes");
  const [desk, setDesk] = useState(null);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [page, setPage] = useState(0);
  const [fieldNote, setFieldNote, noteSaved, noteKept] = useKeptDraft("evidence.note", NO_NOTE, {
    label: () => t("steward.leave.evidenceNote"),
    isEmpty: (value) => !["sourceTitle", "provenance", "issueKey", "body", "annotation"].some((key) => value[key].trim()),
  });
  const [packet, setPacket, packetSaved, packetKept] = useKeptDraft("evidence.packet", NO_PACKET, {
    label: () => t("steward.leave.evidencePacket"), isEmpty: (value) => !value.title.trim(),
  });
  const [action, setAction, actionSaved, actionKept] = useKeptDraft("evidence.action", NO_ACTION, {
    label: () => t("steward.leave.evidenceAction"), isEmpty: (value) => !value.note.trim(),
  });
  // The words sent stop being unsaved as soon as the write succeeded.
  const sendNote = async (work) => { await noteKept.save(work); noteSaved(fieldNote); };
  const sendPacket = async (work) => { await packetKept.save(work); packetSaved(packet); };
  const sendAction = async (work) => { await actionKept.save(work); actionSaved(action); };
  const earlierSave = noteKept.saving || packetKept.saving || actionKept.saving;
  const latestLoad = useRef(0);
  const active = useRef(true);
  const pendingFocusRef = useRef(null);
  const busyWriteRef = useRef(new Set());
  const pageRef = useRef(page);
  pageRef.current = page;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; latestLoad.current += 1; };
  }, []);

  const load = useCallback(async (nextPage) => {
    if (!active.current) return false;
    const requestId = ++latestLoad.current;
    setReloading(true); setError(false);
    try {
      const value = { ...EMPTY, ...(await api.loadAdministrativeEvidence(nextPage) ?? {}) };
      if (requestId === latestLoad.current) setDesk(value);
      return true;
    } catch {
      if (requestId === latestLoad.current) {
        setDesk(null);
        setError(true);
        return false;
      }
      return true;
    } finally {
      if (requestId === latestLoad.current) setReloading(false);
    }
  }, [api]);

  useEffect(() => {
    const timer = window.setTimeout(() => { load(page); }, 200);
    return () => { window.clearTimeout(timer); latestLoad.current += 1; };
  }, [load, page]);

  useKeptAgain("evidence.", () => load(pageRef.current));

  // Every evidence write shares one busy state, so they share one lock. Each
  // write awaits its refresh before busy clears, so none settles in the turn
  // it starts.
  function run(work) {
    return runBusyWrite(busyWriteRef, "evidence", () => runNow(work));
  }

  async function runNow(work) {
    if (busy || !active.current) return;
    pendingFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(true); setNotice(c.working);
    try {
      await work();
      if (!active.current) return;
      const refreshed = await load(pageRef.current);
      if (!active.current) return;
      setNotice(refreshed ? c.saved : c.savedRefreshFailed);
    }
    catch (error) {
      if (!active.current) return;
      await load(pageRef.current);
      if (!active.current) return;
      setNotice(saveMayHaveLanded(error) ? t("offline.unconfirmed") : c.failed);
    }
    finally { if (active.current) setBusy(false); }
  }

  // The workspace is a pending region and its controls are pending, so focus
  // stays where it was while a write runs (record 8435). A control that ends
  // unavailable after the write (a cleared form, an included row) may still
  // lose focus then; restore it unless the user moved it.
  useEffect(() => {
    if (busy) return;
    const target = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (target && target.isConnected && document.activeElement === document.body) {
      target.focus({ preventScroll: true });
    }
  }, [busy]);

  const selectedAction = useMemo(() => (desk?.actions ?? []).find((row) => row.actionKey === action.actionKey), [action.actionKey, desk]);
  const targets = useMemo(() => targetOptions(desk ?? EMPTY, selectedAction?.targetKind, selectedAction?.actionKey, t), [desk, selectedAction, t]);
  const packetIssueKeys = useMemo(() => [...new Set((desk?.fieldNoteBlocks ?? []).filter((row) => row.packetState === "included").map((row) => row.issueKey))].sort((a, b) => a.localeCompare(b)), [desk]);
  const packetIssueKey = packetIssueKeys.includes(packet.issueKey) ? packet.issueKey : "";
  const packetBlock = packetIssueKeys.length === 0 ? c.packetNeedsEvidence
    : !packetIssueKey ? c.packetNeedsIssue : !packet.title.trim() ? c.packetNeedsTitle : null;
  const actionBlock = !selectedAction ? c.chooseAction
    : targets.length === 0 ? c.noActionTargets : !targets.some((target) => target.id === action.targetId) ? c.chooseActionTarget : null;
  useEffect(() => {
    if (!selectedAction) return;
    const nextTargets = targetOptions(desk ?? EMPTY, selectedAction.targetKind, selectedAction.actionKey, t);
    setAction((current) => ({ ...current, targetKind: selectedAction.targetKind, targetId: current.targetKind === selectedAction.targetKind && nextTargets.some((row) => row.id === current.targetId) ? current.targetId : "" }));
  }, [desk, selectedAction, setAction, t]);

  return (
    <article id="admin-evidence-operations" className={`${PLANE_CARD_CLASS} xus-card xus-admin-evidence role-section-target`} tabIndex="-1">
      <header className="xus-cardhead">
        <span className="xus-glyph" aria-hidden="true"><FileSearch size={18} /></span>
        <div className="xus-cardhead__copy"><h2 className="xus-cardttl">{c.title}</h2><p className="xus-cardsub">{c.sub}</p></div>
      </header>
      <div className="xus-cardbody">
        <div className="workspace-subpages" role="group" aria-label={c.title}>
          {[["notes", c.notes], ["actions", c.actions]].map(([key, label]) => (
            <RoutedTabLink group="evidence" value={key} key={key} type="button" aria-pressed={tab === key} onClick={() => { setTab(key); setPage(0); }}>{label}</RoutedTabLink>
          ))}
        </div>
        {notice && <SpokenMessage className="xus-note" urgent={notice === c.failed}>{notice}</SpokenMessage>}
      </div>
      <BusyRegion className="xus-admin-evidence__workspace" pending={busy || earlierSave} aria-busy={busy || reloading}>
      {desk === null && !error && <div className="xus-cardbody xus-cardbody--divided" role="status"><p className="xus-note">{c.loading}</p></div>}
      {error && <div className="xus-cardbody xus-cardbody--divided"><p className="xus-note" role="alert">{c.unavailable}</p><button type="button" className="xus-btn" onClick={() => load(page)}>{c.retry}</button></div>}
      {desk && tab === "notes" && (
        <><div className="xus-cardbody xus-cardbody--divided"><form className="xus-form" onSubmit={(event) => { event.preventDefault(); run(() => sendNote(() => api.addFieldNoteEvidence(fieldNote))); }}><h3 className="xus-eyebrow xus-evidence-heading">{c.addNote}</h3><div className="xus-formgrid"><label className="xus-field">{c.sourceTitle}<input className="xus-input" required maxLength="200" value={fieldNote.sourceTitle} onChange={(e) => setFieldNote({ ...fieldNote, sourceTitle: e.target.value })} /></label><label className="xus-field">{c.sourceType}<select className="xus-input" value={fieldNote.sourceType} onChange={(e) => setFieldNote({ ...fieldNote, sourceType: e.target.value })}>{Object.keys(sourceTypes).map((value) => <option key={value} value={value}>{sourceTypes[value]}</option>)}</select></label><label className="xus-field">{c.provenance}<input className="xus-input" required maxLength="2000" value={fieldNote.provenance} onChange={(e) => setFieldNote({ ...fieldNote, provenance: e.target.value })} /></label><label className="xus-field">{c.issue}<input className="xus-input" required maxLength="120" value={fieldNote.issueKey} onChange={(e) => setFieldNote({ ...fieldNote, issueKey: e.target.value })} /></label></div><label className="xus-field">{c.body}<textarea className="xus-input" required maxLength="12000" value={fieldNote.body} onChange={(e) => setFieldNote({ ...fieldNote, body: e.target.value })} /></label><label className="xus-field">{c.annotation}<textarea className="xus-input" maxLength="4000" value={fieldNote.annotation} onChange={(e) => setFieldNote({ ...fieldNote, annotation: e.target.value })} /></label><BusyButton className="xus-btn xus-btn--go" pending={busy} disabled={!fieldNote.sourceTitle.trim() || !fieldNote.provenance.trim() || !fieldNote.issueKey.trim() || !fieldNote.body.trim()} disabledReason={t("admin.evidence.needsFields")}>{c.addNote}</BusyButton></form></div>
          {desk.fieldNoteBlocks.length === 0 && <div className="xus-cardbody"><p className="xus-note">{c.emptyNotes}</p></div>}
          {desk.fieldNoteBlocks.map((row) => <div className="xus-row" key={row.id}><div className="xus-rowmain"><strong className="xus-name">{issueLabel(row.issueKey)} · {row.sourceTitle}</strong><small className="xus-meta">{evidenceLabel(sourceTypes, row.sourceType, c.unavailableLabel)}</small><span className="xus-chiprow"><Chip tone={EVIDENCE_TONES.get(row.packetState) ?? "neutral"} size="compact" className="xus-chip" data-state={row.packetState}>{evidenceLabel(stateLabels, row.packetState, c.unavailableLabel)}</Chip></span><small className="xus-meta">{row.body}</small><dl className="xus-evidence-facts"><div><dt>{c.provenanceFact}</dt><dd>{row.provenance}</dd></div>{row.annotation && <div><dt>{c.annotationFact}</dt><dd>{row.annotation}</dd></div>}</dl></div><span className="xus-rowact"><BusyButton className="xus-btn" pending={busy} disabled={row.packetState === "included"} disabledReason={t("admin.evidence.included")} onClick={() => run(() => api.executeAdministrativeObjectAction({ targetKind: "field_note_block", targetId: row.id, actionKey: "include" }))}>{c.include}</BusyButton><BusyButton className="xus-btn" pending={busy} disabled={row.packetState === "excluded"} disabledReason={t("admin.evidence.excluded")} onClick={() => run(() => api.executeAdministrativeObjectAction({ targetKind: "field_note_block", targetId: row.id, actionKey: "exclude" }))}>{c.exclude}</BusyButton></span></div>)}
          <div className="xus-cardbody xus-cardbody--divided"><form className="xus-form" onSubmit={(event) => { event.preventDefault(); if (packetBlock) return; run(() => sendPacket(() => api.draftFieldNotePacket(packetIssueKey, packet.title))); }}><h3 className="xus-eyebrow xus-evidence-heading">{c.draftPacket}</h3><div className="xus-formgrid"><label className="xus-field">{c.issue}<select className="xus-input" required value={packetIssueKey} onChange={(e) => setPacket({ ...packet, issueKey: e.target.value })}><option value="" disabled>{c.issue}</option>{packetIssueKeys.map((issueKey) => <option key={issueKey} value={issueKey}>{packetIssueKeys.some((other) => other !== issueKey && issueLabel(other) === issueLabel(issueKey)) ? issueKey : issueLabel(issueKey)}</option>)}</select></label><label className="xus-field">{c.packetTitle}<input className="xus-input" required maxLength="200" value={packet.title} onChange={(e) => setPacket({ ...packet, title: e.target.value })} /></label></div><BusyButton className="xus-btn xus-btn--go" pending={busy} disabled={Boolean(packetBlock)} disabledReason={packetBlock}>{c.draftPacket}</BusyButton></form></div>
          {desk.packets.length === 0 && <div className="xus-cardbody"><p className="xus-note">{c.emptyPackets}</p></div>}{desk.packets.map((row) => <div className="xus-row" key={row.id}><div className="xus-rowmain"><strong className="xus-name">{row.title}</strong><small className="xus-meta">{issueLabel(row.issueKey)}</small><span className="xus-chiprow"><Chip tone={EVIDENCE_TONES.get(row.status) ?? "neutral"} size="compact" className="xus-chip" data-state={row.status}>{evidenceLabel(stateLabels, row.status, c.unavailableLabel)}</Chip></span><details><summary className="xus-meta">{c.packetContents}</summary><p className="xus-note">{row.body}</p></details></div><BusyButton className="xus-btn" pending={busy} disabled={row.status === "review_ready"} disabledReason={t("admin.evidence.ready")} onClick={() => run(() => api.executeAdministrativeObjectAction({ targetKind: "field_note_packet", targetId: row.id, actionKey: "mark_review_ready" }))}>{c.reviewReady}</BusyButton></div>)}</>
      )}
      {desk && tab === "actions" && (
        <><div className="xus-cardbody xus-cardbody--divided"><form className="xus-form" onSubmit={(event) => { event.preventDefault(); if (actionBlock) return; run(() => sendAction(() => api.executeAdministrativeObjectAction(action))); }}><div className="xus-formgrid"><label className="xus-field">{c.action}<select className="xus-input" required value={action.actionKey} onChange={(e) => setAction({ ...action, actionKey: e.target.value, targetKind: "", targetId: "" })}><option value="" disabled>{c.action}</option>{desk.actions.map((row) => <option key={`${row.targetKind}:${row.actionKey}`} value={row.actionKey}>{evidenceLabel(c.actionLabels, row.actionKey, c.unavailableLabel)}</option>)}</select></label><label className="xus-field">{c.target}<select className="xus-input" required value={action.targetId} onChange={(e) => setAction({ ...action, targetId: e.target.value })}><option value="" disabled>{c.target}</option>{targets.map((row) => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label><label className="xus-field">{c.note}<input className="xus-input" maxLength="1000" value={action.note} onChange={(e) => setAction({ ...action, note: e.target.value })} /></label></div><BusyButton className="xus-btn xus-btn--go" pending={busy} disabled={Boolean(actionBlock)} disabledReason={actionBlock}>{c.execute}</BusyButton></form></div><div className="xus-cardbody xus-cardbody--divided"><h3 className="xus-eyebrow xus-evidence-heading">{c.history}</h3>{desk.history.length === 0 && <p className="xus-note">{c.emptyHistory}</p>}</div>{desk.history.map((row) => { const changes = stateChanges(row.previousState, row.resultingState, stateLabels, lang, c.unavailableLabel); const subject = `${targetKindLabel(lang, row.targetKind, t, c.unavailableLabel)} · ${historyTargetLabel(row, desk.actionTargets, c)}`; return <div className="xus-row" key={row.id}><div className="xus-rowmain"><strong className="xus-name">{historyTitle(row, subject, c)}</strong>{changes && <small className="xus-meta">{changes}</small>}{row.note && <small className="xus-meta">{fill(c.historyNote, { note: row.note })}</small>}<small className="xus-meta">{formatStamp(lang, row.createdAt, organizationTimeZone) ? fill(c.historyBy, { actor: row.actorLabel, when: formatStamp(lang, row.createdAt, organizationTimeZone) }) : fill(c.historyByOnly, { actor: row.actorLabel })}</small></div></div>; })}</>
      )}
      {desk && (page > 0 || desk.hasNext?.[tab]) && <nav className="xus-cardbody xus-cardbody--divided xus-btnrow" aria-label={c.page.replace("{page}", page + 1)}><BusyButton type="button" className="xus-btn" pending={busy} disabled={page === 0} disabledReason={t("admin.firstPage")} onClick={() => setPage((value) => Math.max(0, value - 1))}>{c.previous}</BusyButton><span className="xus-note">{c.page.replace("{page}", page + 1)}</span><BusyButton type="button" className="xus-btn" pending={busy} disabled={!desk.hasNext?.[tab]} disabledReason={t("admin.lastPage")} onClick={() => setPage((value) => value + 1)}>{c.next}</BusyButton></nav>}
      </BusyRegion>
    </article>
  );
}
