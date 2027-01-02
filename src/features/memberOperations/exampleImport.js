import { saveCsvFile } from "../../lib/saveDirectoryCsv.js";

// An example contact file in the reader's language: two made-up people, with
// column names the import matches by itself. Contact columns only, so nobody
// is invited to leave other columns blank.
export function exampleMemberImportCsv(t) {
  const text = (key) => t(`memberOperations.imports.example.${key}`);
  return [
    ["email", "phone", "phone_sharing"].map((field) => t(`memberOperations.imports.field.${field}`)),
    ["example.one@example.org", "503-555-0100", text("shared")],
    ["example.two@example.org", "503-555-0101", text("private")],
  ].map((row) => `${row.join(",")}\r\n`).join("");
}

export function saveExampleMemberImport(t) {
  return saveCsvFile(exampleMemberImportCsv(t), t("memberOperations.imports.example.filename"));
}
