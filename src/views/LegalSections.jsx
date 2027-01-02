import { Button } from "../components/Button.jsx";
import { LegalParagraphs } from "../components/LegalParagraphs.jsx";
import { LinkedText } from "../components/LinkedText.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { catalogue } from "../lib/i18n.js";
import { publicContact } from "../lib/publicContact.js";

// Only the separately stated assessment supplies the status. The introduction
// can mark it up if it repeats exactly that statement, including punctuation.
// A status is a word or two; a longer passage stays a sentence.
function assessment(body) {
  return body.match(/^([^:\n]+: )([^.\n]{1,40})\.\n\n(?=\S)/);
}

function Assessment({ match }) {
  return <>{match[1]}<span className="legal-status">{match[2]}</span><span className="visually-hidden">.</span></>;
}

export function StatementIntro({ text }) {
  const { t } = useLang();
  const match = assessment(t("legal.accessibilityStatement.status.body"));
  const prefix = match?.[0].trimEnd();
  if (!match || !text.startsWith(prefix)) return text;
  return <><Assessment match={match} />{text.slice(prefix.length)}</>;
}

function Table({ title, labels, children }) {
  // Keep table semantics when the narrow layout stacks cells.
  return <table className="legal-table legal-table--reader" role="table" aria-label={title}>
    <thead role="rowgroup"><tr role="row">
      {labels.map(label => <th key={label} role="columnheader" scope="col">{label}</th>)}
    </tr></thead>
    {children}
  </table>;
}

// Keep the original delimiters for selection and text search. Row and column
// boundaries already convey them visually and to assistive technology.
function Separator({ children }) {
  return <span className="visually-hidden" aria-hidden="true">{children}</span>;
}

function Rows({ rows, labels, status = false, exceptions = false }) {
  const gap = exceptions ? "\n\n" : "\n";
  return rows.map(([, subject, middle, detail], index) => (
    <tr role="row" key={index}>
      <th scope="row" role="rowheader" data-label={labels[0]}>
        <LinkedText text={subject} /><Separator>: </Separator>
      </th>
      <td role="cell" data-label={labels[1]}>
        {status ? <span className="legal-status">{middle}</span> : <span className="legal-table__cell"><LinkedText text={middle} /></span>}
        <Separator>{exceptions ? ". " : "; "}</Separator>
      </td>
      <td role="cell" data-label={labels[2]}>
        <span className="legal-table__cell"><LinkedText text={detail} /></span>{index < rows.length - 1 && <Separator>{gap}</Separator>}
      </td>
    </tr>
  ));
}

function Exceptions({ heading, body }) {
  const { t } = useLang();
  const [scope, ...entries] = body.split("\n\n");
  const rows = entries.map(entry => entry.match(/^([^:\n]+): ([^.\n]{1,40})\. (.+)$/));
  if (!scope || !rows.length || rows.includes(null)) return <LegalParagraphs text={body} />;
  const labels = [t("publicDocument.exceptions.area"), t("publicDocument.exceptions.status"), t("publicDocument.exceptions.finding")];
  return <>
    <p className="legal-paragraph"><LinkedText text={scope} />{"\n\n"}</p>
    <Table title={heading} labels={labels}>
      <tbody role="rowgroup"><Rows rows={rows} labels={labels} status exceptions /></tbody>
    </Table>
  </>;
}

function hasDeletionSteps(body, email, value) {
  const [first, second, ...rest] = body.split("\n");
  const [third, quoted, followUp] = email ? [rest[1], rest[0]] : rest;
  const numbered = /^1\. \S/.test(first) && /^2\. \S/.test(second) && /^3\. \S/.test(third);
  const complete = email ? rest.length === 2 : rest.length === 3 && /^\p{L}/u.test(followUp);
  const exact = quoted === "“" + value + "”" || quoted === "«" + value + "»";
  return numbered && complete && exact;
}

// Prose has no step markers: only accept the published paragraph for this
// language and section. Never derive the confirmation or subject from copy.
function DeletionSteps({ bodyKey, body }) {
  const { lang, t } = useLang();
  const email = bodyKey === "legal.deletionRequest.email.body";
  const value = email ? "Account deletion request" : "DELETE MY ACCOUNT";
  const prose = !body.includes("\n") && body === catalogue[lang]?.[bodyKey]
    && body.includes(" " + value + (email ? ", " : ". "));
  if (email && !publicContact("owner")) return <LegalParagraphs text={body} />;
  if (body.indexOf(value) !== body.lastIndexOf(value) || (!prose && !hasDeletionSteps(body, email, value))) {
    return <LegalParagraphs text={body} />;
  }
  return <>
    <LegalParagraphs text={body} copyValue={value} />
    <Button as="a" variant="secondary" href={email
      ? publicContact("owner").href + "?subject=" + encodeURIComponent(value)
      : "/m/organize/governance"}>
      {email ? t("publicDocument.emailPrivacy") : t("publicDocument.openDataRights")}
    </Button>
  </>;
}

function SectionBody({ section }) {
  const { bodyKey, body } = section;
  if (bodyKey === "legal.deletionRequest.inApp.body" || bodyKey === "legal.deletionRequest.email.body") {
    return <DeletionSteps bodyKey={bodyKey} body={body} />;
  }
  if (bodyKey === "legal.accessibilityStatement.exceptions.body") return <Exceptions {...section} />;
  if (bodyKey === "legal.accessibilityStatement.status.body") {
    const match = assessment(body);
    if (match) return <>
      <p className="legal-paragraph"><Assessment match={match} />{"\n\n"}</p>
      <LegalParagraphs text={body.slice(match[0].length)} />
    </>;
  }
  if (bodyKey === "legal.accessibilityStatement.evaluation.body" && body.includes("\n\n")) {
    const entries = body.split("\n\n");
    return <ul className="legal-evaluations">
      {entries.map((entry, index) => <li key={index}>
        <LegalParagraphs text={entry} />{index < entries.length - 1 && "\n\n"}
      </li>)}
    </ul>;
  }
  return <LegalParagraphs text={body} />;
}

const balanced = (text) => text.split("(").length === text.split(")").length;

// The schedule starts each group with "Data: period; outcome." lines.
// Everything after the first non-row (including any undelimited prose)
// remains a note. Never infer periods from sentences or insert extra rows.
function scheduleGroup(section) {
  const rows = [];
  for (const line of section.body.split("\n")) {
    const match = line.match(/^([^:]+): ([^;]+); (.+)$/);
    // A semicolon inside parentheses is part of the period, not a column.
    if (!match || !match.slice(1).every(balanced)) break;
    rows.push(match);
  }
  if (!rows.length) return null;
  const end = rows.map(row => row[0]).join("\n").length;
  const tail = section.body.slice(end);
  const gap = tail.match(/^\n*/)[0];
  return { ...section, rows, gap, notes: tail.slice(gap.length) };
}

function Schedule({ groups }) {
  const { t } = useLang();
  const labels = [t("publicDocument.schedule.data"), t("publicDocument.schedule.period"), t("publicDocument.schedule.outcome")];
  return <Table title={t("legal.retention.title")} labels={labels}>
    {groups.map(({ id, heading, bodyKey, rows, gap, notes }) => (
      <tbody key={id} id={id} role="rowgroup" aria-labelledby={id + "-heading"}>
        <tr role="row"><td role="cell" colSpan={3}><h2 id={id + "-heading"}>{heading}</h2></td></tr>
        <Rows rows={rows} labels={labels} status={bodyKey === "legal.instrument.retention.contractEnd.body"} />
        {gap && <tr role="row"><td role="cell" colSpan={3}>
          <Separator>{gap}</Separator><LegalParagraphs text={notes} />
        </td></tr>}
      </tbody>
    ))}
  </Table>;
}

export function LegalSections({ sections }) {
  // One of the old summary paragraphs already looks like a row. Keep
  // ordinary prose until every schedule group supplies the row format.
  const groups = sections.at(-1)?.bodyKey === "legal.instrument.acceptance.body" ? sections.slice(0, -1) : sections;
  const schedule = groups.length > 0 && groups.every(section => /^legal\.(?:instrument\.)?retention\.\w+\.body$/.test(section.bodyKey))
    ? groups.map(scheduleGroup) : [];
  const ready = schedule.length > 0 && !schedule.includes(null);
  return <>
    {ready && <Schedule groups={schedule} />}
    {(ready ? sections.slice(groups.length) : sections).map(section =>
      <section id={section.id} key={section.id}>
        <h2>{section.heading}</h2>
        <SectionBody section={section} />
      </section>)}
  </>;
}
