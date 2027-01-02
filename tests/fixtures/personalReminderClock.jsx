import { PersonalReminders } from "../../src/features/personalReminders/PersonalReminders.jsx";
import { GroupTimeZonesProvider } from "../../src/lib/groupTimeZones.js";

// Keep a fixed home clock outside the list/save mocks, including when a test
// deliberately stalls every write. The open chapter is not the home group.
const zones = { released: true, organization: { timeZone: "Europe/Berlin" }, personTimeZone: "Asia/Tokyo" };

export function RemindersWithClock({ client }) {
  const bound = { rpc: (name, args) => name === "get_group_time_zones" ? { data: zones } : client.rpc(name, args) };
  return <GroupTimeZonesProvider value={{ zones, ready: true, readFailed: false }}>
    <PersonalReminders clockActive client={bound} />
  </GroupTimeZonesProvider>;
}
