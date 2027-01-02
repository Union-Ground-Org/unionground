export function isFormInProgress(form) {
  return form.status === "draft" || form.status === "returned";
}
