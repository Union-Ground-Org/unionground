import { expect } from "vitest";

// The shared roles and shape, in this
// edition's colors. Controls outside the action inventory retain their measured look.
export function expectFernSystemB(actual, before, roles) {
  const green = "rgb(14, 64, 52)", white = "rgb(255, 255, 255)", red = "rgb(144, 61, 38)";
  const onPrimary = "rgb(255, 255, 255)";
  const changed = new Set(Object.values(roles).flat());
  for (const [id, previous] of Object.entries(before)) {
    if (!changed.has(id)) expect(actual[id], `unchanged ${id}`).toEqual(previous);
  }
  for (const [role, ids] of Object.entries(roles)) {
    for (const id of ids) {
      if (role === "reason") {
        expect(actual[id], id).toMatchObject({ color: "rgb(61, 74, 68)", opacity: "1" });
        continue;
      }
      expect(actual[id], `${role} ${id}`).toMatchObject({ borderTopLeftRadius: "10px", backgroundImage: "none", opacity: role === "busyPrimary" ? "0.55" : "1" });
      if (role === "disabled") {
        expect(actual[id], id).toMatchObject({ borderTopStyle: "dashed", backgroundColor: white, color: "rgb(94, 106, 100)" });
      } else if (role === "tertiary") {
        expect(actual[id], id).toMatchObject({ backgroundColor: "rgba(0, 0, 0, 0)", color: green, textDecorationLine: "underline" });
      } else {
        const dark = role === "onDark" || role === "secondaryOnDark";
        expect(actual[id], id).toMatchObject({
          borderTopStyle: "solid",
          borderTopColor: role === "destructive" ? red : dark ? onPrimary : green,
          backgroundColor: (role === "primary" || role === "busyPrimary") ? green : role === "onDark" ? onPrimary : role === "secondaryOnDark" ? "rgba(0, 0, 0, 0)" : white,
          color: role === "primary" || role === "busyPrimary" || role === "secondaryOnDark" ? onPrimary : role === "destructive" ? red : green,
        });
      }
    }
  }
}
