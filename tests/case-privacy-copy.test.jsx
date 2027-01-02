// @vitest-environment jsdom
// BUG-UG-CASE-PRIVACY-COPY-MISSTATES-READERS-20261106 (#7194). A staff
// case note is stored on the member's own member_case_updates row, so the
// member reads it word for word; case documents open to the member's steward
// and, by default, every steward in the chapter's grievance scope. The copy
// must name those readers and never call a case note private.
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseNoteComposer } from "../src/components/CaseMentions.jsx";
import { StewardCaseNoteForm } from "../src/features/caseNotes/StewardCaseNotes.jsx";
import { CaseNoteReaders } from "../src/components/CaseNoteReaders.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { latestFnBody, migrationFiles, stripComments } from "./helpers/migration.js";

afterEach(cleanup);

const en = catalogue.en;
const es = catalogue.es;
const t = (key, vars = {}) => en[key].replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ""));
const wrap = (ui, lang = "en") => render(<LanguageProvider lang={lang}>{ui}</LanguageProvider>);
// The notices name exactly the readers of the live rule. An issue row, its
// notes and its documents are all read through private.chapter_case_readable:
//   two-step sign-in AND member_case_row_visible AND (one of four reader arms).
// member_case_row_visible's own list (the officer roles, an access grant) only
// lifts a restriction inside that AND; it adds no reader. A change to any of
// the bodies below must come with a review of every notice.
const flat = (sql) => sql.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim().toLowerCase();
const functionQuery = (name) => {
  const body = flat(latestFnBody(name));
  const query = body.match(/\$function\$ (?:begin return \()?\s*(?:select )?([\s\S]+?)\s*(?:\); end;)?\s*\$function\$/)?.[1];
  if (!query) throw new Error(`no query body for ${name}`);
  return query.replace(/;$/, "").trim();
};
// The phone writes some of the same readers in its own words; every fact is
// compared after they are put in the website's.
const webWords = (text) => [
  ["lets Guide read", "lets the Guide read"], ["turns off committee access", "turns off committee member access"],
  ["unit or campaign committee", "unit or campaign committee"],
].reduce((words, [from, to]) => words.replaceAll(from, to), text);
// Split at a keyword that is not inside parentheses.
const splitTop = (expression, keyword) => {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < expression.length; at += 1) {
    const char = expression[at];
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (depth === 0 && expression.startsWith(` ${keyword} `, at)) {
      parts.push(expression.slice(start, at).trim());
      start = at + keyword.length + 2;
    }
  }
  parts.push(expression.slice(start).trim());
  return parts;
};
const unwrap = (expression) => expression.startsWith("(") && expression.endsWith(")") ? expression.slice(1, -1).trim() : expression;
const latestPolicy = (name, table) => {
  const pattern = new RegExp(`(?:create|alter) policy ${name} on public\\.${table}\\b[\\s\\S]*?;`, "gi");
  let last = null;
  for (const file of migrationFiles()) {
    for (const match of stripComments(file.sql).matchAll(pattern)) last = { file: file.name, sql: flat(match[0]) };
  }
  return last;
};

describe("case disclosures follow private.chapter_case_readable", () => {
  it("reads rows, notes, documents and document bytes through the same rule", () => {
    for (const [name, table] of [
      ["member_cases_select", "member_cases"],
      ["chapter_access_scope", "member_cases"],
      ["member_case_updates_select", "member_case_updates"],
      ["member_case_files_select_owner_or_coordinator", "member_case_files"],
    ]) {
      expect(latestPolicy(name, table)?.sql, `${name} on ${table}`).toContain("private.chapter_case_readable(");
    }
    expect(latestPolicy("chapter_access_scope", "member_cases").sql).toContain("as restrictive for all");
    expect(functionQuery("private.can_read_member_case_object")).toContain("private.chapter_case_readable(c)");
  });

  it("admits four reader arms behind the restriction and identity narrowing", () => {
    const [mfa, narrowing, readers, ...rest] = splitTop(functionQuery("private.chapter_case_readable"), "and");
    expect([mfa, narrowing, rest]).toEqual(["private.mfa_satisfied()", "private.member_case_row_visible(p_case)", []]);
    const arms = splitTop(unwrap(readers), "or");
    expect(arms).toEqual([
      "p_case.user_id=(select auth.uid())",
      // an assigned Steward reads it while an active member of the case's organization.
      "(p_case.steward_user_id=(select auth.uid()) and public.member_has_role(array['steward']) and (p_case.organization_id is null or private.engagement_user_in_organization(p_case.organization_id,p_case.steward_user_id)))",
      // a coordinator is judged by the case's own chapter.
      "private.coordinator_covers_case(p_case)",
      // a chapter with no policy row reads as steward reading off.
      expect.stringMatching(/^\(not p_case\.is_restricted and coalesce\(\(select policy\.steward_grievances .*\),false\) and private\.chapter_grievance_steward_scope\(p_case\.chapter_id,p_case\.user_id\)\)$/),
    ]);
  });

  it("lets the officer roles and a case access grant only lift a restriction", () => {
    const [identity, lifts, ...rest] = splitTop(functionQuery("private.member_case_row_visible"), "and");
    expect([identity, rest]).toEqual(["private.case_scope_and_identity_allowed(p_case)", []]);
    // Admin and VP lift a restriction; an Advisor no longer does.
    const roles = ["admin", "vp"].map(role => "'" + role + "'").join(",");
    expect(splitTop(unwrap(lifts), "or")).toEqual([
      "not p_case.is_restricted",
      "p_case.user_id = (select auth.uid())",
      "(p_case.steward_user_id = (select auth.uid()) and public.member_has_role(array['steward']))",
      "p_case.coordinator_user_id = (select auth.uid())",
      "private.has_organization_role(p_case.organization_id, array[" + roles + "])",
      "private.casework_actor_has_active_grant(p_case.id)",
    ]);
  });

  it("covers members through the whole chapter, their unit or committee, or the local", () => {
    const scope = functionQuery("private.chapter_grievance_steward_scope");
    const coverage = scope.match(/and \((private\.chapter_organization_role_allowed\(p_chapter,array\['steward'\]\)[\s\S]*)\)\)$/)?.[1];
    const arms = splitTop(coverage ?? "", "or");
    expect(arms.slice(0, 3)).toEqual([
      "private.chapter_organization_role_allowed(p_chapter,array['steward'])",
      "private.member_has_chapter_role(p_chapter,array['steward'])",
      "private.actor_role_covers_member((select auth.uid()),p_chapter,'steward',p_target,true)",
    ]);
    expect(arms).toHaveLength(4);
    expect(arms[3]).toContain("policy.steward_breadth='local' and policy.steward_grievances");
  });

  const native = JSON.parse(readFileSync("apps/mobile/src/lib/nativeUiSpanish.json", "utf8"));
  const phone = (file, start) => {
    const source = readFileSync(`apps/mobile/${file}`, "utf8");
    const english = Object.keys(native).find((key) => key.startsWith(start) && source.includes(key));
    return [file, webWords(english), webWords(native[english])];
  };
  const web = (key) => [key, en[key], es[key]];
  const caseScreen = phone("app/issue/[id].tsx", "You, the committee member assigned to your issue and campaign leads who cover you");
  const workerNotices = [web("caseNotes.memberDocumentsHelp"), web("compass.actions.caseNoteHelp"), caseScreen];
  const staffNotices = [web("caseNotes.noteAudience"), web("caseNotes.bulkNoteAudience"), web("caseNotes.staffDocumentsHelp"),
    phone("src/features/StewardCaseNoteCard.tsx", "Notes go into the issue history.")];

  // One phrase per reader arm of chapter_case_readable, then the restriction.
  const shared = (english, spanish, you) => {
    const [who, whoEs] = you ? ["you", "te cubre"] : ["the worker", "cubre al trabajador"];
    expect(english).toContain(`Unless campaign leadership turns off committee member access to issues, so can committee members who cover ${who}`);
    expect(english).toMatch(/whole campaign, committee members of (?:your|the worker's) unit or campaign committee, and committee members in other campaigns of (?:your|the) organization whose campaign lets them see issues across the organization\./);
    expect(english).toMatch(new RegExp(`If a campaign lead restricts the issue, those committee members lose access\\. A campaign lead who covers ${who} keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue\\.`, "i"));
    expect(spanish).toContain("Salvo que la dirección de la campaña desactive el acceso de miembros del comité a los asuntos, también pueden hacerlo quienes");
    expect(spanish).toMatch(/otras campañas de (?:la|tu) organización que les permiten ver los asuntos de toda la organización\./);
    expect(spanish).toContain("Si cualquier líder de campaña restringe el asunto, quienes");
    expect(spanish).toContain(`Cada líder de campaña que ${whoEs} solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.`);
    // The officer roles and an access grant add no reader of their own.
    expect(english).not.toMatch(/So can people with the Advisor|anyone given access to this issue/);
    expect(spanish).not.toMatch(/También pueden hacerlo las personas con el rol|quienes tengan permiso para acceder/);
  };

  it.each(workerNotices)("%s names the worker's readers in both languages", (_, english, spanish) => {
    expect(english).toMatch(/You, the committee member assigned to your issue and campaign leads who cover you can (?:read|open) /);
    expect(spanish).toMatch(/Tú, quien tenga tu asunto asignado como miembro del comité y cada líder de campaña que te cubre pueden (?:leer|abrir) /);
    shared(english, spanish, true);
  });

  it.each(staffNotices)("%s names the worker's readers for staff in both languages", (_, english, spanish) => {
    expect(english).toMatch(/[Tt]he worker, the committee member assigned to the issue and campaign leads who cover the worker can (?:read|open) /);
    expect(spanish).toMatch(/el trabajador, quien tenga el asunto asignado como miembro del comité y cada líder de campaña que cubre al trabajador/i);
    shared(english, spanish, false);
  });

  it("distinguishes access to staff issue details from seeing the identity mark", () => {
    const visibility = functionQuery("public.get_grievance_identity_visibility");
    expect(visibility).toContain("private.chapter_case_readable(c)");
    expect(visibility).not.toContain("private.casework_staff_can_access(");
    expect(functionQuery("public.casework_desk_case_details")).not.toContain("private.case_identity_privacy");
    expect(visibility).toContain("'private',exists(select 1 from private.case_identity_privacy");
    const identity = functionQuery("private.actor_case_scope_and_identity_allowed");
    expect(identity).toMatch(/not exists\(select 1 from private\.case_identity_privacy [^)]+\) or \(p_case\.steward_user_id=p_actor and/);
    for (const [, english, spanish] of [workerNotices[0], caseScreen, ...staffNotices]) {
      expect(english).toContain("Staff can see issue details without seeing whether the assigned committee member has hidden");
      expect(english).toContain("other committee members cannot open the issue just because they cover");
      expect(spanish).toMatch(/El personal puede ver los datos del asunto sin saber si quien tiene (?:el|tu) asunto asignado como miembro del comité ocultó/);
      expect(spanish).toContain("nadie más con el rol de miembro del comité puede abrir el asunto solo por");
    }
  });

  // casework_case_history, casework_desk_case_details and the Guide's issue
  // context answer through private.casework_staff_can_access, which an Advisor,
  // Admin or campaign chair of the organization (and the issue's campaign lead)
  // passes. With the organization's narrative switch on, the Guide's context
  // returns the three latest notes.
  const guideNotes = [
    /If the organization lets the Guide read issue notes, people with the Advisor, Admin or campaign chair role in the organization and the issue['’]s campaign lead can also see the issue['’]s three latest notes \(the Advisor role only while it is not restricted\)\./,
    "Si la organización permite que la Guía lea las notas de los asuntos, las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización y quien sea líder de campaña del asunto también pueden ver las tres notas más recientes del asunto (con el rol de Asesor/a, solo mientras no esté restringido).",
  ];

  it("pins the Guide note read the notices disclose", () => {
    const context = functionQuery("public.get_compass_case_context");
    expect(context).toContain("private.casework_can_read(c.id)");
    expect(context).toContain("'features.ai_assistant.case_context_includes_narrative'");
    expect(context).toMatch(/'notes', coalesce\(\([\s\S]*from public\.member_case_updates u[\s\S]*limit 3/);
    expect(functionQuery("private.casework_can_read")).toContain("private.casework_staff_can_read(p_case_id)");
    expect(functionQuery("private.casework_staff_can_read")).toContain("private.casework_staff_can_access(p_case_id)");
  });

  it.each([...staffNotices.filter(([key]) => !/Documents/.test(key)), workerNotices[1]])("%s discloses the Guide note read", (_, english, spanish) => {
    expect(english).toMatch(guideNotes[0]);
    expect(spanish).toContain(guideNotes[1]);
  });

  it("keeps the Guide note read out of the document notices", () => {
    for (const key of ["caseNotes.memberDocumentsHelp", "caseNotes.staffDocumentsHelp"]) {
      expect(en[key]).not.toContain("Guide");
      expect(es[key]).not.toContain("Guía");
    }
  });

  it("says on the phone's issue screen that officers and the issue's campaign lead see details and history", () => {
    expect(functionQuery("public.casework_desk_case_details")).toContain("private.casework_staff_can_access(c.id)");
    expect(functionQuery("private.casework_history_versions")).toContain("private.casework_staff_can_access(p_case_id)");
    const access = functionQuery("private.casework_staff_can_access");
    expect(access).toContain("private.actor_has_chapter_staff_role((select auth.uid()),c.chapter_id)");
    expect(access).toContain("private.has_organization_role(c.organization_id,array['advisor','admin','vp'])");
    const [, english, spanish] = caseScreen;
    expect(english).toMatch(/People with the Advisor, Admin or campaign chair role in the organization and the issue's campaign lead can see the issue's details and history, even when it is restricted \(the Advisor role only while it is not restricted\)\./i);
    expect(spanish).toContain("pueden ver los datos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido).");
    expect(english).not.toMatch(/but not its notes/);
  });

  it("gives bulk and macro notes the per-issue wording", () => {
    for (const path of ["src/components/CaseBulkActions.jsx", "src/components/CaseMacroEditor.jsx"]) {
      const source = readFileSync(path, "utf8");
      expect(source).toContain("<CaseNoteReaders t={t} many />");
      expect(source).not.toMatch(/caseNotes\.(?:bulkN|n)oteAudience/);
    }
    for (const table of [en, es]) {
      const view = render(<CaseNoteReaders t={(key) => table[key]} many />);
      for (const key of ["caseNotes.bulkNoteReaders", "caseNotes.notePrivate"]) expect(screen.getByText(table[key])).toBeVisible();
      const whole = screen.getByText(table["caseNotes.bulkNoteAudience"]);
      expect(whole).not.toBeVisible();
      whole.closest("details").open = true;
      expect(whole).toBeVisible();
      expect(screen.queryByText(table["caseNotes.noteReaders"])).toBeNull();
      view.unmount();
    }
    // The same readers, in the same words, as for one issue.
    expect(en["caseNotes.bulkNoteReaders"]).toBe("Each issue gets its own copy of the note, and who can read it depends on that issue. On each issue, "
      + en["caseNotes.noteReaders"].replace("The worker", "the worker").replace("read this note", "read it"));
    expect(es["caseNotes.bulkNoteReaders"]).toBe("Cada asunto recibe su propia copia de la nota, y quién puede leerla depende de ese asunto. En cada asunto, pueden leerla "
      + es["caseNotes.noteReaders"].replace("Pueden leer esta nota: ", ""));
  });
});

describe("case note composers say who reads the note", () => {
  // One sentence stands there; every sentence of the notice opens under it.
  const namesTheReaders = (table) => {
    for (const key of ["caseNotes.noteReaders", "caseNotes.notePrivate"]) expect(screen.getByText(table[key])).toBeVisible();
    const notice = screen.getByText(table["caseNotes.noteAudience"]);
    expect(notice).not.toBeVisible();
    const fold = notice.closest("details");
    expect(fold.querySelector("summary")).toHaveTextContent(table["caseNotes.noteReadersDetails"]);
    fold.open = true;
    expect(notice).toBeVisible();
  };

  it("names every kind of reader in one sentence, in English and Spanish, as the phones do", () => {
    const phone = JSON.parse(readFileSync("apps/mobile/src/lib/nativeUiSpanish.json", "utf8"));
    expect(en["caseNotes.noteReaders"]).toBe("The worker, the committee member assigned to the issue, the campaign leads and committee members who cover the worker and, if the organization lets the Guide read issue notes, the issue's campaign lead and people with the Advisor, Admin or campaign chair role can read this note.");
    const said = new Map(Object.entries(phone).map(([english, spanish]) => [webWords(english), webWords(spanish)]));
    for (const key of ["caseNotes.noteReaders", "caseNotes.noteReadersDetails", "caseIntake.wizard.privacySummary"]) expect(said.get(en[key])).toBe(es[key]);
    expect(es["caseNotes.noteReaders"]).toContain("si la organización permite que la Guía lea las notas de los asuntos, quien sea líder de campaña del asunto y las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña.");
  });

  // The campaign lead's plain note form, without mentions, was the last
  // one with the whole notice in view.
  it("shows the whole notice in no note form, only behind its control", () => {
    const shown = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".jsx") && readFileSync(`src/${path}`, "utf8").includes('"caseNotes.noteAudience"'));
    expect(shown.map((path) => path.replaceAll("\\", "/"))).toEqual(["components/CaseNoteReaders.jsx"]);
  });

  it("never calls a case note private in English or Spanish", () => {
    for (const key of ["caseNotes.staffNoteLabel", "caseNotes.memberNotePlaceholder"]) {
      expect(en[key]).not.toMatch(/private/i);
      expect(es[key]).not.toMatch(/privad[ao]/i);
    }
    expect(en["caseNotes.staffNoteLabel"]).toBe("Issue note");
    expect(es["caseNotes.staffNoteLabel"]).toBe("Nota del asunto");
  });

  it("points staff-only notes to private reminders", () => {
    expect(en["caseNotes.noteAudience"]).toContain("Keep anything only you should see in My private reminders.");
    expect(es["caseNotes.noteAudience"]).toContain("Guarda lo que solo tú debes ver en Mis recordatorios privados.");
    expect(en["caseNotes.noteAudience"]).toContain(en["caseworkDeadlines.private.title"]);
    expect(es["caseNotes.noteAudience"]).toContain(es["caseworkDeadlines.private.title"]);
  });

  it("shows the readers under the coordinator composer", () => {
    render(<CaseNoteComposer caseId="case-a" candidates={[]} onSubmit={vi.fn()} t={t} />);
    expect(screen.getByLabelText("Issue note")).toBeInTheDocument();
    namesTheReaders(en);
  });

  it("shows the readers under the steward composer in Spanish", () => {
    wrap(<StewardCaseNoteForm caseId="case-a" onAdd={vi.fn()} />, "es");
    namesTheReaders(es);
  });
});

describe("case document help names the real audience", () => {
  it("never calls a document private", () => {
    expect(en["caseNotes.memberDocumentsHelp"]).not.toMatch(/private/i);
    expect(es["caseNotes.memberDocumentsHelp"]).not.toMatch(/privad[ao]s?/i);
  });
});

// The worker's issue window keeps the whole document notice folded under one
// line, above the tabs. The issue's own readers are named beside it and a
// note's readers before the note form, each with the three things that end a
// covering committee member's read and what a restriction leaves a covering
// campaign lead.
describe("the worker's issue window names the readers of the issue, its notes and its documents", () => {
  const KEYS = ["mcases.caseAccess", "mcases.accessSummary", "mcases.noteAccess"];
  const covering = [
    "you, the committee member assigned to your issue, and the campaign leads and committee members who cover you. Committee members who cover you lose that access if campaign leadership turns off committee member access to issues, a campaign lead restricts the issue, or the committee member assigned to your issue has hidden your identity. If the issue is restricted, a campaign lead who covers you keeps access only as the issue’s campaign lead, with the Admin or campaign chair role in the issue’s organization, or with access given to this issue.",
    "tú, quien tenga tu asunto asignado como miembro del comité y cada líder de campaña o miembro del comité que te cubre. Cada miembro del comité que te cubre pierde ese acceso si la dirección de la campaña desactiva el acceso de miembros del comité a los asuntos, si cualquier líder de campaña restringe el asunto o si quien tiene tu asunto asignado como miembro del comité ocultó tu identidad. Si el asunto está restringido, cada líder de campaña que te cubre solo conserva el acceso si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña en la organización del asunto o si recibió acceso a este asunto.",
  ];
  const overdue = [
    "If your issue is listed as overdue in the campaign overview, your campaign’s Admin and campaign chair can see its reference, step and deadline, but not its title or your name.",
    "Si tu asunto figura en la lista de plazos vencidos del resumen de la campaña, quienes tienen el rol de Administrador/a o la presidencia de tu campaña pueden ver la referencia, el paso y la fecha límite, pero no el título ni tu nombre.",
  ];

  it("names the same covering readers, with the same limits, in all three lines", () => {
    for (const key of KEYS) {
      expect(en[key]).toContain(covering[0]);
      expect(es[key]).toContain(covering[1]);
    }
    expect(en["mcases.accessSummary"]).toBe("Who can open your documents: " + covering[0]);
    expect(es["mcases.accessSummary"]).toBe("Quién puede abrir tus documentos: " + covering[1]);
  });

  it("says that officers and the issue's campaign lead see the issue's details and history", () => {
    expect(en["mcases.caseAccess"]).toContain("People with the Advisor, Admin or campaign chair role in the organization and the issue’s campaign lead can see the issue’s details and history, even when it is restricted (the Advisor role only while it is not restricted).");
    expect(es["mcases.caseAccess"]).toContain("pueden ver los datos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido).");
  });

  it("says before a note is written who reads notes, with the Guide read of the three latest", () => {
    expect(en["mcases.noteAccess"]).toContain("If the organization lets the Guide read issue notes, people with the Advisor, Admin or campaign chair role in the organization and the issue’s campaign lead can also see the issue’s three latest notes (the Advisor role only while it is not restricted).");
    expect(es["mcases.noteAccess"]).toContain("también pueden ver las tres notas más recientes del asunto (con el rol de Asesor/a, solo mientras no esté restringido).");
    for (const words of ["campaign lead", "committee member assigned", "if the organization lets the Guide read issue notes", "Advisor, Admin or campaign chair"]) expect(en["mcases.noteOneLine"]).toContain(words);
    for (const words of ["líder de campaña", "asignado como miembro del comité", "si la organización permite que la Guía lea las notas de los asuntos", "Asesor/a, Administrador/a o presidencia de campaña"]) expect(es["mcases.noteOneLine"]).toContain(words);
    // The officer roles stand after the condition, never as plain readers.
    expect(en["mcases.noteOneLine"].indexOf("Guide")).toBeLessThan(en["mcases.noteOneLine"].indexOf("Advisor"));
    expect(es["mcases.noteOneLine"].indexOf("Guía")).toBeLessThan(es["mcases.noteOneLine"].indexOf("Asesor/a"));
  });

  it("names every group of readers in the one line above the fold", () => {
    expect(en["mcases.accessOneLine"]).toBe("You, the committee member assigned to your issue and its campaign lead, the campaign leads and committee members who cover you, and people with the Advisor, Admin or campaign chair role in the organization can see this issue; not all of them can open your documents.");
    expect(es["mcases.accessOneLine"]).toBe("Pueden ver este asunto tú, quien tenga tu asunto asignado como miembro del comité, quien sea líder de campaña del asunto, cada líder de campaña o miembro del comité que te cubre y las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización; no todas pueden abrir tus documentos.");
  });

  it("names the outcome's readers as the database has them: coordinators through the table, the assigned Steward through one function", () => {
    const table = latestPolicy("member_case_outcomes_select", "member_case_outcomes").sql;
    expect(table).toContain("private.coordinator_covers_case_id(case_id)");
    expect(table).not.toContain("'steward'");
    const outcome = flat(latestFnBody("public.get_steward_case_outcome"));
    expect(outcome).toContain("private.steward_message_source('member_share', p_case_id)");
    expect(outcome).not.toContain("summary");
    expect(flat(latestFnBody("private.steward_message_source"))).toContain("c.steward_user_id = (select auth.uid())");
  });

  it("tells the worker what the campaign overview shows of an overdue issue, never a name or a title", () => {
    const overview = functionQuery("public.get_vp_overview");
    expect(overview).toContain("private.member_has_chapter_role(caller_chapter, array['admin', 'vp'])");
    const attention = overview.slice(overview.indexOf("'id', s.id"), overview.indexOf("else active_grievances := 0"));
    expect(attention).toContain("'reference', s.reference, 'step', s.step, 'stepname', s.step_name, 'deadline', s.deadline)");
    expect(attention).not.toContain("membername");
    expect(attention).not.toContain("s.title");
    expect(readFileSync("src/views/VpView.jsx", "utf8")).not.toContain("item.memberName");
    expect(en["mcases.caseAccess"]).toContain(overdue[0]);
    expect(es["mcases.caseAccess"]).toContain(overdue[1]);
    for (const key of ["mcases.accessSummary", "mcases.noteAccess"]) {
      expect(en[key]).not.toMatch(/overdue/);
      expect(es[key]).not.toMatch(/vencid/);
    }
  });

  it("never calls the issue, a note or a document private", () => {
    for (const key of KEYS) for (const table of [en, es]) expect(table[key]).not.toMatch(/private|privad[ao]|only you|solo tú/i);
  });

  it("keeps the whole document notice inside the fold, once, above the tabs, and the note line before the note form", () => {
    const source = readFileSync("src/views/CasesView.jsx", "utf8");
    expect(source.match(/t\("caseNotes\.memberDocumentsHelp"\)/g)).toHaveLength(1);
    expect(source).toMatch(/<p className="mcases-access__summary">\{t\("mcases\.accessOneLine"\)\}<\/p>\s*<details className="mcases-access__details">\s*<summary>\{t\("mcases\.accessDetails"\)\}<\/summary>\s*<p>\{t\("mcases\.caseAccess"\)\}<\/p>\s*<p>\{t\("mcases\.accessSummary"\)\}<\/p>\s*<p>\{t\("caseNotes\.memberDocumentsHelp"\)\}<\/p>\s*<\/details>/);
    expect(source.indexOf('t("caseNotes.memberDocumentsHelp")')).toBeLessThan(source.indexOf('role="tablist"'));
    expect(source.match(/t\("mcases\.noteAccess"\)/g)).toHaveLength(1);
    expect(source).toMatch(/\{t\("mcases\.noteOneLine"\)\}<\/p>\s*<details className="mcases-access__details"><summary>\{t\("caseNotes\.noteReadersDetails"\)\}<\/summary><p>\{t\("mcases\.noteAccess"\)\}<\/p><\/details><\/div>\s*<form ref=\{noteForm\} className="thread-composer" onSubmit=\{addUpdate\}>/);
  });
});

// The legacy keys (coordinator.noteBody "Private case note", cases.documentsHelp,
// cases.addNotePlaceholder) stay in src/lib/i18n.js and es.js until those files
// can change outside a legal release in the mobile lane; no screen may read them.
describe("no case screen reads the old private wording", () => {
  // The alternate case desk's field note is left out of this edition.
  it.each([
    "src/components/CaseMentions.jsx", "src/components/CaseMacroEditor.jsx", "src/components/CaseBulkActions.jsx",
    "src/views/CoordinatorView.jsx", "src/views/CasesView.jsx", "src/features/caseNotes/StewardCaseNotes.jsx",
  ])("%s uses the corrected keys", (path) => {
    expect(readFileSync(path, "utf8")).not.toMatch(/"(?:coordinator\.noteBody|cases\.documentsHelp|cases\.addNotePlaceholder)"/);
  });
});
