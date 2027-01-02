import { createStewardMessageKeys, loadStewardMessageRecipients, sendStewardMessage } from "./stewardMessages.js";

// A Steward's messages for one signed-in person. `client` is the
// page's session-bound client, so a send leaves with the session of the person
// who started it, or not at all. The keys live as long as that
// person's page, so a closed and reopened window repeats a message once.
export function createStewardMessageApi(client) {
  if (!client) return null;
  return {
    stewardMessageKeys: createStewardMessageKeys(),
    listStewardMessageRecipients: (purpose, caseId = null) => loadStewardMessageRecipients(client, purpose, caseId),
    sendStewardMessage: (message) => sendStewardMessage(client, message),
  };
}
