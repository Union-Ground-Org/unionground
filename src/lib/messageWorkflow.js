import { useCallback, useEffect, useState } from "react";
import { selectStewardConversation } from "./stewardConversations.js";

// The
// three workflows (To-do inbox; People, Spaces, Work; Workstream Threads) and
// their first-visit chooser are retired. Messages offers two layouts over the
// same authorized records: Sections (the default) and Newest first. The
// website keeps its grouped page as Sections and is not redrawn by this
// record; Newest first is one list. A stored choice from the old workflows,
// or anything else, reads as Sections.
export const MESSAGE_WORKFLOW_DEFAULT = "sections";
export const MESSAGE_WORKFLOW_KEYS = [MESSAGE_WORKFLOW_DEFAULT, "newest"];

const WORKFLOW_KEY = "unionground:messaging-workflow:v1";
// The retired first-visit chooser's marker: removed wherever it is found.
const RETIRED_ONBOARDING_KEY = "unionground:messaging-workflow-onboarded:v1";
const CHANGE_EVENT = "union-ground-messaging-workflow-change";

export const MESSAGE_WORKFLOWS = [
  { key: MESSAGE_WORKFLOW_DEFAULT, number: 1, recommended: true },
  { key: "newest", number: 2 },
];

export function normalizeMessageWorkflow(value) {
  return MESSAGE_WORKFLOW_KEYS.includes(value) ? value : MESSAGE_WORKFLOW_DEFAULT;
}

// The web twin of apps/mobile findNativeStewardConversation. With a selected
// steward it must reach THAT steward's thread and nothing else; without one it
// keeps the historical canonical-thread answer. The rule itself lives in
// stewardConversations.js so both surfaces read one definition.
export function findStewardConversation(conversations = [], stewardUserId = null, scope = undefined) {
  return selectStewardConversation(conversations, stewardUserId, scope);
}

// The choice is per-account, not per-browser: an unscoped key let the next
// account signed in on a shared machine inherit the previous one's layout.
function scopedKey(base, memberId) {
  return memberId ? `${base}:${memberId}` : null;
}

function readStorage(key) {
  if (!key || typeof window === "undefined") return null;
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function writeStorage(key, value) {
  if (!key || typeof window === "undefined") return false;
  try { window.localStorage.setItem(key, value); return true; } catch { return false; }
}

function purgeRetiredStorage(memberId) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(WORKFLOW_KEY);
    window.localStorage.removeItem(RETIRED_ONBOARDING_KEY);
    if (memberId) window.localStorage.removeItem(`${RETIRED_ONBOARDING_KEY}:${memberId}`);
  } catch { /* Nothing reads these keys any more. */ }
}

function announceChange(detail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail }));
}

export function useMessageWorkflowPreference(memberId = "") {
  const workflowKey = scopedKey(WORKFLOW_KEY, memberId);
  const [workflow, setWorkflowState] = useState(() => normalizeMessageWorkflow(readStorage(workflowKey)));

  useEffect(() => {
    purgeRetiredStorage(memberId);
    setWorkflowState(normalizeMessageWorkflow(readStorage(workflowKey)));
  }, [memberId, workflowKey]);

  useEffect(() => {
    const onChange = (event) => {
      if (event.detail?.memberId !== memberId) return;
      setWorkflowState(normalizeMessageWorkflow(event.detail?.workflow));
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => window.removeEventListener(CHANGE_EVENT, onChange);
  }, [memberId]);

  // Returns false when this browser could not store the choice: the layout
  // stays as it was, and the page says why. With no signed-in
  // identity yet the choice is held for this visit and stored nowhere.
  const setWorkflow = useCallback((next) => {
    const normalized = normalizeMessageWorkflow(next);
    if (workflowKey && !writeStorage(workflowKey, normalized)) return false;
    setWorkflowState(normalized);
    announceChange({ memberId, workflow: normalized });
    return true;
  }, [memberId, workflowKey]);

  return [workflow, setWorkflow];
}

// Sections keeps the website's grouped page (people, shared spaces, then work),
// as it was the default; Newest first is one list in the order the inbox holds.
function groupsFor(workflow) {
  if (workflow === "newest") return [["newest", () => true]];
  return [
    ["people", (item) => item.type === "direct"],
    ["spaces", (item) => item.type === "channel" || item.type === "announcement"],
    ["work", () => true],
  ];
}

export function groupMessageItems(items, workflow) {
  const unassigned = [...items];
  return groupsFor(normalizeMessageWorkflow(workflow)).map(([key, accepts]) => {
    const groupItems = unassigned.filter(accepts);
    for (const item of groupItems) unassigned.splice(unassigned.indexOf(item), 1);
    return { key, items: groupItems };
  }).filter((group) => group.items.length > 0);
}

// The first `count` items of the grouped list, in display order, keeping each
// group's heading with the items it still shows
// (BUG-UG-MESSAGES-INBOX-RENDERS-ALL-ITEMS-NARROW-20261106).
export function limitMessageGroups(groups, count, offset = 0) {
  let left = Math.max(0, count);
  let skip = Math.max(0, offset);
  return groups.map((group) => {
    const start = Math.min(skip, group.items.length);
    skip -= start;
    const items = group.items.slice(start, start + left);
    left -= items.length;
    return { ...group, items };
  }).filter((group) => group.items.length > 0);
}
