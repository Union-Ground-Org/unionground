// Ledger 1475: Delete for good leftovers from #13555. The client keeps a
// recorded-but-unfinished deletion apart from a failure (b), and the website's
// Delete for good is the destructive kind of button system B (d).
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteArchivedSensitiveFormFile } from "../src/lib/sensitiveContentApi.js";
import { deleteArchivedMemberFormFile, listArchivedMemberFormFiles } from "../src/lib/memberApi.js";

const FILE_ID = "11111111-1111-4111-8111-111111111111";
const client = { auth: { getSession: async () => ({ data: { session: { access_token: "member-token" } } }) } };
const reply = (status, body) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe("Delete for good: a deletion that was recorded but did not finish", () => {
  it("keeps the server's pending-deletion state when an archive is reloaded", async () => {
    const deletionRequestedAt = "2026-12-10T12:00:00Z";
    const rpc = vi.fn(async () => ({ data: { files: [{ id: FILE_ID, filename: "statement.pdf", deletionRequestedAt }], nextCursor: null }, error: null }));
    await expect(listArchivedMemberFormFiles({ rpc }, "form-id")).resolves.toMatchObject({
      files: [{ id: FILE_ID, deletionRequestedAt }], nextCursor: null,
    });
    expect(rpc).toHaveBeenCalledWith("list_archived_member_form_files", { p_form_id: "form-id", p_before: null, p_before_id: null });
  });

  it("is reported apart from a failure by the client, and carries its own code to the panel", async () => {
    vi.stubGlobal("fetch", reply(503, { error: "form-file-deletion-pending" }));
    await expect(deleteArchivedSensitiveFormFile(client, FILE_ID)).rejects.toThrow("form-file-deletion-pending");
    await expect(deleteArchivedMemberFormFile(client, { id: FILE_ID })).rejects.toMatchObject({ code: "deletion-pending" });
  });

  it("leaves other failures and refusals as they were", async () => {
    vi.stubGlobal("fetch", reply(503, { error: "form-file-deletion-unavailable" }));
    await expect(deleteArchivedSensitiveFormFile(client, FILE_ID)).rejects.toThrow("form-file-deletion-unavailable");
    await expect(deleteArchivedMemberFormFile(client, { id: FILE_ID })).rejects.toMatchObject({ code: null });
    vi.stubGlobal("fetch", reply(403, { error: "not-authorized" }));
    await expect(deleteArchivedSensitiveFormFile(client, FILE_ID)).rejects.toThrow("not-authorized");
  });

  it("does not confirm deletion when a successful response has no readable receipt", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Gateway</html>", { status: 200 })));
    await expect(deleteArchivedSensitiveFormFile(client, FILE_ID)).rejects.toThrow("form-file-deletion-unavailable");
  });

  it("returns the receipt of a deletion, including one a retry confirms", async () => {
    vi.stubGlobal("fetch", reply(200, { fileId: FILE_ID, status: "deleted", receipt: { id: FILE_ID, deleted: true } }));
    await expect(deleteArchivedMemberFormFile(client, { id: FILE_ID })).resolves.toEqual({ id: FILE_ID, deleted: true });
  });
});

describe("Delete for good on the website looks destructive (button system B, 2.17)", () => {
  it("draws a red edge and label, at the 48px touch target", () => {
    const styles = readFileSync("src/styles.css", "utf8");
    // #13874: Fern now takes the same destructive role,
    // using its own palette, as the other website looks.
    expect(styles).toContain(".case-files__actions .archived-files__delete { color: var(--destructive); box-shadow: inset 0 0 0 2px var(--destructive); }");
    expect(styles).toContain('.case-files__actions .archived-files__delete { border: var(--sg-button-edge) solid var(--sg-button-destructive-edge); color: var(--sg-button-destructive-label); box-shadow: none; }');
    expect(styles).not.toContain('.archived-files__delete:where(:not([data-workspace-theme="fern"] *))');
    expect(styles).toContain(".archived-files .case-files__actions button { min-height: 48px; }");
    expect(readFileSync("src/components/ArchivedFilesPanel.jsx", "utf8")).toContain('className="archived-files__delete"');
  });
});
