import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ACCOUNT_CASE_GRAPH_FKS_FORMAT = 'legacy-plus-dropins-v1';
export const ACCOUNT_CASE_GRAPH_FKS_FOLDER = 'account-case-graph-fks.d';
export const ACCOUNT_CASE_GRAPH_FKS_DIR_REL = 'scripts/account-case-graph-fks.d';
export const ACCOUNT_CASE_GRAPH_FKS_CONFIG = 'config.json';
export const defaultFksPath = resolve(dirname(fileURLToPath(import.meta.url)), '../account-case-graph-fks.json');

const MIGRATION_VERSION = /^[0-9]{14}$/u;
const MIGRATION_FILE = /^[0-9]{14}_[a-z0-9_]+\.sql$/u;
const SHA256_HEX = /^[a-f0-9]{64}$/u;
const ALLOWED_CONFIG_KEYS = new Set(['schema', 'format', 'legacy_last_version', 'legacy_extra_versions']);
const ALLOWED_DROPIN_KEYS = new Set(['schema', 'migration', 'migration_sha256', 'add', 'remove']);
const REQUIRED_FK_FIELDS = ['child', 'parent', 'name', 'columns', 'parent_columns', 'delete_rule', 'update_rule'];
const REQUIRED_REMOVE_FIELDS = ['child', 'name', 'parent'];

const pgArrayElement = (value) => (value === '' || /^null$/i.test(value) || /[{}",\\\s]/u.test(value)
  ? `"${value.replace(/["\\]/gu, '\\$&')}"` : value);

export function normalizeForeignKeyRow(row) {
  const text = (value) => (Array.isArray(value) ? `{${value.map((v) => pgArrayElement(String(v))).join(',')}}` : value);
  return { ...row, columns: text(row.columns), parent_columns: text(row.parent_columns) };
}

export function fkRowKey(row) {
  return `${row.child}\0${row.name}\0${row.parent}`;
}

export function compareFkRows(a, b) {
  if (a.child !== b.child) return a.child < b.child ? -1 : 1;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.parent !== b.parent) return a.parent < b.parent ? -1 : 1;
  return 0;
}

function assertValidFkRow(row, context) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new Error(`Invalid FK entry in ${context}: expected object`);
  }
  const normalized = normalizeForeignKeyRow(row);
  const keys = Object.keys(normalized);
  if (keys.length !== REQUIRED_FK_FIELDS.length || REQUIRED_FK_FIELDS.some((field) => typeof normalized[field] !== 'string' || !normalized[field].length)) {
    throw new Error(`Invalid FK entry in ${context}: expected exact non-empty string fields ${REQUIRED_FK_FIELDS.join(', ')}`);
  }
  return {
    child: normalized.child,
    parent: normalized.parent,
    name: normalized.name,
    columns: normalized.columns,
    parent_columns: normalized.parent_columns,
    delete_rule: normalized.delete_rule,
    update_rule: normalized.update_rule,
  };
}

function assertValidRemoveEntry(entry, context) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`Invalid FK removal entry in ${context}: expected object`);
  }
  const keys = Object.keys(entry);
  if (keys.length !== REQUIRED_REMOVE_FIELDS.length || REQUIRED_REMOVE_FIELDS.some((field) => typeof entry[field] !== 'string' || !entry[field].length)) {
    throw new Error(`Invalid FK removal entry in ${context}: expected exact non-empty string fields ${REQUIRED_REMOVE_FIELDS.join(', ')}`);
  }
  return entry;
}

export function isLegacyAllowedMigration(file, { legacyLastVersion, legacyExtraVersions = [] } = {}) {
  if (!legacyLastVersion) return true;
  const match = /^([0-9]{14})_/u.exec(file);
  if (!match) return false;
  const version = match[1];
  return version <= legacyLastVersion || legacyExtraVersions.includes(version);
}

export function parseFkConfigFile(bytes, pathLabel = ACCOUNT_CASE_GRAPH_FKS_CONFIG) {
  const parsed = JSON.parse(bytes.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid FK config ${pathLabel}: expected JSON object`);
  }
  const unknown = Object.keys(parsed).find((key) => !ALLOWED_CONFIG_KEYS.has(key));
  if (unknown) throw new Error(`Invalid FK config ${pathLabel}: unknown field ${unknown}`);
  if (parsed.schema !== 1) throw new Error(`Invalid FK config ${pathLabel}: schema must be 1`);
  if (parsed.format !== ACCOUNT_CASE_GRAPH_FKS_FORMAT) {
    throw new Error(`Unsupported account-case-graph FK format in ${pathLabel}: ${parsed.format}`);
  }
  if (typeof parsed.legacy_last_version !== 'string' || !MIGRATION_VERSION.test(parsed.legacy_last_version)) {
    throw new Error(`Invalid FK config ${pathLabel}: legacy_last_version must be a 14-digit migration version`);
  }
  if (!Array.isArray(parsed.legacy_extra_versions)) {
    throw new Error(`Invalid FK config ${pathLabel}: legacy_extra_versions must be an array of 14-digit migration versions`);
  }
  let previous = '';
  for (const version of parsed.legacy_extra_versions) {
    if (typeof version !== 'string' || !MIGRATION_VERSION.test(version)) {
      throw new Error(`Invalid FK config ${pathLabel}: legacy_extra_versions entries must be 14-digit migration versions`);
    }
    if (version <= parsed.legacy_last_version) {
      throw new Error(`Invalid FK config ${pathLabel}: legacy_extra_versions entry ${version} must be greater than legacy_last_version ${parsed.legacy_last_version}`);
    }
    if (version <= previous) {
      throw new Error(`Invalid FK config ${pathLabel}: legacy_extra_versions must be strictly sorted and unique`);
    }
    previous = version;
  }
  return {
    schema: 1,
    format: parsed.format,
    legacy_last_version: parsed.legacy_last_version,
    legacy_extra_versions: [...parsed.legacy_extra_versions],
  };
}

export function parseFkDropinFile(name, bytes) {
  if (!name.endsWith('.json')) {
    throw new Error(`Unexpected file in ${ACCOUNT_CASE_GRAPH_FKS_FOLDER}: ${name}`);
  }
  const expectedMigration = name.slice(0, -'.json'.length);
  if (!MIGRATION_FILE.test(expectedMigration)) {
    throw new Error(`Invalid FK drop-in file name: ${name} (expected <YYYYMMDDHHMMSS_name.sql>.json)`);
  }
  const parsed = JSON.parse(bytes.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid FK drop-in ${name}: expected JSON object`);
  }
  const unknown = Object.keys(parsed).find((key) => !ALLOWED_DROPIN_KEYS.has(key));
  if (unknown) throw new Error(`Invalid FK drop-in ${name}: unknown field ${unknown}`);
  if (parsed.schema !== 1) throw new Error(`Invalid FK drop-in ${name}: schema must be 1`);
  if (parsed.migration !== expectedMigration) {
    throw new Error(`Invalid FK drop-in ${name}: migration must equal ${expectedMigration}`);
  }
  if (typeof parsed.migration_sha256 !== 'string' || !SHA256_HEX.test(parsed.migration_sha256)) {
    throw new Error(`Invalid FK drop-in ${name}: migration_sha256 must be a 64-character lowercase hex digest`);
  }
  if (!Array.isArray(parsed.add) || !Array.isArray(parsed.remove)) {
    throw new Error(`Invalid FK drop-in ${name}: add and remove must be arrays`);
  }
  return {
    schema: 1,
    migration: parsed.migration,
    migration_sha256: parsed.migration_sha256,
    add: parsed.add.map((row) => assertValidFkRow(row, `${name}.add`)),
    remove: parsed.remove.map((entry) => assertValidRemoveEntry(entry, `${name}.remove`)),
  };
}

export function migrationFileSha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function migrationListDigest(migrationsDir, files) {
  const hash = createHash('sha256');
  for (const file of [...files].sort()) {
    const filePath = join(migrationsDir, file);
    if (!existsSync(filePath)) throw new Error(`Missing FK-relevant migration: ${file}`);
    hash.update(`${file}\0`);
    hash.update(readFileSync(filePath));
  }
  return hash.digest('hex');
}

export function readAccountCaseGraphFks(basePath = defaultFksPath, { dropinDir } = {}) {
  const baseline = JSON.parse(readFileSync(basePath, 'utf8'));
  if (!Array.isArray(baseline.foreign_keys)) {
    throw new Error(`Invalid FK catalogue ${basePath}: foreign_keys must be an array`);
  }

  const byKey = new Map();
  for (const row of baseline.foreign_keys) {
    const normalized = assertValidFkRow(row, basePath);
    const key = fkRowKey(normalized);
    if (byKey.has(key)) throw new Error(`Duplicate FK in ${basePath}: ${normalized.child}.${normalized.name}`);
    byKey.set(key, normalized);
  }

  const baselineForeignKeys = [...byKey.values()].sort(compareFkRows);
  const folder = dropinDir ?? join(dirname(basePath), ACCOUNT_CASE_GRAPH_FKS_FOLDER);
  if (!existsSync(folder)) {
    return {
      ...baseline,
      fk_format: 'legacy',
      legacy_last_version: null,
      legacy_extra_versions: [],
      baseline_foreign_keys: baselineForeignKeys,
      foreign_keys: baselineForeignKeys,
      all_known_foreign_keys: baselineForeignKeys,
      dropins: [],
    };
  }
  if (!lstatSync(folder).isDirectory() || lstatSync(folder).isSymbolicLink()) {
    throw new Error(`Invalid FK drop-in folder: ${folder}`);
  }

  const configPath = join(folder, ACCOUNT_CASE_GRAPH_FKS_CONFIG);
  if (!existsSync(configPath) || !lstatSync(configPath).isFile() || lstatSync(configPath).isSymbolicLink()) {
    throw new Error(`Missing or invalid FK drop-in config: ${configPath}`);
  }
  const config = parseFkConfigFile(readFileSync(configPath), configPath);

  const entries = readdirSync(folder).sort();
  const dropins = [];
  for (const name of entries) {
    const fullPath = join(folder, name);
    const stat = lstatSync(fullPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error(`FK drop-in entry must be a regular file (no symlinks or directories): ${fullPath}`);
    }
    if (name === 'README.md' || name === ACCOUNT_CASE_GRAPH_FKS_CONFIG) continue;
    const dropin = parseFkDropinFile(name, readFileSync(fullPath));
    for (const removed of dropin.remove) {
      const key = fkRowKey(removed);
      if (!byKey.has(key)) {
        throw new Error(`FK drop-in ${name} removes absent FK: ${removed.child}.${removed.name} -> ${removed.parent}`);
      }
      byKey.delete(key);
    }
    for (const added of dropin.add) {
      const key = fkRowKey(added);
      if (byKey.has(key)) {
        throw new Error(`FK drop-in ${name} adds already-present FK: ${added.child}.${added.name} -> ${added.parent}`);
      }
      byKey.set(key, added);
    }
    dropins.push(dropin);
  }

  const joined = [...byKey.values()].sort(compareFkRows);
  const allKnownFks = [...joined, ...dropins.flatMap((dropin) => dropin.remove)];
  return {
    ...baseline,
    fk_format: config.format,
    legacy_last_version: config.legacy_last_version,
    legacy_extra_versions: config.legacy_extra_versions,
    baseline_foreign_keys: baselineForeignKeys,
    foreign_keys: joined,
    all_known_foreign_keys: allKnownFks,
    dropins,
  };
}

export function verifyAccountCaseGraphFkPins(migrationsDir, {
  basePath = defaultFksPath,
  dropinDir,
  foreignKeyRelevance,
} = {}) {
  if (typeof foreignKeyRelevance !== 'function') {
    throw new Error('verifyAccountCaseGraphFkPins requires a foreignKeyRelevance classifier');
  }
  const inventory = readAccountCaseGraphFks(basePath, { dropinDir });
  const sqlFiles = readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort();
  const baselineFks = inventory.baseline_foreign_keys ?? inventory.foreign_keys;
  const classifierFks = inventory.all_known_foreign_keys ?? inventory.foreign_keys;

  if (inventory.fk_format !== ACCOUNT_CASE_GRAPH_FKS_FORMAT) {
    const relevant = sqlFiles
      .map((file) => ({ file, reason: foreignKeyRelevance(readFileSync(join(migrationsDir, file), 'utf8'), classifierFks) }))
      .filter((entry) => entry.reason);
    const actualDigest = migrationListDigest(migrationsDir, relevant.map((entry) => entry.file));
    if (actualDigest !== inventory.fk_migration_sha256) {
      throw new Error(`FK migration digest mismatch: expected ${inventory.fk_migration_sha256}, computed ${actualDigest}`);
    }
    return { ok: true, format: 'legacy', legacyCount: relevant.length, dropinCount: 0, foreignKeyCount: inventory.foreign_keys.length };
  }

  const legacyPolicy = {
    legacyLastVersion: inventory.legacy_last_version,
    legacyExtraVersions: inventory.legacy_extra_versions,
  };
  const dropinsByMigration = new Map(inventory.dropins.map((dropin) => [dropin.migration, dropin]));

  // Classify legacy-window migrations without a drop-in against the baseline
  // catalogue only, so a post-cutoff drop-in adding an FK on a historically
  // dropped table cannot retroactively alter the frozen legacy digest.
  const legacyMigrations = [];
  const postCutoffRelevant = [];
  const dropinRelevantSet = new Set();
  for (const file of sqlFiles) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    const hasDropin = dropinsByMigration.has(file);
    const legacyAllowed = isLegacyAllowedMigration(file, legacyPolicy);
    if (hasDropin) {
      if (foreignKeyRelevance(sql, classifierFks)) dropinRelevantSet.add(file);
    } else if (legacyAllowed) {
      if (foreignKeyRelevance(sql, baselineFks)) legacyMigrations.push(file);
    } else {
      const reason = foreignKeyRelevance(sql, classifierFks);
      if (reason) postCutoffRelevant.push({ file, reason });
    }
  }

  // Every FK-relevant migration outside the legacy version window MUST be
  // recorded in its own per-migration drop-in file (never in account-case-graph-fks.json).
  const missingDropins = postCutoffRelevant
    .map((entry) => `${ACCOUNT_CASE_GRAPH_FKS_FOLDER}/${entry.file}.json (${entry.reason})`);
  if (missingDropins.length) {
    throw new Error(
      `Missing FK drop-in file(s) for migration(s) after ${inventory.legacy_last_version}: ${missingDropins.join(', ')}`,
    );
  }

  // Every drop-in must match an existing FK-relevant migration and its exact SHA-256.
  const orphan = inventory.dropins
    .filter((dropin) => !dropinRelevantSet.has(dropin.migration))
    .map((dropin) => `${ACCOUNT_CASE_GRAPH_FKS_FOLDER}/${dropin.migration}.json`);
  if (orphan.length) {
    throw new Error(`Unused or non-FK-relevant FK drop-in file(s): ${orphan.join(', ')}`);
  }

  for (const dropin of inventory.dropins) {
    const actualSha = migrationFileSha256(join(migrationsDir, dropin.migration));
    if (actualSha !== dropin.migration_sha256) {
      throw new Error(
        `FK drop-in ${ACCOUNT_CASE_GRAPH_FKS_FOLDER}/${dropin.migration}.json migration_sha256 mismatch: expected ${dropin.migration_sha256}, computed ${actualSha}`,
      );
    }
  }

  // Migrations covered by `legacy_last_version` or `legacy_extra_versions` that
  // do not have a drop-in stay covered by `account-case-graph-fks.json`'s
  // `fk_migration_sha256`, so in-flight PRs and already-allocated stamps
  // merge without conflict or a second review.
  const actualLegacyDigest = migrationListDigest(migrationsDir, legacyMigrations);
  if (actualLegacyDigest !== inventory.fk_migration_sha256) {
    throw new Error(
      `Legacy FK migration digest mismatch in ${basePath} (through ${inventory.legacy_last_version}): expected ${inventory.fk_migration_sha256}, computed ${actualLegacyDigest}`,
    );
  }

  return {
    ok: true,
    format: ACCOUNT_CASE_GRAPH_FKS_FORMAT,
    legacyLastVersion: inventory.legacy_last_version,
    legacyExtraVersions: inventory.legacy_extra_versions,
    legacyCount: legacyMigrations.length,
    dropinCount: inventory.dropins.length,
    foreignKeyCount: inventory.foreign_keys.length,
  };
}

export function buildFkDropinPayload({ migrationsDir, migration, add = [], remove = [] }) {
  if (!MIGRATION_FILE.test(migration)) {
    throw new Error(`Invalid migration filename: ${migration}`);
  }
  const migrationPath = join(migrationsDir, migration);
  if (!existsSync(migrationPath)) {
    throw new Error(`Migration file does not exist: ${migrationPath}`);
  }
  return {
    schema: 1,
    migration,
    migration_sha256: migrationFileSha256(migrationPath),
    add: add.map((row) => assertValidFkRow(row, migration)).sort(compareFkRows),
    remove: remove.map((entry) => assertValidRemoveEntry(entry, migration)).sort(compareFkRows),
  };
}
