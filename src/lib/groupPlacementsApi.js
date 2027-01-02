import { MemberApiError } from "./memberApiError.js";

// People in a department or another group below a unit or a chapter.
// One read and one write for an Admin, Coordinator or President; the server
// decides on the role in use whether they reach the group.
export const GROUP_PEOPLE_PAGE = 25;
const PLACEMENT_HATS = Object.freeze(["admin", "coordinator", "vp"]);
const text = value => typeof value === "string" && value.trim().length > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;

export function groupRpcData(result) {
  if (result.error) {
    const error = new MemberApiError("Organization groups", result.error);
    error.status = result.status ?? result.error.status;
    throw error;
  }
  return result.data;
}

export function createGroupPlacementApi(client, organizationId, hat) {
  if (!client?.rpc || !organizationId || !PLACEMENT_HATS.includes(hat)) return null;
  const scope = { p_selected_hat: hat, p_expected_organization_id: organizationId };
  return {
    async read(groupId, { find = null, offset = 0 } = {}) {
      const value = groupRpcData(await client.rpc("get_group_placements", {
        ...scope, p_group_id: groupId, p_find: find, p_offset: offset, p_limit: GROUP_PEOPLE_PAGE,
      }));
      if (value?.groupId !== groupId || typeof value.places !== "boolean") throw new Error("Invalid group people receipt");
      // A chapter or a unit: its people are chosen in Chapter access.
      if (!value.places) return null;
      if (!Array.isArray(value.people) || value.people.length > GROUP_PEOPLE_PAGE || !Array.isArray(value.moveTo) || !count(value.total)
        || typeof value.hasMore !== "boolean" || !text(value.within?.name)
        || value.people.some(row => !text(row?.userId) || typeof row.here !== "boolean" || !Array.isArray(row.also))
        || value.moveTo.some(row => !text(row?.id) || !text(row.path))) throw new Error("Invalid group people receipt");
      return {
        people: value.people.map(({ userId, name, here, sameName, also }) => ({ userId, name: text(name) ? name : "", here, sameName: sameName === true, also: also.filter(text) })),
        total: value.total, hasMore: value.hasMore, within: { name: value.within.name, unit: value.within.kind === "unit" },
        moveTo: value.moveTo.map(({ id, path }) => ({ id, path })),
      };
    },
    // Into the group (no `from`), out of it (no `to`), or from one to the other.
    async set({ userId, from = null, to = null }) {
      const value = groupRpcData(await client.rpc("set_group_placement", {
        ...scope, p_user_id: userId, p_from_group_id: from, p_to_group_id: to,
      }));
      if (value?.userId !== userId || typeof value.changed !== "boolean") throw new Error("Invalid group placement receipt");
      return value;
    },
  };
}
