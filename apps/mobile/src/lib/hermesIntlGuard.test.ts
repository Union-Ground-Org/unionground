import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// BUG-UNIONGROUND-PHONE-ANALYTICS-CRASH-WHERE-INTL-LISTFORMAT-IS-MISSING-20261214
// & ledger 1836: Hermes pinned in apps/mobile (v0.17.0 / React Native 0.86.3)
// provides Intl.Collator, Intl.DateTimeFormat, Intl.NumberFormat and
// Intl.getCanonicalLocales, but does not provide the constructors/methods
// listed below. Vitest runs on Node, which provides them all, so this guard
// parses every shipped mobile source file (and every local shared module it
// imports, including literal dynamic imports and Metro platform variants) and
// fails if any Hermes-missing Intl API is called or constructed without a
// proven runtime feature check.

export const HERMES_MISSING_INTL_APIS: ReadonlySet<string> = new Set([
  'ListFormat',
  'RelativeTimeFormat',
  'DisplayNames',
  'Segmenter',
  'PluralRules',
  'Locale',
  'DurationFormat',
  'supportedValuesOf',
]);

const HERMES_MISSING_FORMAT_METHODS: ReadonlySet<string> = new Set([
  'formatRange',
  'formatRangeToParts',
]);

const SKIP_DIRS = new Set(['node_modules', '__tests__', 'dist', '.expo', 'android', 'ios', 'scripts']);
const SOURCE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
const RESOLVE_EXTS: readonly string[] = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const METRO_PLATFORMS: readonly string[] = ['.ios', '.android', '.native', ''];
const TEST_OR_DECL = /(?:\.(?:test|spec)\.[cm]?[tj]sx?|\.d\.[cm]?ts)$/u;
const QUICK_SCAN = /\bIntl\b|\bformatRange(?:ToParts)?\b/u;

type Violation = { file: string; line: number; api: string; message: string };

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (true) {
    if (ts.isParenthesizedExpression(current)
      || ts.isNonNullExpression(current)
      || ts.isAsExpression(current)
      || ts.isSatisfiesExpression(current)
      || ts.isTypeAssertionExpression(current)) {
      current = current.expression;
    } else {
      return current;
    }
  }
}

function isIntlIdentifier(expr: ts.Expression): boolean {
  const inner = unwrapExpression(expr);
  if (ts.isIdentifier(inner)) return inner.text === 'Intl';
  if (ts.isPropertyAccessExpression(inner) && inner.name.text === 'Intl') {
    const host = unwrapExpression(inner.expression);
    return ts.isIdentifier(host) && (host.text === 'globalThis' || host.text === 'window' || host.text === 'self');
  }
  return false;
}

function missingIntlProperty(expr: ts.Expression): string | null {
  const inner = unwrapExpression(expr);
  if (ts.isPropertyAccessExpression(inner) && isIntlIdentifier(inner.expression)) {
    return HERMES_MISSING_INTL_APIS.has(inner.name.text) ? inner.name.text : null;
  }
  if (ts.isElementAccessExpression(inner) && isIntlIdentifier(inner.expression) && ts.isStringLiteralLike(inner.argumentExpression)) {
    return HERMES_MISSING_INTL_APIS.has(inner.argumentExpression.text) ? inner.argumentExpression.text : null;
  }
  return null;
}

function extractAliasedApi(initializer: ts.Expression): string | null {
  const inner = unwrapExpression(initializer);
  const direct = missingIntlProperty(inner);
  if (direct) return direct;
  if (ts.isConditionalExpression(inner)) {
    return extractAliasedApi(inner.whenTrue) ?? extractAliasedApi(inner.whenFalse);
  }
  if (ts.isBinaryExpression(inner) && (
    inner.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    || inner.operatorToken.kind === ts.SyntaxKind.BarBarToken
    || inner.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  )) {
    return extractAliasedApi(inner.left) ?? extractAliasedApi(inner.right);
  }
  return null;
}

type MethodTarget = { methodName: string; receiver: ts.Expression };

function stableReceiverKey(expr: ts.Expression): string | null {
  const inner = unwrapExpression(expr);
  if (ts.isIdentifier(inner)) return `id:${inner.text}`;
  if (inner.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  if (ts.isPropertyAccessExpression(inner)) {
    const base = stableReceiverKey(inner.expression);
    return base ? `${base}.${inner.name.text}` : null;
  }
  if (ts.isElementAccessExpression(inner) && ts.isStringLiteralLike(inner.argumentExpression)) {
    const base = stableReceiverKey(inner.expression);
    return base ? `${base}.${inner.argumentExpression.text}` : null;
  }
  return null;
}

function intlFormatterCtorName(expr: ts.Expression): string | null {
  const inner = unwrapExpression(expr);
  if (!ts.isNewExpression(inner) && !ts.isCallExpression(inner)) return null;
  const callee = unwrapExpression(inner.expression);
  if (ts.isPropertyAccessExpression(callee) && isIntlIdentifier(callee.expression)) {
    return callee.name.text;
  }
  if (ts.isElementAccessExpression(callee) && isIntlIdentifier(callee.expression) && ts.isStringLiteralLike(callee.argumentExpression)) {
    return callee.argumentExpression.text;
  }
  return null;
}

function intlPrototypeCtorName(expr: ts.Expression): string | null {
  const inner = unwrapExpression(expr);
  const isProto = (ts.isPropertyAccessExpression(inner) && inner.name.text === 'prototype')
    || (ts.isElementAccessExpression(inner) && ts.isStringLiteralLike(inner.argumentExpression) && inner.argumentExpression.text === 'prototype');
  if (!isProto) return null;
  const ctor = unwrapExpression(inner.expression);
  if (ts.isPropertyAccessExpression(ctor) && isIntlIdentifier(ctor.expression)) {
    return ctor.name.text;
  }
  if (ts.isElementAccessExpression(ctor) && isIntlIdentifier(ctor.expression) && ts.isStringLiteralLike(ctor.argumentExpression)) {
    return ctor.argumentExpression.text;
  }
  return null;
}

function receiversMatch(guardReceiver: ts.Expression, callReceiver: ts.Expression): boolean {
  const guardKey = stableReceiverKey(guardReceiver);
  const callKey = stableReceiverKey(callReceiver);
  if (guardKey !== null && callKey !== null) return guardKey === callKey;
  const callCtor = intlFormatterCtorName(callReceiver);
  const guardProtoCtor = intlPrototypeCtorName(guardReceiver);
  if (callCtor !== null && guardProtoCtor !== null) return callCtor === guardProtoCtor;
  return false;
}

function extractFormatMethodCall(callee: ts.Expression): MethodTarget | null {
  const inner = unwrapExpression(callee);
  if (ts.isPropertyAccessExpression(inner) && HERMES_MISSING_FORMAT_METHODS.has(inner.name.text)) {
    return { methodName: inner.name.text, receiver: unwrapExpression(inner.expression) };
  }
  if (ts.isElementAccessExpression(inner) && ts.isStringLiteralLike(inner.argumentExpression)
    && HERMES_MISSING_FORMAT_METHODS.has(inner.argumentExpression.text)) {
    return { methodName: inner.argumentExpression.text, receiver: unwrapExpression(inner.expression) };
  }
  return null;
}

function isTargetRef(expr: ts.Expression, api: string, alias: string | null, methodTarget: MethodTarget | null): boolean {
  const inner = unwrapExpression(expr);
  if (methodTarget) {
    if (ts.isPropertyAccessExpression(inner) && inner.name.text === methodTarget.methodName) {
      return receiversMatch(inner.expression, methodTarget.receiver);
    }
    if (ts.isElementAccessExpression(inner) && ts.isStringLiteralLike(inner.argumentExpression)
      && inner.argumentExpression.text === methodTarget.methodName) {
      return receiversMatch(inner.expression, methodTarget.receiver);
    }
    return false;
  }
  if (missingIntlProperty(inner) === api) return true;
  if (alias && ts.isIdentifier(inner) && inner.text === alias) return true;
  return false;
}

function isTypeofTarget(expr: ts.Expression, api: string, alias: string | null, methodTarget: MethodTarget | null): boolean {
  const inner = unwrapExpression(expr);
  return ts.isTypeOfExpression(inner) && isTargetRef(inner.expression, api, alias, methodTarget);
}

function isInTarget(expr: ts.Expression, api: string, methodTarget: MethodTarget | null): boolean {
  const inner = unwrapExpression(expr);
  if (!ts.isBinaryExpression(inner) || inner.operatorToken.kind !== ts.SyntaxKind.InKeyword) return false;
  if (!ts.isStringLiteralLike(inner.left)) return false;
  if (methodTarget) {
    return inner.left.text === methodTarget.methodName && receiversMatch(inner.right, methodTarget.receiver);
  }
  return inner.left.text === api && isIntlIdentifier(inner.right);
}

function isStringText(expr: ts.Expression, value: string): boolean {
  const inner = unwrapExpression(expr);
  return ts.isStringLiteralLike(inner) && inner.text === value;
}

function isUndefinedLiteral(expr: ts.Expression): boolean {
  const inner = unwrapExpression(expr);
  return (ts.isIdentifier(inner) && inner.text === 'undefined')
    || ts.isVoidExpression(inner);
}

function isNullishLiteral(expr: ts.Expression): boolean {
  const inner = unwrapExpression(expr);
  return isUndefinedLiteral(inner) || inner.kind === ts.SyntaxKind.NullKeyword;
}

function isBooleanTargetCall(expr: ts.Expression, api: string, alias: string | null, methodTarget: MethodTarget | null): boolean {
  const inner = unwrapExpression(expr);
  return ts.isCallExpression(inner)
    && ts.isIdentifier(inner.expression)
    && inner.expression.text === 'Boolean'
    && inner.arguments.length === 1
    && inner.arguments[0] !== undefined
    && isTargetRef(inner.arguments[0], api, alias, methodTarget);
}

function matchesBinaryPair(
  left: ts.Expression,
  right: ts.Expression,
  checkA: (expr: ts.Expression) => boolean,
  checkB: (expr: ts.Expression) => boolean,
): boolean {
  return (checkA(left) && checkB(right)) || (checkA(right) && checkB(left));
}

function isNegativeGuardCheck(condition: ts.Expression, api: string, alias: string | null, methodTarget: MethodTarget | null): boolean {
  const inner = unwrapExpression(condition);
  if (ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.ExclamationToken) {
    return isPositiveGuardCheck(inner.operand, api, alias, methodTarget);
  }
  if (ts.isBinaryExpression(inner)) {
    const op = inner.operatorToken.kind;
    // De Morgan: !(A || B) === !A && !B, so either branch failing existence suffices.
    if (op === ts.SyntaxKind.BarBarToken) {
      return isNegativeGuardCheck(inner.left, api, alias, methodTarget)
        || isNegativeGuardCheck(inner.right, api, alias, methodTarget);
    }
    // De Morgan: !(A && B) === !A || !B, so BOTH branches must prove absence.
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      return isNegativeGuardCheck(inner.left, api, alias, methodTarget)
        && isNegativeGuardCheck(inner.right, api, alias, methodTarget);
    }
    if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) {
      return matchesBinaryPair(
        inner.left,
        inner.right,
        (expr) => isTypeofTarget(expr, api, alias, methodTarget),
        (expr) => isStringText(expr, 'function'),
      );
    }
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) {
      // Strict `=== null` is false for `undefined`, so it does not prove presence on the negated/else path.
      const valueCheck = op === ts.SyntaxKind.EqualsEqualsToken ? isNullishLiteral : isUndefinedLiteral;
      return matchesBinaryPair(
        inner.left,
        inner.right,
        (expr) => isTypeofTarget(expr, api, alias, methodTarget),
        (expr) => isStringText(expr, 'undefined'),
      ) || matchesBinaryPair(
        inner.left,
        inner.right,
        (expr) => isTargetRef(expr, api, alias, methodTarget),
        valueCheck,
      );
    }
  }
  return false;
}

function isPositiveGuardCheck(condition: ts.Expression, api: string, alias: string | null, methodTarget: MethodTarget | null): boolean {
  const inner = unwrapExpression(condition);
  if (ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.ExclamationToken) {
    return isNegativeGuardCheck(inner.operand, api, alias, methodTarget);
  }
  if (ts.isBinaryExpression(inner)) {
    const op = inner.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      return isPositiveGuardCheck(inner.left, api, alias, methodTarget)
        || isPositiveGuardCheck(inner.right, api, alias, methodTarget);
    }
    // Every successful OR branch must prove existence; `typeof Intl.ListFormat === 'function' || flag` fails.
    if (op === ts.SyntaxKind.BarBarToken) {
      return isPositiveGuardCheck(inner.left, api, alias, methodTarget)
        && isPositiveGuardCheck(inner.right, api, alias, methodTarget);
    }
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) {
      return matchesBinaryPair(
        inner.left,
        inner.right,
        (expr) => isTypeofTarget(expr, api, alias, methodTarget),
        (expr) => isStringText(expr, 'function'),
      );
    }
    if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) {
      // Strict `!== null` is true for `undefined`, so it does not prove presence.
      const valueCheck = op === ts.SyntaxKind.ExclamationEqualsToken ? isNullishLiteral : isUndefinedLiteral;
      return matchesBinaryPair(
        inner.left,
        inner.right,
        (expr) => isTypeofTarget(expr, api, alias, methodTarget),
        (expr) => isStringText(expr, 'undefined'),
      ) || matchesBinaryPair(
        inner.left,
        inner.right,
        (expr) => isTargetRef(expr, api, alias, methodTarget),
        valueCheck,
      );
    }
    if (op === ts.SyntaxKind.InKeyword) {
      return isInTarget(inner, api, methodTarget);
    }
    return false;
  }
  return isTargetRef(inner, api, alias, methodTarget) || isBooleanTargetCall(inner, api, alias, methodTarget);
}

function blockAlwaysExits(stmt: ts.Statement): boolean {
  if (ts.isReturnStatement(stmt) || ts.isThrowStatement(stmt)) return true;
  if (ts.isBlock(stmt)) {
    return stmt.statements.some((inner) => ts.isReturnStatement(inner) || ts.isThrowStatement(inner));
  }
  return false;
}

function hasRuntimeFeatureGuard(node: ts.Node, api: string, alias: string | null, methodTarget: MethodTarget | null): boolean {
  let current: ts.Node | undefined = node;
  while (current && current.parent) {
    const parent: ts.Node = current.parent;
    if (ts.isIfStatement(parent)) {
      if (parent.thenStatement === current && isPositiveGuardCheck(parent.expression, api, alias, methodTarget)) {
        return true;
      }
      if (parent.elseStatement === current && isNegativeGuardCheck(parent.expression, api, alias, methodTarget)) {
        return true;
      }
    }
    if (ts.isConditionalExpression(parent)) {
      if (parent.whenTrue === current && isPositiveGuardCheck(parent.condition, api, alias, methodTarget)) {
        return true;
      }
      if (parent.whenFalse === current && isNegativeGuardCheck(parent.condition, api, alias, methodTarget)) {
        return true;
      }
    }
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      && parent.right === current && isPositiveGuardCheck(parent.left, api, alias, methodTarget)) {
      return true;
    }
    if (ts.isBlock(parent) || ts.isSourceFile(parent)) {
      const idx = parent.statements.indexOf(current as ts.Statement);
      for (let i = 0; i < idx; i += 1) {
        const sibling = parent.statements[i];
        if (sibling && ts.isIfStatement(sibling) && blockAlwaysExits(sibling.thenStatement)
          && isNegativeGuardCheck(sibling.expression, api, alias, methodTarget)) {
          return true;
        }
      }
    }
    current = parent;
  }
  return false;
}

function scriptKindFor(fileName: string): ts.ScriptKind {
  return fileName.endsWith('.tsx') ? ts.ScriptKind.TSX
    : fileName.endsWith('.jsx') ? ts.ScriptKind.JSX
      : fileName.endsWith('.js') || fileName.endsWith('.mjs') || fileName.endsWith('.cjs') ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;
}

export function findUnguardedHermesIntlUsages(sourceText: string, fileName: string): Violation[] {
  if (!QUICK_SCAN.test(sourceText)) return [];
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, scriptKindFor(fileName));
  const violations: Violation[] = [];
  const aliasScopes: Map<string, string>[] = [new Map()];

  const lookupAlias = (name: string): string | null => {
    for (let i = aliasScopes.length - 1; i >= 0; i -= 1) {
      const hit = aliasScopes[i]!.get(name);
      if (hit) return hit;
    }
    return null;
  };

  const addViolation = (node: ts.Node, api: string, message: string): void => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    violations.push({ file: fileName, line, api, message });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isTypeNode(node)) return;

    const opensScope = ts.isBlock(node) || ts.isFunctionLike(node);
    if (opensScope) aliasScopes.push(new Map());

    if (ts.isVariableDeclaration(node) && node.initializer) {
      if (ts.isIdentifier(node.name)) {
        const aliased = extractAliasedApi(node.initializer);
        if (aliased) aliasScopes[aliasScopes.length - 1]!.set(node.name.text, aliased);
      } else if (ts.isObjectBindingPattern(node.name) && isIntlIdentifier(node.initializer)) {
        for (const element of node.name.elements) {
          const propName = element.propertyName && ts.isIdentifier(element.propertyName)
            ? element.propertyName.text
            : ts.isIdentifier(element.name) ? element.name.text : null;
          const localName = ts.isIdentifier(element.name) ? element.name.text : null;
          if (propName && localName && HERMES_MISSING_INTL_APIS.has(propName)) {
            aliasScopes[aliasScopes.length - 1]!.set(localName, propName);
          }
        }
      }
    }

    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      const optionalCall = ts.isCallExpression(node) && node.questionDotToken !== undefined;
      const directApi = missingIntlProperty(callee);
      if (directApi && !optionalCall && !hasRuntimeFeatureGuard(node, directApi, null, null)) {
        addViolation(node, `Intl.${directApi}`, `Unguarded Intl.${directApi} usage (absent in Hermes)`);
      } else if (ts.isIdentifier(callee)) {
        const aliasedApi = lookupAlias(callee.text);
        if (aliasedApi && !optionalCall && !hasRuntimeFeatureGuard(node, aliasedApi, callee.text, null)) {
          addViolation(node, `Intl.${aliasedApi}`, `Unguarded aliased Intl.${aliasedApi} (${callee.text}) usage (absent in Hermes)`);
        }
      } else if (ts.isCallExpression(node)) {
        const formatMethod = extractFormatMethodCall(callee);
        // Note: fmt?.formatRange(a, b) and fmt?.["formatRange"](a, b) only guard fmt, NOT formatRange.
        // Only an optional call (fmt.formatRange?.(...)) or a receiver-bound method guard is safe.
        if (formatMethod
          && !optionalCall
          && !hasRuntimeFeatureGuard(node, formatMethod.methodName, null, formatMethod)) {
          addViolation(node, formatMethod.methodName, `Unguarded ${formatMethod.methodName}() call (absent in older Hermes Intl)`);
        }
      }
    }

    ts.forEachChild(node, visit);
    if (opensScope) aliasScopes.pop();
  };

  visit(sourceFile);
  return violations;
}

function walkShippedFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkShippedFiles(full, out);
    } else if (SOURCE_EXTS.has(extname(entry.name)) && !TEST_OR_DECL.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

export function extractLocalImportSpecifiers(sourceText: string, fileName: string): string[] {
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, false, scriptKindFor(fileName));
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      if (node.moduleSpecifier.text.startsWith('.')) specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1 && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if ((isDynamicImport || isRequire) && node.arguments[0].text.startsWith('.')) {
        specifiers.push(node.arguments[0].text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers;
}

export function resolveLocalImports(fromFile: string, specifier: string): string[] {
  if (!specifier.startsWith('.')) return [];
  const base = resolve(dirname(fromFile), specifier);
  const candidates = new Set<string>();
  const addIfFile = (candidate: string): void => {
    if (existsSync(candidate) && statSync(candidate).isFile()) candidates.add(candidate);
  };
  addIfFile(base);
  const ext = extname(base);
  const stem = SOURCE_EXTS.has(ext) ? base.slice(0, -ext.length) : base;
  for (const platform of METRO_PLATFORMS) {
    for (const candidateExt of RESOLVE_EXTS) {
      addIfFile(`${stem}${platform}${candidateExt}`);
      addIfFile(resolve(base, `index${platform}${candidateExt}`));
    }
  }
  return [...candidates].sort();
}

function collectShippedMobileGraph(mobileRoot: string): string[] {
  const entryRoots = ['app', 'src', 'modules'].map((dir) => resolve(mobileRoot, dir));
  const queue = entryRoots.flatMap((dir) => walkShippedFiles(dir));
  const seen = new Set<string>();
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const specifier of extractLocalImportSpecifiers(source, file)) {
      for (const resolved of resolveLocalImports(file, specifier)) {
        if (!seen.has(resolved) && !TEST_OR_DECL.test(resolved)) {
          queue.push(resolved);
        }
      }
    }
  }
  return [...seen].sort();
}

describe('Hermes Intl compatibility guard for shipped mobile source', () => {
  it('flags unguarded Hermes-missing Intl constructors, aliases, casts, OR-mention bypasses and formatRange calls', () => {
    const unguardedCases: ReadonlyArray<[string, string]> = [
      ['new Intl.ListFormat("en").format(["a", "b"]);', 'Intl.ListFormat'],
      ['new globalThis.Intl.RelativeTimeFormat("en").format(-1, "day");', 'Intl.RelativeTimeFormat'],
      ['new Intl.DisplayNames("en", { type: "region" }).of("US");', 'Intl.DisplayNames'],
      ['new Intl.Segmenter("en").segment("hi");', 'Intl.Segmenter'],
      ['new Intl.PluralRules("en").select(2);', 'Intl.PluralRules'],
      ['new Intl.Locale("en-US");', 'Intl.Locale'],
      ['new Intl.DurationFormat("en").format({ hours: 1 });', 'Intl.DurationFormat'],
      ['Intl.supportedValuesOf("timeZone");', 'Intl.supportedValuesOf'],
      ['const LF = Intl.ListFormat; new LF("en").format(["a"]);', 'Intl.ListFormat'],
      ['const { ListFormat } = Intl; new ListFormat("en").format(["a"]);', 'Intl.ListFormat'],
      ['const fmt = new Intl.DateTimeFormat("en"); fmt.formatRange(new Date(), new Date());', 'formatRange'],
      ['const fmt = new Intl.DateTimeFormat("en"); fmt?.formatRange(new Date(), new Date());', 'formatRange'],
      ['if (typeof Intl.ListFormat !== "function") { new Intl.ListFormat("en").format(["a"]); }', 'Intl.ListFormat'],
      ['if (typeof Intl.ListFormat === "function" || flag) { new Intl.ListFormat("en").format(["a"]); }', 'Intl.ListFormat'],
      ['if (Boolean(Intl.ListFormat) || flag) { new Intl.ListFormat("en").format(["a"]); }', 'Intl.ListFormat'],
      ['if (inspect(Intl.ListFormat)) { new Intl.ListFormat("en").format(["a"]); }', 'Intl.ListFormat'],
      ['if (typeof Intl.ListFormat !== "function" && flag) return; new Intl.ListFormat("en").format(["a"]);', 'Intl.ListFormat'],
      ['new (Intl as any).ListFormat("en").format(["a"]);', 'Intl.ListFormat'],
      ['new (globalThis as any).Intl.ListFormat("en").format(["a"]);', 'Intl.ListFormat'],
      // Ledger 1840: strict null-only comparisons pass when missing Intl APIs are undefined.
      ['if (!(Intl.ListFormat === null)) { new Intl.ListFormat("en").format(["a"]); }', 'Intl.ListFormat'],
      ['if (Intl.ListFormat !== null) { new Intl.ListFormat("en").format(["a"]); }', 'Intl.ListFormat'],
      ['if (Intl.ListFormat === null) return ""; new Intl.ListFormat("en").format(["a"]);', 'Intl.ListFormat'],
      ['const LF = Intl.ListFormat; if (LF !== null) { new LF("en").format(["a"]); }', 'Intl.ListFormat'],
      ['const fmt = new Intl.DateTimeFormat("en"); if (fmt.formatRange !== null) { fmt.formatRange(0, 1); }', 'formatRange'],
      // Ledger 1840: format method guard must bind to the called receiver, and literal bracket calls must be scanned.
      ['const other = { formatRange() {} }; if (typeof other["formatRange"] === "function") { new Intl.DateTimeFormat("en").formatRange(0, 1); }', 'formatRange'],
      ['const other = { formatRange() {} }; const fmt = new Intl.DateTimeFormat("en"); if (typeof other.formatRange === "function") { fmt.formatRange(0, 1); }', 'formatRange'],
      ['const other = { formatRange() {} }; const fmt = new Intl.DateTimeFormat("en"); if ("formatRange" in other) { fmt.formatRange(0, 1); }', 'formatRange'],
      ['const fmt = new Intl.DateTimeFormat("en"); fmt["formatRange"](0, 1);', 'formatRange'],
      ['const fmt = new Intl.DateTimeFormat("en"); fmt?.["formatRange"](0, 1);', 'formatRange'],
      ['const fmt = new Intl.DateTimeFormat("en"); fmt["formatRangeToParts"](0, 1);', 'formatRangeToParts'],
      ['if (typeof Intl.NumberFormat.prototype.formatRange === "function") { new Intl.DateTimeFormat("en").formatRange(0, 1); }', 'formatRange'],
    ];
    for (const [snippet, expectedApi] of unguardedCases) {
      const hits = findUnguardedHermesIntlUsages(snippet, 'sample.ts');
      expect(hits.map((hit) => hit.api), snippet).toContain(expectedApi);
    }
  });

  it('allows feature-checked Hermes-missing Intl usages and TypeScript type annotations', () => {
    const guardedSnippets: readonly string[] = [
      'const LF = typeof Intl !== "undefined" ? Intl.ListFormat : undefined; if (typeof LF === "function") { new LF("en").format(["a"]); }',
      'if (typeof Intl !== "undefined" && typeof Intl.ListFormat === "function") { new Intl.ListFormat("en").format(["a"]); }',
      'const zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];',
      'const zones = Intl.supportedValuesOf?.("timeZone") ?? [];',
      'const LF = Intl.ListFormat; if (typeof LF !== "function") return ""; new LF("en").format(["a"]);',
      'const LF = Intl.ListFormat; if (typeof LF !== "function" || otherFlag) return ""; new LF("en").format(["a"]);',
      'const fmt = new Intl.DateTimeFormat("en"); fmt.formatRange?.(new Date(), new Date());',
      'const fmt = new Intl.DateTimeFormat("en"); fmt?.formatRange?.(new Date(), new Date());',
      'if (typeof Intl.ListFormat === "function" || "ListFormat" in Intl) { new Intl.ListFormat("en").format(["a"]); }',
      'if (Intl.ListFormat != null) { new Intl.ListFormat("en").format(["a"]); }',
      'if (Intl.ListFormat !== undefined) { new Intl.ListFormat("en").format(["a"]); }',
      'if (Intl.ListFormat == null) return ""; new Intl.ListFormat("en").format(["a"]);',
      'if (Intl.ListFormat === undefined) return ""; new Intl.ListFormat("en").format(["a"]);',
      'const fmt = new Intl.DateTimeFormat("en"); if (typeof fmt.formatRange === "function") { fmt.formatRange(0, 1); }',
      'const fmt = new Intl.DateTimeFormat("en"); if (typeof fmt["formatRange"] === "function") { fmt["formatRange"](0, 1); }',
      'const fmt = new Intl.DateTimeFormat("en"); if ("formatRange" in fmt) { fmt.formatRange(0, 1); }',
      'const fmt = new Intl.DateTimeFormat("en"); fmt["formatRange"]?.(0, 1);',
      'if (typeof Intl.DateTimeFormat.prototype.formatRange === "function") { new Intl.DateTimeFormat("en").formatRange(0, 1); }',
      'type Opts = Intl.ListFormatOptions; export const x: Opts = { style: "long" };',
    ];
    for (const snippet of guardedSnippets) {
      expect(findUnguardedHermesIntlUsages(snippet, 'sample.ts'), snippet).toEqual([]);
    }
  });

  it('follows literal dynamic imports and Metro platform variants when walking local modules (ledger 1836)', () => {
    const root = mkdtempSync(join(tmpdir(), 'hermes-intl-guard-'));
    try {
      const mobileSrc = join(root, 'apps', 'mobile', 'src');
      const sharedLib = join(root, 'src', 'lib');
      mkdirSync(mobileSrc, { recursive: true });
      mkdirSync(sharedLib, { recursive: true });
      const entry = join(mobileSrc, 'entry.ts');
      const lazyShared = join(sharedLib, 'lazy.js');
      const iosVariant = join(mobileSrc, 'helper.ios.ts');
      const androidVariant = join(mobileSrc, 'helper.android.ts');
      writeFileSync(entry, [
        "export async function load() { return import('../../../src/lib/lazy'); }",
        "export { run } from './helper';",
      ].join('\n'));
      writeFileSync(lazyShared, 'export const format = (a) => new Intl.ListFormat("en").format(a);');
      writeFileSync(iosVariant, 'export const run = () => "ok";');
      writeFileSync(androidVariant, 'export const run = () => new Intl.Segmenter("en").segment("a");');

      const graph = collectShippedMobileGraph(join(root, 'apps', 'mobile'));
      expect(graph).toContain(lazyShared);
      expect(graph).toContain(iosVariant);
      expect(graph).toContain(androidVariant);

      const hits = graph.flatMap((file) => findUnguardedHermesIntlUsages(readFileSync(file, 'utf8'), file));
      expect(hits.map((hit) => hit.api).sort()).toEqual(['Intl.ListFormat', 'Intl.Segmenter']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('finds no unguarded Hermes-missing Intl API calls anywhere in shipped apps/mobile source or its local imports', () => {
    const mobileRoot = resolve(import.meta.dirname, '..', '..');
    const repoRoot = resolve(mobileRoot, '..', '..');
    const files = collectShippedMobileGraph(mobileRoot);
    expect(files.length).toBeGreaterThan(100);
    const relativeFiles = files.map((file) => relative(repoRoot, file).replaceAll('\\', '/'));
    // Sentinel shared src/ modules reachable from apps/mobile must stay in the scanned graph.
    expect(relativeFiles).toContain('src/features/charts/pareto.js');
    expect(relativeFiles).toContain('src/lib/zoneTime.js');

    const violations: Violation[] = [];
    for (const file of files) {
      const rel = relative(repoRoot, file).replaceAll('\\', '/');
      violations.push(...findUnguardedHermesIntlUsages(readFileSync(file, 'utf8'), rel));
    }
    expect(violations).toEqual([]);
    // Parses the whole shipped graph, so it slows with the runner's other worker.
  }, 60_000);
});
