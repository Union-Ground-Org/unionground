// Sign-in accounts for a stepped-up platform operator.
//
// The panel reads every sign-in account's totals, new accounts per day and
// week (the database counts them on the owner's calendar), and the newest accounts with their linked methods and kind
// through public.get_operator_sign_in_accounts, which refuses anyone who is
// not a stepped-up platform operator. The panel is read only: it sends
// nothing but the read.

export const SIGN_IN_ACCOUNTS_RPCS = Object.freeze({
  read: "get_operator_sign_in_accounts",
});

// closed: a person's account that is soft-deleted or banned.
export const ACCOUNT_KINDS = Object.freeze(["person", "bot", "test", "closed"]);
// Method words the read returns, in the order the panel lists them. Any other
// GoTrue provider name is shown as it comes; "other" is the word the read
// gives a provider or factor it cannot name.
export const KNOWN_METHODS = Object.freeze(["email", "password", "apple", "google", "sso", "passkey", "totp", "mfa_phone", "pin", "phone", "other"]);
const KNOWN_MARKERS = new Set(["tamarack", "role-play", "assurance", "test-address", "deleted", "banned"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/u;

function errorCode(error) {
  return String(error?.code ?? "");
}

function isMissing(error) {
  const code = errorCode(error);
  return code === "PGRST202" || code === "42883" || /could not find the function/iu.test(String(error?.message ?? ""));
}

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const instant = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null);

function shapePeriod(row, key) {
  if (!row || typeof row[key] !== "string" || !DAY.test(row[key])) return null;
  const all = count(row.all);
  const people = count(row.people);
  if (all === null || people === null) return null;
  return { start: row[key], all, people };
}

function shapeAccount(row) {
  if (!row || typeof row.id !== "string" || !instant(row.createdAt)) return null;
  const methods = Array.isArray(row.methods)
    ? [...new Set(row.methods.filter((method) => typeof method === "string" && /^[a-z][a-z0-9_]{0,30}$/u.test(method)))]
    : [];
  methods.sort((a, b) => {
    const rank = (method) => (KNOWN_METHODS.includes(method) ? KNOWN_METHODS.indexOf(method) : KNOWN_METHODS.length);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return {
    id: row.id,
    emailInitial: typeof row.emailInitial === "string" && row.emailInitial ? row.emailInitial : null,
    emailDomain: typeof row.emailDomain === "string" && row.emailDomain ? row.emailDomain : null,
    createdAt: row.createdAt,
    lastSignInAt: instant(row.lastSignInAt),
    methods,
    kind: ACCOUNT_KINDS.includes(row.kind) ? row.kind : "person",
    marker: KNOWN_MARKERS.has(row.marker) ? row.marker : null,
    you: row.you === true,
  };
}

// The address as the panel shows it: its first letter and its domain only.
export function maskedAddress(account) {
  if (!account?.emailDomain) return null;
  return `${account.emailInitial ?? ""}•••@${account.emailDomain}`;
}

export function createSignInAccountsApi(client) {
  return {
    async read() {
      if (!client?.rpc) return { state: "unavailable" };
      let answer;
      try {
        answer = await client.rpc(SIGN_IN_ACCOUNTS_RPCS.read);
      } catch {
        return { state: "error" };
      }
      const { data, error } = answer ?? {};
      if (error) {
        if (isMissing(error)) return { state: "unavailable" };
        if (errorCode(error) === "42501") return { state: "refused" };
        return { state: "error" };
      }
      const totals = data?.totals;
      // A read from before LEDGER-1091 has no closed total; a closed total
      // that is present must be a count like the others.
      if (!data || !instant(data.now) || !totals || [totals.all, totals.people, totals.bots, totals.tests].some((value) => count(value) === null)
        || (totals.closed !== undefined && count(totals.closed) === null)) {
        return { state: "error" };
      }
      const accounts = (Array.isArray(data.accounts) ? data.accounts : []).map(shapeAccount).filter(Boolean);
      return {
        state: accounts.length ? "ready" : "empty",
        now: data.now,
        totals: { all: totals.all, people: totals.people, bots: totals.bots, tests: totals.tests, closed: totals.closed ?? 0 },
        days: (Array.isArray(data.days) ? data.days : []).map((row) => shapePeriod(row, "day")).filter(Boolean),
        weeks: (Array.isArray(data.weeks) ? data.weeks : []).map((row) => shapePeriod(row, "weekStart")).filter(Boolean),
        accounts,
      };
    },
  };
}
