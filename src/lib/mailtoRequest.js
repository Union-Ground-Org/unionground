import { publicContact } from "./publicContact.js";

// A mailto link with a subject and a body, for the requests the static public
// site cannot send itself (it has no server functions,
// docs/contracts/demo-deploy.md): the visitor's own mail program sends them.
// null while no address is published for the role.
export function mailtoRequest(role, { subject = "", body = "" } = {}) {
  const contact = publicContact(role);
  if (!contact) return null;
  const query = new URLSearchParams();
  if (subject) query.set("subject", subject);
  // RFC 6068 section 5: a line break in a mailto body is CRLF.
  if (body) query.set("body", body.replace(/\r?\n/g, "\r\n"));
  // URLSearchParams writes spaces as "+", which mail programs show literally.
  const encoded = query.toString().replace(/\+/g, "%20");
  return encoded ? `${contact.href}?${encoded}` : contact.href;
}
