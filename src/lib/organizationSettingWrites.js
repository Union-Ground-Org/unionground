// Settings and labels are saved over the version the administrator saw. When
// the reply of a save is lost, the configuration is read again: a save that
// landed answers as saved. One that could not be confirmed is remembered, so a
// later save refused because of that own change goes out over it instead of
// being blamed on another Admin.
import { isConflictRefusalCode } from "./memberApiError.js";
import { sameValue } from "./organizationSettingsAdmin.js";
import { saveMayHaveLanded, settleLostSave } from "./lostReply.js";

/** @typedef {{key:string,value:unknown,overridden?:boolean,updatedAt?:string|null}} SettingRow */

/** Reads the admin configuration alone, without the rest of the desk.
 * @param {any} client */
export async function readAdminConfiguration(client) {
  const { data, error } = await client.rpc("get_admin_organization_configuration");
  if (error || !data) throw error ?? new Error("configuration unavailable");
  return data;
}

/** @param {{
 *   set: (key: string, value: unknown, expected: string|null) => Promise<any>,
 *   reset: (key: string, expected: string|null) => Promise<any>,
 *   label: (key: string, value: string) => Promise<any>,
 *   read: () => Promise<any>,
 * }} calls */
export function certainSettingWrites({ set, reset, label, read }) {
  const lost = new Map();

  /** @param {string} key @returns {Promise<SettingRow|null>} */
  const rowOf = async (key) => (await read())?.settings?.find((/** @type {SettingRow} */ row) => row.key === key) ?? null;
  /** @param {SettingRow} row @param {{value: unknown, isReset: boolean}} sent */
  const holds = (row, sent) => (sent.isReset ? row.overridden === false : sameValue(row.value, sent.value));

  /** @param {string} key @param {{value: unknown, isReset: boolean}} sent @param {string|null} expected */
  async function send(key, sent, expected) {
    try {
      const result = await settleLostSave(
        () => (sent.isReset ? reset(key, expected) : set(key, sent.value, expected)),
        async () => {
          const row = await rowOf(key);
          if (!row) return null;
          const version = row.updatedAt ?? null;
          if (version === (expected ?? null)) return false;
          return holds(row, sent) ? { key, value: row.value, updatedAt: version } : null;
        },
      );
      lost.delete(key);
      return result;
    } catch (error) {
      if (saveMayHaveLanded(error) || /** @type {any} */ (error)?.checkedNotSaved) lost.set(key, sent);
      throw error;
    }
  }

  /** @param {string} key @param {{value: unknown, isReset: boolean}} sent @param {string|null} expected */
  async function write(key, sent, expected) {
    try {
      return await send(key, sent, expected);
    } catch (error) {
      const earlier = lost.get(key);
      if (!earlier || !isConflictRefusalCode(/** @type {any} */ (error)?.code)) throw error;
      const row = await rowOf(key).catch(() => null); // swallow-ok: the conflict itself is thrown below
      if (!row || !holds(row, earlier)) { if (row) lost.delete(key); throw error; }
      // The newer version is this administrator's own earlier save.
      if (holds(row, sent)) { lost.delete(key); return { key, value: row.value, updatedAt: row.updatedAt ?? null }; }
      return send(key, sent, row.updatedAt ?? null);
    }
  }

  return {
    /** @param {string} key @param {unknown} value @param {string|null} expected */
    set: (key, value, expected = null) => write(key, { value, isReset: false }, expected),
    /** @param {string} key @param {string|null} expected */
    reset: (key, expected = null) => write(key, { value: null, isReset: true }, expected),
    /** @param {string} key @param {string} value */
    label: (key, value) => settleLostSave(() => label(key, value), async () => {
      const saved = (await read())?.labelOverrides?.[key] ?? "";
      if (saved !== value.trim().replace(/\s+/gu, " ")) return false;
      return saved ? { key, value: saved } : { key, value: null, removed: true };
    }),
  };
}
