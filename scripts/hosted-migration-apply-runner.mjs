#!/usr/bin/env node
// Audited hosted migration apply runner. Applies ONE
// migration (exact commit bytes, sha256 pinned) with a reviewed, hash-approved
// state delta, in one exact-history transaction per target. Copy this file into a
// per-migration run directory as runner.mjs beside lifecycle-cte.sql,
// state-select.sql, the migration file and env.json:
//   {merge, pin, file, pr, initial: {sample, production}, pre_latest}
// and, only in a rehearsal-only batch kit, prior: {files: [{file, pin}], pre_state_sha256, state_sha256}
// beside the earlier files and prior-state.json (checkPrior below).
// Phases, one per invocation: --preflight, --rehearse (same wrapper, ends in
// ROLLBACK, writes DELTA.json), --approve <DELTA.json sha256> (only the delta that
// the recorded preflight and rehearsal still produce), --apply (commits
// only if the pre-state hash equals the preflight and the post-state hash equals
// the rehearsal), --verify (independent read-only read-back, writes the receipt).
// --reuse <dry-run kit directory> may take the place of --rehearse (#15779): it
// takes over the rehearsal of a dry run that ran the same bytes with the same
// tool on the same state less than 30 minutes ago (rehearsalReuseRefusal), and
// refuses, writing nothing, in every other case; --rehearse then runs as usual.
//
//   node runner.mjs <phase> <sample|production> [approve-sha256 | dry-run kit directory]
//     [--out-of-order-allowance sample:<14-digit stamp>]
//
// The history check requires exactly one appended row: count + 1, latest_version
// equal to the applied stamp, every earlier row unchanged. The only exception is
// --out-of-order-allowance (#6434). It names ONE stamp
// and ONE environment, SAMPLE only, and it must equal this run's migration, which
// must be older than the target's latest_version. Under it the history gains one
// row at its sorted position, latest_version stays the same, and the attempt
// files, the PASS files and the receipt record that the allowance was used and
// for which stamp. It is never a general out-of-order mode: each invocation that
// reads or writes history must pass the same allowance again.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// #16458. Match the positive inventory from the migration-tested contract.
// Unlisted rights (including column-only grants and postgres defaults) fail.
export function expectedClientWrites(contract) {
  const client = entry => entry.table.startsWith("public.") && ["anon", "authenticated"].includes(entry.role);
  const split = text => text.split(",").map(part => part.trim()).filter(Boolean);
  const expected = new Set();
  for (const entry of contract.tableGrants.filter(client)) {
    for (const p of split(entry.privileges)) {
      if (p !== "SELECT") expected.add(`${entry.role}|${entry.table}|${p}`);
    }
  }
  for (const entry of contract.columnGrants.filter(client)) {
    if (entry.privilege === "SELECT") continue;
    const key = `${entry.role}|${entry.table}|${entry.privilege}`;
    if (!expected.has(key)) for (const col of split(entry.columns)) expected.add(`${key}|${col}`);
  }
  return [...expected].sort();
}

export function checkClientWrites(observed, contract) {
  need(Array.isArray(observed), "Missing public client write inventory");
  const expected = new Set(expectedClientWrites(contract));
  const actual = new Set(observed);
  const extra = observed.filter(key => !expected.has(key));
  const missing = [...expected].filter(key => !actual.has(key));
  need(!extra.length && !missing.length, `Public client write drift: unexpected [${extra}], missing [${missing}]`);
}

const PHASES = ["--preflight", "--rehearse", "--reuse", "--approve", "--apply", "--verify"];
const TARGETS = ["sample", "production"];
export const ALLOWANCE_FLAG = "--out-of-order-allowance";
const STAMP = /^\d{14}$/u;

const canonical = x => JSON.stringify(x, (_, v) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v));
const same = (a, b) => canonical(a) === canonical(b);
const need = (v, s) => { if (!v) throw Error(`${s}; STOP no retry`); };

// a Management API answer is
// read as text first, so its HTTP status and body type are kept even when the
// service answers with an HTML error page instead of JSON. "bytes" counts UTF-8
// bytes, not characters.
export async function readApiAnswer(res) {
  const type = (res.headers?.get?.("content-type") ?? "").split(";")[0].trim().toLowerCase() || "none";
  const text = await res.text();
  let body = null, json = false;
  try { body = JSON.parse(text); json = true; } catch { /* swallow-ok: a body that is not JSON is recorded as such below */ }
  return { status: res.status, ok: res.ok, type, json, bytes: Buffer.byteLength(text, "utf8"), body };
}

// A platform answer, not the service refusing: a rate limit, a server error, or
// a success whose body is not JSON. Any other 4xx is a refusal whatever its body
// type (an HTML 401, 403 or 404 page from a proxy too) and is never read again.
export const platformAnswer = (answer) => answer.status === 429 || answer.status >= 500 || (!answer.json && answer.status < 400);

// How a stop after a failed Management API call ends. A write may have
// committed. A read changed nothing itself, but a read after --apply was
// attempted (--verify) follows a write that may have committed, so it never
// says that nothing was changed.
export function stopEnding({ write, afterApply }) {
  if (write) return "unknown writes require independent inspection, never replay";
  return afterApply
    ? "this read changed nothing, but the earlier --apply may have committed: unknown writes require independent inspection, never replay"
    : "nothing was changed";
}

// An earlier fix: a token
// with a control character inside it (a secret pasted over two lines; trim()
// only removes the ends) makes fetch throw an error that quotes the whole
// Authorization header. The apply runner, its CI wrapper and the size probe
// refuse such a token before any request, and pass every error text they write
// (files, logs, the record comment) through redactToken.
const isTokenControl = (code) => code < 0x20 || code === 0x7f;
export function tokenProblem(token) {
  const value = String(token ?? "").trim();
  return [...value].some((c) => isTokenControl(c.charCodeAt(0)))
    ? "the access token has a control character inside it (such as a line break or NUL), so nothing was sent with it"
    : null;
}

// Every copy of the token, whole or as any of the runs between its control
// characters (eight characters or more), becomes <token>.
export function redactToken(text, token) {
  let out = String(text ?? "");
  const value = String(token ?? "");
  const pieces = [value.trim()];
  let run = "";
  for (const c of value) {
    if (isTokenControl(c.charCodeAt(0))) { pieces.push(run); run = ""; } else run += c;
  }
  pieces.push(run);
  const distinct = [...new Set(pieces.map((piece) => piece.trim()).filter((piece) => piece.length >= 8))].sort((a, b) => b.length - a.length);
  for (const piece of distinct) out = out.split(piece).join("<token>");
  return out;
}

// Only the read-only backup list is read again after a platform answer, at most
// this many times in all; a query or write is never replayed.
export const BACKUP_READ_ATTEMPTS = 3;
export function backupRetryWaitMs(attempt, override = process.env.APPLY_BACKUP_RETRY_WAIT_MS) {
  const fixed = Number(override);
  if (override !== undefined && override !== "" && Number.isFinite(fixed) && fixed >= 0 && fixed <= 60000) return fixed;
  return attempt <= 1 ? 5000 : 15000;
}

// The per-invocation allowance: at most one flag, value sample:<stamp>, target
// sample, stamp equal to this run's migration. Anything else refuses the run.
export function parseOutOfOrderAllowance(args, { target, version }) {
  const at = args.flatMap((arg, index) => (arg === ALLOWANCE_FLAG || arg.startsWith(`${ALLOWANCE_FLAG}=`) ? [index] : []));
  if (!at.length) return null;
  need(at.length === 1, "One out-of-order allowance per invocation");
  const arg = args[at[0]];
  const value = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : args[at[0] + 1];
  const match = /^([a-z]+):(\d{14})$/u.exec(value ?? "");
  need(match, `${ALLOWANCE_FLAG} takes <environment>:<14-digit stamp>`);
  const [, environment, stamp] = match;
  need(environment === "sample" && target === "sample", "The out-of-order allowance is SAMPLE only");
  need(STAMP.test(version ?? "") && stamp === version, `The out-of-order allowance names this run's migration ${version}, not ${stamp}`);
  return { environment, stamp };
}

// Arguments that are neither the phase, the target, the approve hash nor the allowance.
export function unexpectedArguments(args) {
  const rest = [...args];
  const at = rest.findIndex(arg => arg === ALLOWANCE_FLAG || arg.startsWith(`${ALLOWANCE_FLAG}=`));
  if (at >= 0) rest.splice(at, rest[at].includes("=") ? 1 : 2);
  const [mode, , approveSha, ...extra] = rest;
  return mode === "--approve" || mode === "--reuse" ? extra : [approveSha, ...extra].filter(arg => arg !== undefined);
}

// OPS-UG-DB-APPLY-ONE-CYCLE-PER-BATCH-20261218: a dry run rehearses every
// pending file of a batch. env.json "prior" names the batch's earlier files
// ({ files: [{ file, pin }], pre_state_sha256, state_sha256 }), in stamp order
// and older than this kit's file, the first kit's preflight state hash, and
// the post-state hash the previous kit's rehearsal returned; prior-state.json
// holds that rehearsal's { state, state_sha256 }. --rehearse refuses unless
// this kit's preflight saw the first kit's state, then runs the earlier files
// and this one in one transaction and rolls it back. The hashed state holds no
// OIDs, so the same bytes on the same state leave the state the previous kit
// returned, and DELTA.json is this file's change on top of the earlier ones.
// (No extra in-transaction hash: it would hold the earlier files' locks for
// longer.) The live run checks
// each digest again on the real state before applying. Such a kit rehearses only.
export const PRIOR_PHASES = Object.freeze(["--preflight", "--rehearse"]);
export function checkPrior(prior, { version, allowance, mode }) {
  if (prior === undefined || prior === null) return null;
  need(PRIOR_PHASES.includes(mode), "A kit with earlier pending migrations (env.json prior) rehearses only; --approve, --apply and --verify refuse it. Apply the files in order, each from its own kit without prior");
  need(!allowance, "A kit with earlier pending migrations takes no out-of-order allowance");
  const hash = (value) => /^[0-9a-f]{64}$/u.test(value ?? "");
  need(Array.isArray(prior.files) && prior.files.length && hash(prior.pre_state_sha256) && hash(prior.state_sha256), "env.json prior needs files, the first preflight's pre_state_sha256 and the earlier rehearsal's state_sha256");
  let last = "";
  const files = prior.files.map((entry) => {
    const match = /^(\d{14})_[a-z0-9_]+\.sql$/u.exec(entry?.file ?? "");
    need(match && /^[0-9a-f]{64}$/u.test(entry.pin ?? ""), "Each prior file names <stamp>_<name>.sql and its sha256 pin");
    need(match[1] > last && match[1] < version, `Prior files run in stamp order, each before ${version}`);
    last = match[1];
    return { file: entry.file, pin: entry.pin };
  });
  return { files, pre_state_sha256: prior.pre_state_sha256, state_sha256: prior.state_sha256 };
}

export function allowanceRecord(allowance, latestVersion) {
  return allowance
    ? { used: true, environment: allowance.environment, stamp: allowance.stamp, latest_version_kept: latestVersion }
    : { used: false };
}

// The pre-state baseline: the recorded count and latest version, and no row for
// this stamp yet. With the allowance the stamp must sort before the latest one.
export function checkPreHistory(state, { initialCount, preLatest, version, allowance, priorRows = [] }) {
  need(state.history_count === initialCount && state.latest_version === preLatest
    && !state.full_history.some(row => row.version === version), "History baseline");
  // #16379: the deployed contact save calls a helper installed by an earlier
  // file. PL/pgSQL would not notice its absence until the first actual save.
  // Check the execution order, including earlier files in a rehearsal.
  const helper = "20261221054000", contact = "20261221067063";
  const pending = [...priorRows.map(row => row.version), version];
  if (pending.includes(helper) || pending.includes(contact)) {
    const order = [...state.full_history.map(row => row.version), ...pending];
    if (order.includes(contact)) need(order.includes(helper) && order.indexOf(helper) < order.indexOf(contact),
      "20261221067063 requires 20261221054000 first");
  }
  if (allowance) need(version < state.latest_version, `Out-of-order allowance for ${version} needs a later latest_version (have ${state.latest_version})`);
}

// The history a successful apply must leave: one appended row, or, under the
// allowance, the same row at its sorted position with latest_version unchanged.
export function expectedHistory(before, rows, version, allowance) {
  if (!allowance) return { history_count: before.history_count + rows.length, latest_version: version, full_history: [...before.full_history, ...rows] };
  const full = [...before.full_history];
  const at = full.findIndex(row => row.version > version);
  need(at >= 0, "Out-of-order allowance needs a later history row");
  full.splice(at, 0, ...rows);
  return { history_count: before.history_count + rows.length, latest_version: before.latest_version, full_history: full };
}

export function checkHistoryAppend(state, before, rows, version, allowance) {
  const expected = expectedHistory(before, rows, version, allowance);
  need(state.history_count === expected.history_count && state.latest_version === expected.latest_version
    && same(state.full_history, expected.full_history),
  allowance ? "Exact one-row history insertion at the allowed stamp's sorted position" : "Exact one-row history append");
}

// SQL lexing for the transaction guard. It follows PostgreSQL's own scanner,
// src/backend/parser/scan.l (REL_17_STABLE), rule by rule, and refuses whatever
// it cannot place, so a source it accepts tokenises as the server would:
//   newline [\n\r]; comment ("--"{non_newline}*)          (scan.l 224-227)
//   xcstart \/\*  (yyless(2): op chars after it are not part of it), nested,
//   xcstop \*+\/                                            (scan.l 229-231)
//   xqstart {quote}; xqdouble {quote}{quote}; standard_conforming_strings is
//   on (scan.l 70), so a backslash in an ordinary string is literal
//   xestart [eE]{quote}; xeescape [\\][^0-7] etc.           (scan.l 275-282)
//   xusstart [uU]&{quote}; xuistart [uU]&{dquote}; xnstart [nN]{quote};
//   xbstart [bB]{quote}; xhstart [xX]{quote}
//   quotecontinue {whitespace_with_newline}{quote}, where
//   whitespace_with_newline ({horiz_whitespace}*{newline}{special_whitespace}*),
//   horiz_whitespace ({horiz_space}|{comment}), special_whitespace
//   ({space}+|{comment}{newline}): a string followed by such a gap and another
//   quote continues in the same mode (state_before_str_stop), so an E-string
//   stays an E-string across the gap                         (scan.l 231-244, 587-606)
//   xdstart {dquote}; xddouble {dquote}{dquote}
//   dolqdelim \$({dolq_start}{dolq_cont}*)?\$ with dolq_start
//   [A-Za-z\200-\377_], dolq_cont [A-Za-z\200-\377_0-9]     (scan.l 262-268)
//   ident_start [A-Za-z\200-\377_]; ident_cont [A-Za-z\200-\377_0-9\$]
//   (scan.l 346-347): every non-ASCII character is an identifier character,
//   and an identifier is matched whole (flex longest match) before any
//   prefix letter can start a string, so "ée'..'" is the identifier ée
//   followed by an ordinary string, and "é$$" is one identifier.
// Stricter than the server on purpose: a carriage return, a form feed, a
// vertical tab or any other control character except tab and newline is
// refused anywhere outside string and dollar-quoted bodies (comments and
// quoted identifiers included), and so is any mention of the settings that
// change string lexing (standard_conforming_strings, backslash_quote).
// The server parses the whole query string before running any statement
// (exec_simple_query, pg_parse_query), so input it cannot lex runs nothing.
const isIdentStart = (c) => c !== undefined && (/[A-Za-z_]/u.test(c) || c.charCodeAt(0) >= 0x80);
const isIdentCont = (c) => isIdentStart(c) || (c !== undefined && /[0-9$]/u.test(c));
// scan.l quotecontinue up to and including the next opening quote. A comment
// runs to the end of its line, so {horiz_whitespace}*{newline} is the same
// language as horizontal spaces, at most one comment, then the newline; written
// that way, and with each later part one character or one whole comment line,
// the pattern has a single way to match and cannot backtrack exponentially.
const QUOTE_CONTINUE = /^[ \t\f]*(?:--[^\n\r]*)?[\n\r](?:[ \t\n\r\f\v]|--[^\n\r]*[\n\r])*'/u;
// dolq_start/dolq_cont take every byte 0x80-0xFF, so every non-ASCII code point
// (astral ones included, which /u matches as one code point) is a tag character.
const DOLLAR_DELIMITER = /^\$(?:[A-Za-z_\u{80}-\u{10FFFF}][A-Za-z0-9_\u{80}-\u{10FFFF}]*)?\$/u;
// Control characters other than tab and newline (code units 0-8, 11-31, 127).
const isControl = (c) => { const code = c.charCodeAt(0); return (code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f; };
const hasControl = (text) => [...text].some(isControl);

// The one outer pair the runner removes, as whole lines: "begin;" and
// "commit;" with only spaces or tabs after them. The guard and the runner both
// use this, so the guard checks exactly the body the runner executes.
const OUTER_BEGIN = /^begin;[ \t]*$/gimu, OUTER_COMMIT = /^commit;[ \t]*$/gimu;
export function outerTransactionLines(source) {
  return { begins: (source.match(OUTER_BEGIN) ?? []).length, commits: (source.match(OUTER_COMMIT) ?? []).length };
}
export function stripOuterTransaction(source) {
  return source.replace(new RegExp(OUTER_BEGIN.source, "imu"), "").replace(new RegExp(OUTER_COMMIT.source, "imu"), "");
}

// Tokens of a SQL source: { type: "word", text } for identifiers and keywords
// (comments, strings, quoted identifiers and dollar-quoted bodies yield no word
// tokens), { type: ";" } and { type: "other" }. Throws when it cannot lex.
// A literal visitor sees the contents without changing the top-level tokens.
export function lexSql(source, visitLiteral) {
  const fail = (what) => { throw Error(`Cannot tokenise the migration: ${what}`); };
  if (/standard_conforming_strings|backslash_quote/iu.test(source)) fail("it names a setting that changes string lexing");
  const tokens = [];
  const outside = (text, where) => { if (hasControl(text)) fail(`a control character (such as a carriage return) in ${where}`); };
  const quoted = (start, quote, backslash) => {
    let i = start + 1;
    let part = i, text = "";
    for (;;) {
      if (i >= source.length) fail(quote === "'" ? "unterminated string literal" : "unterminated quoted identifier");
      if (backslash && source[i] === "\\") { i += 2; continue; }
      if (source[i] === quote) {
        if (source[i + 1] === quote) { i += 2; continue; }
        // A string (not a quoted identifier) continues across a newline gap in
        // the same mode; the gap lies outside the string, so its control
        // characters are refused like any other.
        const gap = quote === "'" ? QUOTE_CONTINUE.exec(source.slice(i + 1))?.[0] : undefined;
        if (gap) {
          outside(gap, "the gap between continued string parts");
          if (visitLiteral) text += source.slice(part, i);
          i += 1 + gap.length;
          part = i;
          continue;
        }
        if (quote === "'") visitLiteral?.(text + source.slice(part, i));
        return i + 1;
      }
      i += 1;
    }
  };
  let i = 0;
  while (i < source.length) {
    const c = source[i], next = source[i + 1];
    if (isControl(c)) fail("a control character (such as a carriage return) outside a string");
    if (c === "-" && next === "-") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? source.length : end;
      outside(source.slice(i, stop), "a comment");
      i = stop;
    } else if (c === "/" && next === "*") {
      let depth = 1, j = i + 2;
      while (depth) {
        if (j >= source.length) fail("unterminated block comment");
        if (source[j] === "/" && source[j + 1] === "*") { depth += 1; j += 2; } else if (source[j] === "*" && source[j + 1] === "/") { depth -= 1; j += 2; } else j += 1;
      }
      outside(source.slice(i, j), "a comment");
      i = j;
    } else if (c === "'") {
      i = quoted(i, "'", false); tokens.push({ type: "other" });
    } else if (c === '"') {
      const end = quoted(i, '"', false);
      outside(source.slice(i, end), "a quoted identifier");
      i = end; tokens.push({ type: "other" });
    } else if (c === "$") {
      const delimiter = DOLLAR_DELIMITER.exec(source.slice(i))?.[0];
      if (delimiter) {
        const end = source.indexOf(delimiter, i + delimiter.length);
        if (end < 0) fail(`unterminated dollar-quoted body ${delimiter}`);
        visitLiteral?.(source.slice(i + delimiter.length, end));
        i = end + delimiter.length; tokens.push({ type: "other" });
      } else { const param = /^\$[0-9]+/u.exec(source.slice(i)); i += param ? param[0].length : 1; tokens.push({ type: "other" }); }
    } else if (isIdentStart(c)) {
      // String prefixes are taken only at the start of an identifier token.
      if (/[eE]/u.test(c) && next === "'") { i = quoted(i + 1, "'", true); tokens.push({ type: "other" }); continue; }
      if (/[bBxXnN]/u.test(c) && next === "'") { i = quoted(i + 1, "'", false); tokens.push({ type: "other" }); continue; }
      if (/[uU]/u.test(c) && next === "&" && (source[i + 2] === "'" || source[i + 2] === '"')) {
        const end = quoted(i + 2, source[i + 2], false);
        if (source[i + 2] === '"') outside(source.slice(i, end), "a quoted identifier");
        i = end; tokens.push({ type: "other" }); continue;
      }
      let j = i + 1;
      while (isIdentCont(source[j])) j += 1;
      tokens.push({ type: "word", text: source.slice(i, j) });
      i = j;
    } else if (/[0-9]/u.test(c)) {
      // A number directly followed by an identifier character is "trailing
      // junk" (scan.l integer_junk, numeric_junk, real_junk): a server error.
      const number = /^(?:0[xX][0-9A-Fa-f_]+|0[oO][0-7_]+|0[bB][01_]+|[0-9][0-9_]*(?:\.[0-9_]*)?(?:[eE][+-]?[0-9_]+)?)/u.exec(source.slice(i))[0];
      i += number.length; tokens.push({ type: "other" });
    } else if (c === ";") {
      tokens.push({ type: ";" }); i += 1;
    } else {
      if (!/\s/u.test(c)) tokens.push({ type: "other" });
      i += 1;
    }
  }
  return tokens;
}

// Top-level statements as their words (lowercased) joined by spaces, empty
// statements dropped.
export function topLevelStatements(source) {
  const statements = [[]];
  for (const token of lexSql(source)) {
    if (token.type === ";") statements.push([]);
    else statements.at(-1).push(token.type === "word" ? token.text.toLowerCase() : "?");
  }
  return statements.filter((words) => words.length).map((words) => words.join(" "));
}

// The transaction-control statement a top-level statement is, or null. BEGIN
// ATOMIC function bodies split at their inner semicolons, so they are refused
// rather than guessed at.
export function transactionControl(statement) {
  const words = statement.toLowerCase().split(/\s+/u).filter((word) => word !== "?");
  const [first, second] = words;
  if (words.some((word, index) => word === "begin" && words[index + 1] === "atomic")) return "BEGIN ATOMIC body";
  if (["begin", "commit", "end", "rollback", "abort", "savepoint", "release"].includes(first)) return words.slice(0, 2).join(" ").toUpperCase();
  if ((first === "start" || first === "prepare") && second === "transaction") return `${first} transaction`.toUpperCase();
  if (first === "set" && (second === "transaction" || (second === "session" && words.slice(2, 5).join(" ") === "characteristics as transaction"))) return words.slice(0, second === "transaction" ? 2 : 5).join(" ").toUpperCase();
  return null;
}

// The second, statement-independent check: transaction words that appear as
// bare keywords anywhere in the lexed body. "end" may only close a CASE,
// "start" may only open START WITH (sequence and identity options), and
// "commit" may only follow ON directly (CREATE TEMPORARY TABLE ... ON COMMIT
// DROP; ON never starts a statement, and a semicolon between them counts as a
// token, so "on; commit" is still refused). The other words have no use in a
// migration body outside quoted text.
export function bareTransactionWords(source) {
  const tokens = lexSql(source).map((token) => (token.type === "word" ? token.text.toLowerCase() : token.type));
  const found = new Set();
  let caseDepth = 0;
  tokens.forEach((word, index) => {
    if (word === "case") caseDepth += 1;
    else if (word === "end") { if (caseDepth > 0) caseDepth -= 1; else found.add("end"); }
    else if (word === "start") { if (tokens[index + 1] !== "with") found.add("start"); }
    else if (word === "commit") { if (tokens[index - 1] !== "on") found.add("commit"); }
    else if (["begin", "rollback", "abort", "savepoint", "release", "prepare"].includes(word)) found.add(word);
  });
  return [...found];
}

// Calls that act outside the runner's transaction, so its ROLLBACK cannot undo
// them: dblink (another session that commits on its own), pg_background (a
// background worker) and COPY ... PROGRAM (a server-side program). No
// migration uses them; they are refused rather than reasoned about. Strings and
// dollar-quoted bodies are searched too, because a DO block or EXECUTE can run
// what they hold. That text may be prose or a fragment, so it is searched for the
// words and not parsed. A word may follow an escape such as \n directly. SQL
// assembled from pieces, octal, hexadecimal or Unicode escapes, or a backslash
// inside a word can still hide a call: this check supports the review of the
// migration and does not replace it.
export function externalEffectWords(source) {
  const statements = [[]];
  const found = new Set();
  // Literal text can be a fragment, prose, or a body with nested quotes.
  // Scan it conservatively, without requiring valid standalone SQL or
  // treating PL/pgSQL transaction words as top-level commands. This cannot
  // replace review of dynamically assembled SQL.
  const scanLiteral = (text) => {
    let copy = false;
    for (const [word] of text.toLowerCase().matchAll(/(?:\b|(?<=\\[bfnrt]))(?:dblink\w*|pg_background\w*|copy|program)\b|;/gu)) {
      if (word === ";") copy = false;
      else if (word === "copy") copy = true;
      else if (word === "program") { if (copy) found.add("copy ... program"); }
      else found.add(word);
    }
  };
  for (const token of lexSql(source, scanLiteral)) {
    if (token.type === ";") statements.push([]);
    else if (token.type === "word") statements.at(-1).push(token.text.toLowerCase());
  }
  for (const words of statements) {
    for (const word of words) if (/^(?:dblink|pg_background)/u.test(word)) found.add(word);
    if (words[0] === "copy" && words.includes("program")) found.add("copy ... program");
  }
  return [...found];
}

// Why a migration source may not run inside the runner's own transaction, or
// null. The source must be one outer BEGIN ... COMMIT pair (the whole lines the
// runner strips) with no other transaction control anywhere in the body, by
// both the statement check and the independent bare-word check, since an inner
// COMMIT would make the rehearsal's statements durable before its ROLLBACK.
// Anything the lexer cannot read is refused.
export function sourceTransactionProblem(source) {
  let all, body, bare, external;
  try {
    all = topLevelStatements(source);
    const stripped = stripOuterTransaction(source);
    body = topLevelStatements(stripped);
    bare = bareTransactionWords(stripped);
    external = externalEffectWords(stripped);
  } catch (error) { return error.message; }
  const outer = outerTransactionLines(source);
  if (outer.begins !== 1 || outer.commits !== 1) return "The migration needs exactly one whole-line begin; and one whole-line commit;";
  if (transactionControl(all[0] ?? "") !== "BEGIN" || transactionControl(all.at(-1) ?? "") !== "COMMIT") return "The migration must open with its begin; and close with its commit;";
  const inner = body.map(transactionControl).filter(Boolean);
  if (inner.length) return `The migration body holds transaction control the runner cannot wrap: ${[...new Set(inner)].join(", ")}`;
  if (bare.length) return `The migration body holds transaction words outside quoted text: ${bare.map((word) => word.toUpperCase()).join(", ")}`;
  if (external.length) return `The migration body calls something the runner's rollback cannot undo: ${external.join(", ")}`;
  return null;
}

// OPS-UNIONGROUND-PRODUCTION-APPLY-CHECK-HOLDS-SIGN-IN-LOCK-35-SECONDS-20261224
// (#15779): when a live run may take over a dry run's rehearsal instead of
// running the migration once more with its locks held. Everything the rehearsal
// was measured from must be identical: the target, the migration bytes, the
// tool (its files and the commit that last changed them) and the state hash
// before this file. For a later file of a batch that state
// is the one the dry run measured the file from, the previous file's
// rehearsal. The dry run must be less than REUSE_MAX_AGE_MS old, counted from
// its start; --reuse asks for REUSE_MARGIN_MS more, and --apply checks the
// limit again. No other check changes: the approval still names the delta, and
// --apply still compares the state before and after inside its transaction.
export const REUSE_MAX_AGE_MS = 30 * 60e3;
export const REUSE_MARGIN_MS = 2 * 60e3;
const HEX64 = /^[0-9a-f]{64}$/u;
export function reuseAgeRefusal(startedMs, now, limit = REUSE_MAX_AGE_MS) {
  if (!Number.isFinite(startedMs)) return "the dry run does not say when it started";
  const age = now - startedMs;
  if (age < 0) return "the dry run starts in the future";
  return age < limit ? null : `the dry run started ${Math.floor(age / 60e3)} minutes ago; the limit is ${limit / 60e3}`;
}
export function rehearsalReuseRefusal({ here, there, now }) {
  const { env, preflight, rehearsal, readback } = there;
  const prior = env.prior ?? null;
  const files = Object.keys(here.files);
  const checks = [
    [!here.prior && !here.allowance && !there.allowance, "a batch kit or an out-of-order allowance never reuses a rehearsal"],
    [env.run?.dry_run === true && !there.applied, "the other run was not a dry run"],
    [Boolean(here.projectRef) && there.target === here.target && there.projectRef === here.projectRef, "the dry run rehearsed on another target"],
    [env.file === here.file && env.pin === here.pin && there.migrationSha256 === here.pin, "the migration's bytes are not the ones the dry run rehearsed"],
    [HEX64.test(here.toolSha256 ?? "") && env.tool_sha256 === here.toolSha256, "the dry run used another version of the apply tool"],
    [/^[0-9a-f]{40}$/u.test(here.toolCommit ?? "") && env.tool_commit === here.toolCommit, "the dry run's apply tool is of another commit"],
    [files.length > 0 && files.every((name) => HEX64.test(here.files[name] ?? "") && there.files[name] === here.files[name]), "the dry run's runner or state check differs from this run's"],
    [preflight?.passed === true && HEX64.test(preflight.state_sha256 ?? ""), "the dry run has no passed preflight"],
    [rehearsal?.http_status === 201 && HEX64.test(rehearsal.body?.[0]?.state_sha256 ?? ""), "the dry run has no answered rehearsal"],
    [readback?.http_status === 201 && readback.body?.[0]?.state_sha256 === preflight?.state_sha256, "the dry run did not prove that its rollback left the state unchanged"],
    [!prior || prior.pre_state_sha256 === preflight?.state_sha256, "the dry run's batch moved while it ran"],
    [HEX64.test(here.stateSha256 ?? "") && (prior ? prior.state_sha256 : preflight?.state_sha256) === here.stateSha256
      && there.fromStateSha256 === here.stateSha256 && same(there.fromState, here.state), "the database's state is not the one the dry run started this file from"],
  ];
  const failed = checks.find(([passed]) => !passed);
  return failed ? failed[1] : reuseAgeRefusal(env.run.started_ms, now, REUSE_MAX_AGE_MS - REUSE_MARGIN_MS);
}

// How long the transaction held each table and advisory lock that makes others
// wait (#15779). Row locks from updates and deletes are not in it.
// HELD_LOCKS_START notes the time and the tables that exist before the first
// migration statement, HELD_LOCKS_END the time after the last one and the locks
// held then; PostgreSQL keeps a lock until the transaction ends. The numbers
// are for the operator who picks the hour and refuse nothing: both blocks
// swallow their own errors, and a missing answer is reported as not measured.
// Tables the migration itself creates are left out, since nobody else can wait
// for them; a renamed or dropped table keeps the name it had.
const quiet = (tag, declare, body) => `do $${tag}$ ${declare}begin ${body} exception when others then null; end; $${tag}$;\n`;
export const HELD_LOCKS_START = quiet("held1", "", `perform set_config('hosted_apply.tables',(select jsonb_object_agg(c.oid::text,n.nspname||'.'||c.relname)::text from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p','m','v','f')),true); perform set_config('hosted_apply.started',extract(epoch from clock_timestamp())::text,true);`);
export const HELD_LOCKS_END = quiet("held2", "declare ended text:=extract(epoch from clock_timestamp())::text; ", `if current_setting('hosted_apply.tables',true) is null then return; end if; perform set_config('hosted_apply.held',jsonb_build_object('began',extract(epoch from now()),'started',current_setting('hosted_apply.started',true)::numeric,'ended',ended::numeric,'locks',(select coalesce(jsonb_agg(jsonb_build_object('on',h.held,'modes',h.modes) order by h.held),'[]') from (select x.held,jsonb_agg(distinct x.mode) modes from (select case when l.locktype='advisory' then 'advisory lock '||case when l.objsubid=1 then ((l.classid::bigint<<32)|l.objid::bigint)::text else l.classid::text||', '||l.objid::text end else current_setting('hosted_apply.tables',true)::jsonb->>coalesce(i.indrelid,l.relation)::text end held,l.mode from pg_catalog.pg_locks l left join pg_catalog.pg_index i on l.locktype='relation' and i.indexrelid=l.relation where l.pid=pg_backend_pid() and l.granted and l.locktype in ('relation','advisory') and l.mode in ('ShareLock','ShareRowExclusiveLock','ExclusiveLock','AccessExclusiveLock')) x where x.held is not null group by x.held) h))::text,true);`);
const HELD_LOCKS_ANSWER = "current_setting('hosted_apply.held',true) held_locks,extract(epoch from clock_timestamp())::text held_until";
const HISTORY_TABLE = "supabase_migrations.schema_migrations";
// Each lock with the longest time others can have waited for it (from before the
// first migration statement, or the transaction's start for the history table
// the runner locks itself) and the part after the last one, or null.
export function heldLocks(row) {
  let report;
  try { report = JSON.parse(row?.held_locks ?? "null"); } catch { return null; /* swallow-ok: reported as not measured */ }
  const until = Number(row?.held_until ?? NaN);
  if (!Number.isFinite(until) || !Array.isArray(report?.locks) || !report.locks.every((lock) => typeof lock?.on === "string" && Array.isArray(lock.modes))) return null;
  // Rounded up to a tenth, so "at most" stays true.
  const since = (from) => (typeof from === "number" ? Math.max(0, Math.ceil((until - from) * 10) / 10) : null);
  return report.locks.map(({ on, modes }) => ({
    on, modes,
    stops: modes.includes("AccessExclusiveLock") ? "reads and writes" : on.startsWith("advisory lock ") ? "whoever asks for the same lock" : "writes",
    at_most_s: since(on === HISTORY_TABLE ? report.began : report.started), after_the_file_s: since(report.ended),
  }));
}
// The text for the log and the record comment: HELD_LOCKS_SHOWN locks in full,
// sign-in's tables first, then those that stop reads, and the others by name.
// <phase>.locks-held.json always holds them all.
export const HELD_LOCKS_SHOWN = 10;
const HELD_LOCKS_NAMED = 40;
const weight = (lock) => (lock.on.startsWith("auth.") ? 2 : 0) + (lock.stops === "reads and writes" ? 1 : 0);
const strongestFirst = (locks) => [...locks].sort((a, b) => weight(b) - weight(a));
const heldLockRest = (locks) => {
  const rest = strongestFirst(locks).slice(HELD_LOCKS_SHOWN).map((lock) => lock.on);
  if (!rest.length) return "";
  return `; also ${rest.slice(0, HELD_LOCKS_NAMED).join(", ")}${rest.length > HELD_LOCKS_NAMED ? ` and ${rest.length - HELD_LOCKS_NAMED} more` : ""} (details in the kit's locks-held.json)`;
};
export const heldLockText = (locks) => (!locks ? "not measured"
  : locks.length ? strongestFirst(locks).slice(0, HELD_LOCKS_SHOWN).map((lock) => `${lock.on} at most ${lock.at_most_s ?? "?"} s (${lock.after_the_file_s ?? "?"} s of it after the file's own statements; stops ${lock.stops}; ${lock.modes.join(", ")})`).join("; ") + heldLockRest(locks) : "none");

// OPS-UNIONGROUND-APPLY-TOOL-TAKES-A-LISTED-FILES-TABLES-FIRST-20261224: a
// migration that locks several tables one after the other can deadlock with a
// page that reads them in another order. For the files on this list, and only
// for them, the runner first asks for all their tables together, waits at most
// LOCK_FIRST_WAIT_MS for each, lets every one go when one is busy, and asks
// again for at most LOCK_FIRST_TOTAL_S seconds. Each try begins with another
// table and comes 5 to 30 ms after the last one, when the pages that waited are
// through and before they come back. With a fixed order and 50 to 150 ms between
// tries, 20 busy pages on a cloud database kept it out for over 20 s in 2 of 3
// runs; this way it took 0.5 s at most in 8. Twenty pages that never pause keep
// it out either way: then it gives up and no page has failed.
// The list is part of this file, so a run directory cannot hold another one, and
// it counts in the tool digest.
// An entry holds for one version with exactly this sha256. Take the tables and
// modes from the "held these locks" line of the file's own dry run on SAMPLE:
// accessExclusive where it says "reads and writes", shareRowExclusive where it
// says "writes". A stronger lock than the file takes would stop more pages.
export const LOCK_FIRST = Object.freeze([
  {
    version: "20261221034000", sha256: "8ef7acc43c0b444cfe429cf3c2cba3690233821cddf0b95cfb30d5e2c76e6a21",
    accessExclusive: ["private.organization_group_steward_roots", "private.organization_groups", "public.organization_role_grants"],
    shareRowExclusive: ["public.member_role_chapters"],
  },
]);
export const LOCK_FIRST_WAIT_MS = 150;
// PostgreSQL looks for a deadlock after one second of waiting. One try never
// waits that long in all, however many tables it asks for.
const LOCK_FIRST_TRY_MS = 900;
// The runner holds the migration history meanwhile. On Production the tries, the
// file and the tool's own part together stay under 30 s. The tool's own part was
// 7.4 and 9 s there on Dec 24, 2026: with 8 s of tries and the last try, 12 s
// stay for the file. The tries do not run before that lock: the tool's state
// check would then follow them, and pages would wait for the tables through it.
export const LOCK_FIRST_TOTAL_S = 8;
export const LOCK_FIRST_GAVE_UP = "Tables not taken";
// The step's own SQLSTATE, which PostgreSQL never uses. The operator may send the
// file again after it, so it is read only where the Management API puts the code
// of what the server raised, never from words in an answer.
export const LOCK_FIRST_CODE = "LF001";
const LOCK_FIRST_REFUSED = new RegExp(`^Failed to run sql query: ERROR: +${LOCK_FIRST_CODE}: `, "u");
export const LOCK_FIRST_AGAIN = "Nothing was written. This counts like a deadlock: three tries of the file in all in one turn, at least 5 minutes apart, after reading that the history is unchanged and no session is left, a live run only inside its approved window";
const LOCK_FIRST_TABLE = /^[a-z_][a-z0-9_]{0,62}\.[a-z_][a-z0-9_]{0,62}$/u;
const LOCK_FIRST_KEYS = "accessExclusive,sha256,shareRowExclusive,version";
// The step for the files one request runs, in their order: { sql, names, notes }.
// Without a listed file sql is "", so the request is the one every file has
// always sent; notes name each listed version whose file has other bytes. The
// files of a batch rehearsal get one step, before the first of them runs, so
// that no try waits while an earlier file's locks are held.
export function lockFirstStep(files, list = LOCK_FIRST) {
  const wanted = new Map(), notes = [];
  for (const { version, sha256 } of files) {
    const entries = list.filter((entry) => entry.version === version);
    if (!entries.length) continue;
    const [entry] = entries;
    need(entries.length === 1 && Object.keys(entry).sort().join() === LOCK_FIRST_KEYS && HEX64.test(entry.sha256), `The entry of ${version} on the lock-first list is not usable`);
    if (entry.sha256 !== sha256) {
      notes.push(`${version} is on the lock-first list with sha256 ${entry.sha256}, but this file has ${sha256}: no table is taken first for it`);
      continue;
    }
    const tables = [...entry.shareRowExclusive, ...entry.accessExclusive];
    need(tables.length && tables.every((name) => typeof name === "string" && LOCK_FIRST_TABLE.test(name)) && new Set(tables).size === tables.length, `The lock-first list names ${version}'s tables as schema.table, each once`);
    for (const name of entry.shareRowExclusive) if (!wanted.has(name)) wanted.set(name, "share row exclusive");
    for (const name of entry.accessExclusive) wanted.set(name, "access exclusive");
  }
  if (!wanted.size) return { sql: "", notes };
  const wait = Math.min(LOCK_FIRST_WAIT_MS, Math.floor(LOCK_FIRST_TRY_MS / wanted.size));
  const quoted = (name) => `"${name.replace(".", '"."')}"`;
  const asks = [...wanted].map(([name, mode]) => `'lock table ${quoted(name)} in ${mode} mode'`).join(",");
  const ids = [...wanted.keys()].map((name) => `'${quoted(name)}'::regclass`).join(",");
  const names = [...wanted.keys()].join(", ");
  // A failed try is a subtransaction that ends, so its locks and its settings go
  // with it. The lock limit in force before the step is put back after it, and
  // the lock times count from the try that got every table.
  const sql = `do $first$ declare began timestamptz:=clock_timestamp(); before text:=current_setting('lock_timeout'); asks text[]:=array[${asks}]; tries integer:=0; busy text; begin
loop
tries:=tries+1;
begin
perform set_config('lock_timeout','${wait}ms',true),set_config('hosted_apply.started',extract(epoch from clock_timestamp())::text,true);
for i in 1..${wanted.size} loop execute asks[1+(tries+i)%${wanted.size}]; end loop;
exit;
exception when lock_not_available or deadlock_detected then
if clock_timestamp()-began>=interval '${LOCK_FIRST_TOTAL_S} s' then
select string_agg(distinct l.relation::regclass||' '||l.mode||' of '||coalesce(a.backend_type,'another session'),', ') into busy from pg_catalog.pg_locks l left join pg_catalog.pg_stat_activity a on a.pid=l.pid where l.locktype='relation' and l.granted and l.pid<>pg_backend_pid() and l.relation=any(array[${ids}]::oid[]);
raise exception using errcode='${LOCK_FIRST_CODE}',message='${LOCK_FIRST_GAVE_UP}: '||tries||' tries in ${LOCK_FIRST_TOTAL_S} s. No statement of the migration ran and nothing was written. Busy now: '||coalesce(busy,'none');
end if;
end;
perform pg_sleep(0.005+0.025*random());
end loop;
perform set_config('lock_timeout',before,true),set_config('hosted_apply.first',jsonb_build_object('tries',tries,'waited',round(extract(epoch from clock_timestamp()-began),1))::text,true);
end; $first$;
`;
  return { sql, notes, names };
}
// What the step did, for the log, the record and the summary.
export function lockFirstText(row, names) {
  let report;
  try { report = JSON.parse(row?.lock_first ?? "null"); } catch { report = null; /* swallow-ok: said as not measured */ }
  return `Took ${names} together before the first statement, ${report ? `on try ${report.tries} after ${report.waited} s` : "tries not measured"}`;
}

async function main() {
  const R = dirname(fileURLToPath(import.meta.url));
  const argv = process.argv.slice(2);
  const [mode, target] = argv;
  const read = n => readFileSync(`${R}/${n}`, "utf8"), json = n => JSON.parse(read(n)), sha = b => createHash("sha256").update(b).digest("hex");
  const now = () => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "long", timeStyle: "long" }).format(new Date()).replace(/EDT|EST/, "ET");
  const save = (n, v) => writeFileSync(`${R}/${n}`, `${JSON.stringify(v, null, 2)}\n`, { flag: "wx" });
  let token;
  const log = s => appendFileSync(`${R}/RESULT.md`, `${now()}: ${target} ${redactToken(s, token)}\n`);
  need(TARGETS.includes(target) && PHASES.includes(mode), "Explicit phase and target");
  need(!unexpectedArguments(argv).length, `Unexpected arguments: ${unexpectedArguments(argv).join(" ")}`);
  // Every phase writes <run dir>/<target>/; the workstation kits' run-phase.sh
  // created it, the db-migrate-apply workflow did not (run 42801152118, ENOENT).
  mkdirSync(`${R}/${target}`, { recursive: true });
  const ENV = JSON.parse(readFileSync(`${R}/env.json`, "utf8")), MAIN = ENV.merge;
  need(/^[0-9a-f]{40}$/.test(MAIN), "env.json merge sha required");
  const PIN = ENV.pin;
  const VERSION = ENV.file.slice(0, 14);
  // Refuse a wrong allowance before reading any credential or migration byte.
  const allowance = parseOutOfOrderAllowance(argv, { target, version: VERSION });
  // And a prior kit outside --preflight and --rehearse.
  const prior = checkPrior(ENV.prior, { version: VERSION, allowance, mode });
  // Read-only git show from the checkout HOSTED_APPLY_GIT_DIR names (this file
  // runs from a copy in its run directory, so it cannot find one itself).
  need(process.env.HOSTED_APPLY_GIT_DIR, "HOSTED_APPLY_GIT_DIR must name a checkout that holds the merge commit");
  const CLONE = process.env.HOSTED_APPLY_GIT_DIR;
  const refs = { sample: "sampledemoprojectref", production: "productionprojectref" };
  const systems = { sample: "7666007964130682852", production: "7662742571317219726" };
  const { initial } = ENV;
  const files = [ENV.file];
  const load = (f, pin) => {
    const source = read(f);
    need(execFileSync("git", ["show", `${MAIN}:supabase/migrations/${f}`], { cwd: CLONE, encoding: "utf8" }) === source && sha(source) === pin, `Merged bytes equal the pinned review ${f}`);
    const transactionProblem = sourceTransactionProblem(source);
    need(!transactionProblem && !source.includes("$src_late2d$"), `Exact source transaction bounds ${f}${transactionProblem ? `: ${transactionProblem}` : ""}`);
    return { file: f, version: f.slice(0, 14), name: f.slice(15, -4), source, sha256: sha(source), body: stripOuterTransaction(source) };
  };
  const migrations = files.map(f => load(f, PIN));
  const priorMigrations = prior ? prior.files.map(p => load(p.file, p.pin)) : [];
  const rowOf = m => ({ version: m.version, name: m.name, statements_count: 1, statements_sha256: m.sha256 });
  const historyRows = migrations.map(rowOf), priorRows = priorMigrations.map(rowOf);
  const cte = read("lifecycle-cte.sql").trimEnd(), stateSel = read("state-select.sql").trim();
  const stateCte = `${cte},\nst as materialized (${stateSel} state)\n`;
  const readQ = `begin isolation level repeatable read read only;\nset local search_path='';set local statement_timeout='60s';\n${stateCte}select st.state,encode(sha256(convert_to(st.state::text,'UTF8')),'hex') state_sha256,current_setting('transaction_read_only') ro from st;\nrollback;\n`;
  const hashExpr = `(${stateCte}select encode(sha256(convert_to(st.state::text,'UTF8')),'hex') from st)`;
  async function request(phase, q, write = false, backup = false) {
    const dir = `${R}/${target}`;
    need(!existsSync(`${dir}/${phase}.attempt.json`), `Phase already attempted: ${phase}`);
    const afterApply = phase !== "apply" && existsSync(`${dir}/apply.attempt.json`);
    const ending = stopEnding({ write, afterApply });
    // The workflow passes the production-db environment's token; the workstation reads its keyring.
    if (!token && process.env.SUPABASE_ACCESS_TOKEN) token = process.env.SUPABASE_ACCESS_TOKEN.trim();
    if (!token) token = execFileSync("secret-tool", ["lookup", "service", "Supabase CLI", "username", "supabase"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    need(token, "Credential unavailable");
    // #12442: refused before the phase is attempted, so it can run once the secret is fixed.
    need(!tokenProblem(token), `${phase}: ${tokenProblem(token)}`);
    save(`${target}/${phase}.attempt.json`, { at_et: now(), target, project_ref: refs[target], main: MAIN, write_requested: write, query_sha256: q ? sha(q) : null, out_of_order_allowance: allowanceRecord(allowance, null) });
    log(`${phase} START ${write ? "write transaction" : "read-only"}${allowance ? ` (out-of-order allowance ${allowance.stamp})` : ""}`);
    const attempts = [];
    let answer;
    for (;;) {
      try {
        // 115 s: under the platform gateway's about 120 s (HTTP 524), and room for a
        // migration plus the two state hashes the wrapper adds (#14621).
        const res = await fetch(`https://api.supabase.com/v1/projects/${refs[target]}/database/${backup ? "backups" : "query"}`, {
          method: backup ? "GET" : "POST", redirect: "error",
          headers: { Authorization: `Bearer ${token}`, ...(!backup ? { "Content-Type": "application/json" } : {}) },
          ...(!backup ? { body: JSON.stringify({ query: q, read_only: !write }) } : {}), signal: AbortSignal.timeout(115000),
        });
        answer = await readApiAnswer(res);
      } catch (error) {
        // A network error or the 115 s timeout: the reads before it are still
        // written to <phase>.response.json.
        const cause = redactToken(`${error?.name ?? "Error"}: ${error?.message ?? String(error)}`, token);
        attempts.push({ at_et: now(), error: cause });
        save(`${target}/${phase}.response.json`, { at_et: now(), http_status: null, content_type: null, json: false, attempts, body: { message: `no answer (${cause})`, answer: "none" } });
        log(`${phase} no answer: ${cause}`);
        need(false, `${phase} got no answer: ${cause}${backup ? `, on read ${attempts.length} of ${BACKUP_READ_ATTEMPTS}` : ""}; ${ending}`);
      }
      attempts.push({ at_et: now(), http_status: answer.status, content_type: answer.type, json: answer.json, bytes: answer.bytes });
      if (!backup || !platformAnswer(answer) || attempts.length >= BACKUP_READ_ATTEMPTS) break;
      const wait = backupRetryWaitMs(attempts.length);
      log(`${phase} HTTP${answer.status} ${answer.json ? "JSON" : answer.type}: a platform answer; reading again in ${wait / 1000} s (read ${attempts.length + 1} of ${BACKUP_READ_ATTEMPTS})`);
      await new Promise((done) => { setTimeout(done, wait); });
    }
    const ok = answer.ok && answer.json;
    let body = answer.body;
    if (backup && ok) body = { completed: (body.backups ?? []).filter(b => b.status === "COMPLETED").map(({ id, inserted_at, status, is_physical_backup }) => ({ id, inserted_at, status, is_physical_backup })) };
    if (!ok) body = {
      message: !answer.json ? `not JSON (${answer.type}, ${answer.bytes} bytes)` : typeof body?.message === "string" ? redactToken(body.message.split(/\n(?:DETAIL|CONTEXT|QUERY|HINT):/)[0], token) : "Refused",
      answer: platformAnswer(answer) ? "platform" : "refusal",
    };
    // Only the server's own refusal of a request that carried the step. Any other
    // answer, a platform one included, stays unclear and is never sent again.
    const notTaken = answer.status === 400 && answer.json && first.sql !== "" && q?.includes(first.sql) && LOCK_FIRST_REFUSED.test(body.message);
    if (notTaken) body.code = LOCK_FIRST_CODE;
    save(`${target}/${phase}.response.json`, { at_et: now(), http_status: answer.status, content_type: answer.type, json: answer.json, attempts, body });
    log(`${phase} HTTP${answer.status}${ok ? "" : ` ${body.message}`}`);
    if (notTaken) throw new Error(`${phase} stopped before the migration, code ${LOCK_FIRST_CODE}: ${body.message.replace(LOCK_FIRST_REFUSED, "")}. ${LOCK_FIRST_AGAIN}`);
    need(ok, platformAnswer(answer)
      ? `${phase} got a platform answer, not a refusal: HTTP ${answer.status}, ${body.message}${backup ? `, on ${attempts.length} read-only reads` : ""}; ${ending}`
      : `${phase} refused (HTTP ${answer.status}); ${afterApply ? ending : "unknown writes require independent inspection, never replay"}`);
    return backup ? body : body[0];
  }
  const base = s => need(s.system_identifier === systems[target] && s.trigger_review_issues === 0 && s.login_status.roles === 0, "Target pin / lifecycle issues / temporary logins");
  const checkPre = s => { base(s); checkPreHistory(s, { initialCount: initial[target], preLatest: ENV.pre_latest, version: VERSION, allowance, priorRows }); };
  // A prior kit's rehearsal also appends the earlier files' rows, before this one.
  const checkHistory = (s, b) => {
    base(s);
    checkHistoryAppend(s, b, [...priorRows, ...historyRows], VERSION, allowance);
    // Earlier pending files must still rehearse against their old ACL. From
    // the repair onward use this file's commit, not a later queued change.
    if (s.full_history.some(row => row.name === "close_surplus_client_writes")) {
      const git = args => execFileSync("git", args, { cwd: CLONE, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trim();
      const revision = git(["log", "-1", "--format=%H", MAIN, "--", `supabase/migrations/${ENV.file}`]);
      need(/^[a-f0-9]{40}$/.test(revision), "Missing migration contract revision");
      checkClientWrites(s.client_writes, JSON.parse(git(["show", `${revision}:scripts/db-contract.json`])));
    }
  };
  // A later phase must run under exactly the allowance the earlier phases recorded.
  const sameAllowance = (file, label) => need(same(json(file).out_of_order_allowance ?? { used: false }, allowanceRecord(allowance, json(file).out_of_order_allowance?.latest_version_kept ?? null)), `${label} ran under a different out-of-order allowance`);
  const keyOf = x => (x && typeof x === "object" ? (x.s ?? x.n ?? (x.kind ? [x.kind, x.schema_name, x.table_name, x.object_name].join("|") : null)) : null);
  function delta(s, b) {
    const out = {};
    for (const k of new Set([...Object.keys(s), ...Object.keys(b)])) {
      if (["full_history", "history_count", "latest_version"].includes(k)) continue;
      const A = s[k], B = b[k];
      if (same(A, B)) continue;
      if (Array.isArray(A) && Array.isArray(B) && A.every(x => keyOf(x) !== null) && B.every(x => keyOf(x) !== null)) {
        const ma = new Map(A.map(x => [keyOf(x), x])), mb = new Map(B.map(x => [keyOf(x), x]));
        out[k] = { added: [...ma.keys()].filter(x => !mb.has(x)).sort(), removed: [...mb.keys()].filter(x => !ma.has(x)).sort(), changed: [...ma.keys()].filter(x => mb.has(x) && !same(ma.get(x), mb.get(x))).sort() };
      } else out[k] = { before: B, after: A };
    }
    return out;
  }
  const deltaText = d => `${JSON.stringify(d, null, 2)}\n`;
  async function preflight() {
    const r = await request("preflight", readQ);
    need(r.ro === "on", "Read-only");
    checkPre(r.state);
    const backups = (await request("backups", null, false, true)).completed.sort((a, b) => Date.parse(b.inserted_at) - Date.parse(a.inserted_at));
    need(backups.length && Date.now() - Date.parse(backups[0].inserted_at) < 36 * 3600e3, "Completed backup within 36 h");
    save(`${target}/PREFLIGHT-PASS.json`, { passed: true, at_et: now(), completed_at: Date.now(), state_sha256: r.state_sha256, history_before: r.state.history_count, backup: backups[0], out_of_order_allowance: allowanceRecord(allowance, r.state.latest_version) });
    console.log(JSON.stringify({ target, preflight: "PASS", history: r.state.history_count, backup: backups[0], out_of_order_allowance: allowance?.stamp ?? null }));
  }
  // Empty for every file that is not on LOCK_FIRST: nothing is added to the request.
  const first = lockFirstStep([...priorMigrations, ...migrations]);
  const heldAnswer = first.sql ? `${HELD_LOCKS_ANSWER},current_setting('hosted_apply.first',true) lock_first` : HELD_LOCKS_ANSWER;
  function wrapper(commit) {
    const p = json(`${target}/PREFLIGHT-PASS.json`);
    need(p.passed && Date.now() - p.completed_at < 900000, "Fresh preflight (15 min)");
    let q = `begin isolation level read committed;\nset local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';\nlock table supabase_migrations.schema_migrations in share row exclusive mode;\n`;
    q += `do $pre$ begin if current_setting('transaction_read_only')<>'off' or ${hashExpr}<>'${p.state_sha256}' then raise exception 'Exact preflight state drift'; end if; end; $pre$;\n`;
    q += HELD_LOCKS_START;
    q += first.sql;
    for (const note of first.notes) { log(note); console.error(note); }
    if (prior) {
      for (const m of priorMigrations) q += `-- prior ${m.file} sha256 ${m.sha256}\n${m.body}\ninsert into supabase_migrations.schema_migrations(version,name,statements) values ('${m.version}','${m.name}',array[$src_late2d$${m.source}$src_late2d$]::text[]);\n`;
      // This file then starts under the settings it has when it runs alone.
      q += `set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';\n`;
    }
    for (const m of migrations) q += `-- ${m.file} sha256 ${m.sha256}\n${m.body}\ninsert into supabase_migrations.schema_migrations(version,name,statements) values ('${m.version}','${m.name}',array[$src_late2d$${m.source}$src_late2d$]::text[]);\n`;
    q += `set local search_path='';set local statement_timeout='60s';\n${HELD_LOCKS_END}`;
    if (commit) {
      const h = json(`${target}/REHEARSAL-PASS.json`).post_state_sha256;
      q += `do $post$ begin if ${hashExpr}<>'${h}' then raise exception 'Post state differs from the validated rehearsal'; end if; end; $post$;\nselect ${heldAnswer};\ncommit;\n`;
    } else q += `${stateCte}select st.state,encode(sha256(convert_to(st.state::text,'UTF8')),'hex') state_sha256,${heldAnswer} from st;\nrollback;\n`;
    return q;
  }
  function reportHeldLocks(phase, row) {
    const locks = heldLocks(row);
    // Only a listed version has more to say than its lock times.
    const more = [...(first.sql ? [lockFirstText(row, first.names)] : []), ...first.notes].join("; ");
    save(`${target}/${phase}.locks-held.json`, { measured: locks !== null, locks: locks ?? [], ...(more ? { lock_first: more } : {}) });
    const text = `${heldLockText(locks)}${more ? `. ${more}` : ""}`;
    log(`${phase} held these locks: ${text}`);
    return text;
  }
  async function rehearse() {
    sameAllowance(`${target}/PREFLIGHT-PASS.json`, "Preflight");
    if (prior) need(json(`${target}/PREFLIGHT-PASS.json`).state_sha256 === prior.pre_state_sha256, "The state moved since the batch's first preflight; dispatch the dry run again");
    const q = wrapper(false);
    writeFileSync(`${R}/${target}/rehearsal.sql`, q, { flag: "wx" });
    const r = await request("rehearsal", q, true);
    const locks = reportHeldLocks("rehearsal", r);
    const b = json(`${target}/preflight.response.json`).body[0].state;
    checkHistory(r.state, b);
    const again = await request("rehearsal-readback", readQ);
    need(again.state_sha256 === json(`${target}/PREFLIGHT-PASS.json`).state_sha256, "Rollback left state unchanged");
    // A prior kit measures this file from the state the earlier files leave:
    // the previous kit's rehearsal answer, from the same starting state.
    let from = b;
    if (prior) {
      const earlier = json("prior-state.json");
      need(earlier.state_sha256 === prior.state_sha256, "prior-state.json is the rehearsal env.json prior names");
      base(earlier.state);
      checkHistoryAppend(earlier.state, b, priorRows, priorMigrations.at(-1).version, null);
      from = earlier.state;
    }
    const d = delta(r.state, from), text = deltaText(d);
    writeFileSync(`${R}/${target}/DELTA.json`, text, { flag: "wx" });
    log(`rehearsal delta written (sha256 ${sha(text)})${prior ? ` on top of ${priorMigrations.map(m => m.version).join(", ")}` : ""}; approve after review`);
    console.log(JSON.stringify({ target, rehearsal: "ROLLED BACK, delta written", post_history: r.state.history_count, rollback_clean: true, delta_sha256: sha(text), keys: Object.keys(d), locks_held: locks, ...(prior ? { on_top_of: priorMigrations.map(m => m.version) } : {}) }));
  }
  const TOOL_FILES = ["runner.mjs", "lifecycle-cte.sql", "state-select.sql"];
  const REHEARSAL_FILES = ["rehearsal.attempt.json", "rehearsal.response.json", "rehearsal-readback.attempt.json", "rehearsal-readback.response.json", "rehearsal.sql", "DELTA.json"];
  function reuse() {
    const dir = argv[2];
    need(dir && existsSync(`${dir}/env.json`), "--reuse needs the dry run's kit directory for this migration");
    sameAllowance(`${target}/PREFLIGHT-PASS.json`, "Preflight");
    const pass = json(`${target}/PREFLIGHT-PASS.json`), b = json(`${target}/preflight.response.json`).body[0].state;
    need(pass.passed && Date.now() - pass.completed_at < 900000, "Fresh preflight (15 min)");
    need(!existsSync(`${R}/${target}/rehearsal.attempt.json`), "Phase already attempted: rehearsal");
    const bytes = n => readFileSync(`${dir}/${n}`), other = n => JSON.parse(readFileSync(`${dir}/${n}`, "utf8"));
    const env = other("env.json"), dryPreflight = other(`${target}/PREFLIGHT-PASS.json`);
    const from = env.prior ? other("prior-state.json") : other(`${target}/preflight.response.json`).body[0];
    const sent = other(`${target}/rehearsal.attempt.json`);
    const shas = read_ => Object.fromEntries(TOOL_FILES.map(n => [n, sha(read_(n))]));
    const there = {
      env, target: sent.target, projectRef: sent.project_ref, preflight: dryPreflight, rehearsal: other(`${target}/rehearsal.response.json`), readback: other(`${target}/rehearsal-readback.response.json`),
      files: shas(bytes), migrationSha256: sha(bytes(ENV.file)), allowance: dryPreflight.out_of_order_allowance?.used === true,
      applied: existsSync(`${dir}/${target}/apply.attempt.json`), fromState: from.state, fromStateSha256: from.state_sha256,
    };
    const here = { target, projectRef: refs[target], toolCommit: ENV.tool_commit, file: ENV.file, pin: PIN, prior, allowance, toolSha256: ENV.tool_sha256, files: shas(n => readFileSync(`${R}/${n}`)), state: b, stateSha256: pass.state_sha256 };
    const refusal = rehearsalReuseRefusal({ here, there, now: Date.now() });
    need(!refusal, `The dry run's rehearsal is not reused: ${refusal}`);
    // The dry run's answer must also be this file's one-row append on this
    // run's own preflight, and its DELTA.json the change between the two.
    const r = there.rehearsal.body[0], text = bytes(`${target}/DELTA.json`).toString("utf8");
    checkHistory(r.state, b);
    need(text === deltaText(delta(r.state, b)), "The dry run's rehearsal is not reused: its DELTA.json is not the change from this run's preflight");
    // All read before the first is written, so a missing one leaves this kit free to rehearse.
    const copies = REHEARSAL_FILES.map(n => [n, bytes(`${target}/${n}`)]);
    for (const [n, content] of copies) writeFileSync(`${R}/${target}/${n}`, content, { flag: "wx" });
    save(`${target}/REUSED-REHEARSAL.json`, { at_et: now(), run: env.run, main: env.merge, migration_sha256: PIN, tool_sha256: ENV.tool_sha256, tool_commit: ENV.tool_commit, state_sha256: pass.state_sha256, post_state_sha256: r.state_sha256, delta_sha256: sha(text) });
    log(`rehearsal taken over from dry run ${env.run.id}; no lock was taken for it in this run (delta sha256 ${sha(text)})`);
    console.log(JSON.stringify({ target, rehearsal: "REUSED from the dry run, nothing sent", dry_run: env.run.id, delta_sha256: sha(text) }));
  }
  async function approve() {
    const shaArg = argv[2], text = read(`${target}/DELTA.json`);
    need(/^[0-9a-f]{64}$/.test(shaArg ?? "") && sha(text) === shaArg, "Approve with the exact DELTA.json sha256");
    sameAllowance(`${target}/PREFLIGHT-PASS.json`, "Preflight");
    const r = json(`${target}/rehearsal.response.json`).body[0];
    // The digest only shows which file was reviewed. Recompute the delta so that
    // what was reviewed is also what the rehearsal did.
    // Kits with prior files are rehearsal-only, so approval always starts
    // from this kit's own preflight.
    const before = json(`${target}/preflight.response.json`).body[0].state;
    need(text === deltaText(delta(r.state, before)), "DELTA.json must match the recorded preflight and rehearsal");
    save(`${target}/REHEARSAL-PASS.json`, { passed: true, at_et: now(), post_state_sha256: r.state_sha256, rollback_readback_equals_preflight: true, rehearsal_sql_sha256: sha(read(`${target}/rehearsal.sql`)), delta_sha256: shaArg, approved_by: "the operator lane after reviewing DELTA.json against the migration content", ...(existsSync(`${R}/${target}/REUSED-REHEARSAL.json`) ? { reused_from: json(`${target}/REUSED-REHEARSAL.json`).run } : {}), out_of_order_allowance: json(`${target}/PREFLIGHT-PASS.json`).out_of_order_allowance ?? { used: false } });
    log(`delta ${shaArg} approved; REHEARSAL-PASS written`);
    console.log(JSON.stringify({ target, approved: shaArg }));
  }
  async function apply() {
    need(json(`${target}/REHEARSAL-PASS.json`).passed, "Rehearsal PASS first");
    sameAllowance(`${target}/REHEARSAL-PASS.json`, "Rehearsal");
    const reusedFrom = json(`${target}/REHEARSAL-PASS.json`).reused_from;
    const tooOld = reusedFrom ? reuseAgeRefusal(reusedFrom.started_ms, Date.now()) : null;
    need(!tooOld, `The reused rehearsal is too old to apply: ${tooOld}; nothing was sent. Dispatch again without it`);
    const q = wrapper(true);
    writeFileSync(`${R}/${target}/apply.sql`, q, { flag: "wx" });
    save(`${target}/apply-manifest.json`, { target, main: MAIN, wrapper_sha256: sha(q), migrations: migrations.map(({ file, version, sha256 }) => ({ file, version, sha256 })), backup: json(`${target}/PREFLIGHT-PASS.json`).backup, out_of_order_allowance: json(`${target}/REHEARSAL-PASS.json`).out_of_order_allowance });
    const locks = reportHeldLocks("apply", await request("apply", q, true));
    console.log(JSON.stringify({ target, committed_http_success: true, locks_held: locks }));
  }
  async function verify() {
    need(json(`${target}/apply.response.json`).http_status === 201, "Successful apply required");
    sameAllowance(`${target}/REHEARSAL-PASS.json`, "Rehearsal");
    const r = await request("verify", readQ), b = json(`${target}/preflight.response.json`).body[0].state;
    need(r.ro === "on", "Read-only");
    checkHistory(r.state, b);
    need(r.state_sha256 === json(`${target}/REHEARSAL-PASS.json`).post_state_sha256, "Read-back equals the validated rehearsal");
    const outOfOrder = allowanceRecord(allowance, b.latest_version);
    const proof = { passed: true, target, project_ref: refs[target], at_et: now(), main: MAIN, history_before: b.history_count, history_after: r.state.history_count, latest_version: r.state.latest_version, state_sha256: r.state_sha256, delta_sha256: json(`${target}/REHEARSAL-PASS.json`).delta_sha256, backup: json(`${target}/PREFLIGHT-PASS.json`).backup, out_of_order_allowance: outOfOrder, ...(json(`${target}/REHEARSAL-PASS.json`).reused_from ? { rehearsal_reused_from: json(`${target}/REHEARSAL-PASS.json`).reused_from } : {}), smoke: "not run; catalog/history proof with reviewed delta" };
    save(`${target}/VERIFY-PASS.json`, proof);
    const caps = [...["preflight", "backups", "rehearsal", "rehearsal-readback", "apply", "verify", ...["smoke", "smoke2"].filter(n => existsSync(`${R}/${target}/${n}.attempt.json`))].flatMap(n => [`${target}/${n}.attempt.json`, `${target}/${n}.response.json`]), ...["PREFLIGHT-PASS.json", "REHEARSAL-PASS.json", "VERIFY-PASS.json", "rehearsal.sql", "apply.sql", "apply-manifest.json", ...["REUSED-REHEARSAL.json", "rehearsal.locks-held.json", "apply.locks-held.json"].filter(n => existsSync(`${R}/${target}/${n}`))].map(n => `${target}/${n}`), ...files, "runner.mjs", "lifecycle-cte.sql", "state-select.sql", "env.json", `${target}/DELTA.json`].map(path => { const x = readFileSync(`${R}/${path}`); return { path, bytes: x.length, sha256: sha(x) }; });
    const receipt = { schema: 1, kind: "hosted-migration-apply-verification-evidence", integration_pr: ENV.pr, integration_merge: MAIN, target, project_ref: refs[target], system_identifier: systems[target], migrations: migrations.map(({ file, version, sha256 }) => ({ path: `supabase/migrations/${file}`, version, sha256 })), application: { outcome: "APPLIED", observed_et: json(`${target}/apply.response.json`).at_et, wrapper_sha256: json(`${target}/apply-manifest.json`).wrapper_sha256, one_transaction: true }, out_of_order_allowance: outOfOrder, verification: { outcome: "PASS", ...proof }, captures: caps, limits: "Catalog, grants, cron and exact history only; no end-to-end acceptance and no issue closure claimed.", worklist_records_closed: [] };
    mkdirSync(`${R}/receipts`, { recursive: true });
    const out = `${R}/receipts/${target}-${VERSION}.json`;
    writeFileSync(out, `${JSON.stringify(receipt, null, 2)}\n`, { flag: "wx" });
    log(`VERIFY PASS history ${b.history_count} -> ${r.state.history_count}${allowance ? ` (out-of-order allowance ${allowance.stamp}, latest_version kept ${b.latest_version})` : ""}; receipt ${out}`);
    console.log(JSON.stringify({ target, result: "PASS", history: r.state.history_count, receipt: out }));
  }
  if (mode === "--approve") await approve();
  else if (mode === "--preflight") await preflight();
  else if (mode === "--rehearse") await rehearse();
  else if (mode === "--reuse") reuse();
  else if (mode === "--apply") await apply();
  else await verify();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
