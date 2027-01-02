import { eventDiscussionCatalogueSpanish } from "./locales/es/namespaces/eventDiscussion.js";
// Shared display leaf; kept inside the counted native catalogue graph.
export const eventDiscussionCatalogue = {
  en: {
    "connectedWorkflows.discussion.moreStepUp": "To load earlier messages, sign in with your password.",
    "connectedWorkflows.discussion.moreSignIn": "Your sign-in could not be verified. Sign in again to load earlier messages.",
    "connectedWorkflows.discussion.moreVerify": "Earlier messages require a verified sign-in. Sign in again and complete any required verification.",
    "connectedWorkflows.discussion.morePeopleSignIn": "Your sign-in could not be verified. Sign in again to load more participants.",
    "connectedWorkflows.discussion.morePeopleVerify": "To load more participants, sign in again and complete any required verification."
  },
  get es() { return eventDiscussionCatalogueSpanish; },
};
