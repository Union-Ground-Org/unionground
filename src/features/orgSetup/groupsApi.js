// S6a: separate admin RPCs; the officer directory grants no write access.
import { formDraftSessionGeneration } from "../../lib/formDraftSessions.js";
import { createGroupPlacementApi, groupRpcData as unwrap } from "../../lib/groupPlacementsApi.js";

const PAGE_SIZE = 25;
const text = value => typeof value === "string" && value.trim().length > 0;
const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const LEVELS = ["top", "above", "chapter", "unit", "inside"];
// Every group's whole path below the organization, so two districts with one
// name can be told apart. A group whose parent is not listed starts its path.
function groupPaths(rows) {
  const byId = new Map(rows.map(row => [row.id, row]));
  return new Map(rows.map(row => {
    const names = [];
    for (let at = row, left = rows.length; at && left > 0; at = byId.get(at.parentId), left -= 1) names.unshift(at.name);
    return [row.id, names.join(" / ")];
  }));
}
const MOVE_SETTINGS = ["forms", "templates", "workload"];

export function createOrganizationGroupApi(client, organizationId, selfId = null) {
  if (!client?.rpc || !organizationId) return null;
  const scope = { p_selected_hat: "admin", p_expected_organization_id: organizationId };
  return {
    owner: client, organizationId, selfId,
    async read(parentId = null, afterId = null) {
      const value = unwrap(await client.rpc("list_admin_organization_group_children", {
        ...scope, p_parent_id: parentId, p_after_id: afterId, p_limit: PAGE_SIZE,
      }));
      if (!Array.isArray(value?.items) || typeof value.hasMore !== "boolean" || typeof value.canAdd !== "boolean"
        || value.items.length > PAGE_SIZE || (value.canAdd && !parentId)
        || value.items.some(row => !text(row?.id) || !text(row.name) || !text(row.kind))
        || new Set(value.items.map(row => row.id)).size !== value.items.length
        || (value.hasMore && value.items.length === 0)) throw new Error("Invalid group directory receipt");
      return {
        // Where each row sits, so the card can tell a region from a chapter.
        items: value.items.map(({ id, name, kind, level, chapterId }) => ({
          id, name, kind, level: LEVELS.includes(level) ? level : null, chapterId: level === "chapter" && text(chapterId) ? chapterId : null,
        })),
        hasMore: value.hasMore, canAdd: value.canAdd, canArrange: value.canArrange === true,
      };
    },
    async create({ id, parentId, name, kind }) {
      const value = unwrap(await client.rpc("create_organization_group", {
        ...scope, p_group_id: id, p_parent_id: parentId, p_name: name, p_kind: kind,
      }));
      if (!text(value?.id) || value.id !== id || value.parentId !== parentId || value.name !== name || value.kind !== kind) {
        throw new Error("Invalid group creation receipt");
      }
      return value;
    },
    // The groups a chapter can move into, and each chapter's Coordinators and
    // Presidents with the groups assigned to them.
    async arrangement() {
      const value = unwrap(await client.rpc("list_organization_group_role_anchors", { p_organization_id: organizationId }));
      if (!Array.isArray(value?.groups) || !Array.isArray(value.officers)
        || value.groups.some(row => !text(row?.id) || !text(row.name) || !text(row.kind))
        || value.officers.some(row => !text(row?.userId) || !["coordinator", "vp"].includes(row.role)
          || !Array.isArray(row.chapters) || !Array.isArray(row.groups))) throw new Error("Invalid group arrangement receipt");
      const paths = groupPaths(value.groups);
      return {
        groups: value.groups.filter(row => row.officers === true).map(({ id, name, kind }) => ({ id, name, kind, path: paths.get(id) })),
        officers: value.officers.map(({ userId, name, role, chapters, groups }) => ({ userId, name: text(name) ? name : "", role, chapters, groups })),
      };
    },
    // No group named is the organization's top group: the chapter leaves every region.
    async previewMove({ chapterId, groupId }) {
      const value = unwrap(await client.rpc("preview_chapter_group_move", { ...scope, p_chapter_id: chapterId, p_group_id: groupId }));
      const people = list => Array.isArray(list) && list.every(row => text(row?.userId) && text(row.role));
      if (value?.chapterId !== chapterId || !text(value.to) || (groupId && value.to !== groupId) || typeof value.moves !== "boolean" || !text(value.seen)
        || !people(value.gains) || !people(value.loses) || ![value.gainsCount, value.losesCount, value.noticesGained, value.noticesLost].every(count)
        || !Array.isArray(value.settings) || value.settings.some(key => !MOVE_SETTINGS.includes(key))
        || typeof value.settingsReleased !== "boolean") throw new Error("Invalid chapter move check");
      return value;
    },
    async moveChapter({ chapterId, groupId, seen }) {
      const value = unwrap(await client.rpc("move_chapter_to_group", { ...scope, p_chapter_id: chapterId, p_group_id: groupId, p_seen: seen }));
      if (value?.chapterId !== chapterId || typeof value.changed !== "boolean") throw new Error("Invalid chapter move receipt");
      return value;
    },
    async setOfficer({ userId, role, groupId, enabled }) {
      const value = unwrap(await client.rpc("set_organization_group_role_anchor", {
        p_organization_id: organizationId, p_user_id: userId, p_role: role, p_group_id: groupId, p_enabled: enabled,
      }));
      if (typeof value?.changed !== "boolean") throw new Error("Invalid group assignment receipt");
      return value;
    },
    people: createGroupPlacementApi(client, organizationId, "admin"),
    // Null while the switch is held, on a server that does not send the choices yet, and without a chapter to name them.
    async settings(groupId) {
      const value = unwrap(await client.rpc("get_organization_group_settings", { ...scope, p_group_id: groupId }));
      if (value?.released === false) return null;
      if (value?.released !== true || value.groupId !== groupId || !record(value.defaults)) throw new Error("Invalid group settings receipt");
      if (!value.organization) return null;
      if (!MOVE_SETTINGS.every(key => Array.isArray(value.organization[key]) && Array.isArray(value.inherited?.[key]))
        || !record(value.inheritedFrom) || !Array.isArray(value.formChoices) || !Array.isArray(value.templateChoices)) throw new Error("Invalid group settings receipt");
      return value;
    },
    async saveSettings({ groupId, defaults, previous }) {
      const value = unwrap(await client.rpc("set_organization_group_settings", { ...scope, p_group_id: groupId, p_defaults: defaults, p_previous: previous }));
      if (value?.released !== true || value.groupId !== groupId || !record(value.defaults)) throw new Error("Invalid group settings receipt");
      return value;
    },
  };
}

// Keep the operation, not the directory, across Admin page remounts. A fresh
// authorized read of the same parent is required before its editor can appear.
const saves = new WeakMap();
export function groupSaveSlot(api, parentId) {
  const owner = api.owner ?? api;
  const session = formDraftSessionGeneration();
  let registry = saves.get(owner);
  if (registry?.session !== session) {
    registry = { session, slots: new Map() };
    saves.set(owner, registry);
  }
  const key = JSON.stringify([api.organizationId, parentId]);
  if (!registry.slots.has(key)) {
    let value = null;
    const listeners = new Set();
    registry.slots.set(key, {
      get: () => value,
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      set(next) {
        value = next;
        for (const listener of listeners) listener();
      },
    });
  }
  return registry.slots.get(key);
}

// Re-read each edge on the page from which it was selected. A unit can
// keep its ID when moved. If a page shifted, ask the admin to reopen it too.
export async function groupPathCurrent(api, trail, active) {
  for (let i = 1; i < trail.length; i++) {
    if (!active()) return false;
    const previous = trail[i - 1];
    const { items } = await api.read(previous.group?.id ?? null, previous.cursors.at(-1));
    const { id, name, kind } = trail[i].group;
    if (!items.some(row => row.id === id && row.name === name && row.kind === kind)) return false;
  }
  if (!active()) return false;
  const { canAdd, canArrange } = await api.read(trail.at(-1).group.id, null);
  return canAdd || Boolean(canArrange);
}
