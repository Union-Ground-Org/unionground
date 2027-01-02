import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = 'apps/mobile/package.json';
const hookWarning = 'react-hooks/exhaustive-deps';
const nextLineDirective = `// eslint-disable-next-line ${hookWarning}`;

/** @typedef {import('eslint').Linter.LintMessage} LintMessage */
/** @typedef {import('eslint').Linter.SuppressedLintMessage} SuppressedLintMessage */
/** @typedef {{ hookLintWarnings?: string[] }} HookLintManifest */

/**
 * @param {string} path
 * @param {Pick<LintMessage, 'ruleId' | 'message'>} message
 */
export function warningFingerprint(path, message) {
  const identity = JSON.stringify([path, message.ruleId, message.message]);
  const digest = createHash('sha256').update(identity).digest('hex').slice(0, 24);
  return `${path}:${digest}`;
}

/**
 * @param {string[]} entries
 * @param {string[]} allowed
 */
function excessWarnings(entries, allowed) {
  /** @type {Map<string, number>} */
  const available = new Map();
  for (const entry of allowed) available.set(entry, (available.get(entry) ?? 0) + 1);
  return entries.filter(entry => {
    const remaining = available.get(entry) ?? 0;
    if (remaining === 0) return true;
    available.set(entry, remaining - 1);
    return false;
  });
}

/**
 * @param {string[]} actual
 * @param {string[]} recorded
 * @param {string[]} [base]
 */
export function checkWarningBaseline(actual, recorded, base = recorded) {
  return {
    newWarnings: excessWarnings(actual, recorded),
    staleWarnings: excessWarnings(recorded, actual),
    addedToBaseline: excessWarnings(recorded, base),
  };
}

/**
 * @param {SuppressedLintMessage} message
 * @param {string[]} lines
 */
export function hasSuppressionReason(message, lines) {
  if (message.suppressions.some(({ justification }) => justification?.trim())) return true;
  // Existing next-line directives can explain the dependency choice in the
  // comment immediately above them, including in protected session code.
  if (lines[message.line - 2]?.trim() !== nextLineDirective) return false;
  return /^\/\/\s+(?!eslint[-\s])\S/u.test(lines[message.line - 3]?.trim() ?? '');
}

function readWarningBaseline() {
  /** @type {HookLintManifest} */
  const manifest = JSON.parse(readFileSync(resolve(mobileRoot, 'package.json'), 'utf8'));
  const recorded = manifest.hookLintWarnings;
  if (!Array.isArray(recorded) || recorded.some(entry => typeof entry !== 'string')) {
    throw new Error('The mobile package must declare a hookLintWarnings array.');
  }
  // The mobile job already materializes this manifest at the merge base for
  // the dependency audit. Reading the baseline needs no additional Git fetch.
  const baseRef = process.env.CI_BASE_SHA || 'origin/main';
  /** @param {string[]} args */
  const git = (...args) => execFileSync('git', args, {
    cwd: mobileRoot, encoding: 'utf8', env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  }).trim();
  const mergeBase = git('merge-base', baseRef, 'HEAD');
  /** @type {HookLintManifest} */
  const base = JSON.parse(git('show', `${mergeBase}:${manifestPath}`));
  return { recorded, base: base.hookLintWarnings };
}

async function main() {
  const { ESLint } = await import('eslint');
  const eslint = new ESLint({ cwd: mobileRoot });
  const files = await eslint.lintFiles(['src/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}']);
  /** @type {{ key: string, diagnostic: string }[]} */
  const warnings = [];
  /** @type {string[]} */
  const problems = [];
  for (const file of files) {
    const path = relative(mobileRoot, file.filePath).replaceAll('\\', '/');
    for (const message of file.messages) {
      const location = `${path}:${message.line ?? 1}:${message.column ?? 1}`;
      if (message.severity === 2) problems.push(`${location} ${message.message}`);
      else warnings.push({ key: warningFingerprint(path, message), diagnostic: `${location} ${message.message}` });
    }
    if (file.suppressedMessages.length) {
      const lines = readFileSync(file.filePath, 'utf8').split(/\r?\n/u);
      for (const message of file.suppressedMessages) {
        if (!hasSuppressionReason(message, lines)) problems.push(`${path}:${message.line} Explain the ${message.ruleId} suppression.`);
      }
    }
  }

  const actual = warnings.map(({ key }) => key).sort();
  if (process.argv.includes('--print-baseline')) {
    if (problems.length > 0) throw new Error(problems.join('\n'));
    console.log(JSON.stringify(actual, null, 2));
    return;
  }
  const { recorded, base } = readWarningBaseline();
  const { newWarnings, staleWarnings, addedToBaseline } = checkWarningBaseline(actual, recorded, base);
  for (const key of newWarnings) problems.push(warnings.find(warning => warning.key === key)?.diagnostic ?? key);
  for (const key of staleWarnings) problems.push(`Remove resolved hookLintWarnings entry ${key}.`);
  for (const key of addedToBaseline) problems.push(`The hook warning baseline grew at ${key}.`);
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exitCode = 1;
    return;
  }
  console.log(`Mobile hook lint passed for ${files.length} source files with ${actual.length} recorded warnings.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
