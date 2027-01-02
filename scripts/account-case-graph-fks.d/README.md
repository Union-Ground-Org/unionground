# Per-migration foreign-key catalogue drop-ins

Compare the 14-digit version at the start of the migration filename with
[config.json](./config.json). The shared catalogue
`scripts/account-case-graph-fks.json` covers versions at or below
`legacy_last_version` and versions listed in `legacy_extra_versions`.

For every other version, do **not** edit the shared catalogue. Instead,
when a pull request adds an FK-relevant migration
`supabase/migrations/<migration>.sql` (any migration matched by
`foreignKeyRelevance()` in `scripts/account-case-graph-inventory.mjs`), it adds
one small file here named `<migration>.sql.json`:

```json
{
  "schema": 1,
  "migration": "20261228120000_example.sql",
  "migration_sha256": "<sha256 of supabase/migrations/20261228120000_example.sql>",
  "add": [],
  "remove": []
}
```

- `add`: normalized FK rows (`child`, `parent`, `name`, `columns`,
  `parent_columns`, `delete_rule`, `update_rule`) added by this migration.
- `remove`: `{ "child", "name", "parent" }` entries for any FK dropped (or
  replaced, paired with its new row in `add`) by this migration.
- If the migration matched `foreignKeyRelevance()` without changing any foreign
  key (for example, dropping a non-FK column), keep `"add": []` and
  `"remove": []` with the exact `migration_sha256`.

`scripts/lib/account-case-graph-fks.mjs` joins `account-case-graph-fks.json`
with the sorted drop-ins here and fails closed in
`tests/account-case-graph-lock-inventory.test.js` and
`proveCaseGraphInventory()` if any drop-in is missing, stale, orphaned, or
disagrees with the migrated database catalogue.
