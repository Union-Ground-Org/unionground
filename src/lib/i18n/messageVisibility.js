import { messageVisibilityCatalogueSpanish } from "./locales/es/namespaces/messageVisibility.js";
// Split out
// of the src/lib/i18n.js barrel like stewardHint.js. This file is the ONLY
// declaration of every `visibility.` and `officerContact.` key and of the
// footer, Messages and Privacy keys that used to say who can read what in
// different words; the barrel spreads it back into `catalogue`, so `t` is
// unchanged. Every "who can read this" sentence in the app is one of the
// `visibility.` keys below, chosen by src/features/messaging/visibility.js.
//
// The statements follow the database: a steward conversation
// (public.member_conversations) is read by the member and every steward who
// can see them (private.staff_visible_member_ids('steward')); a two-person
// conversation (public.member_peer_*) by its two participants only; profile
// details by the member and, if shared, administrators and the President and
// Secretary-Treasurer of their chapter (private.member_directory_officer); a
// shared steward or officer email or phone by the members of that person's chapter.
export const messageVisibilityCatalogue = {
  en: {
    "visibility.title": "Who can read what",
    "visibility.stewardConversation": "You and your campaign's committee members (and any organization-wide one) can read these messages, not only the person you write to. Your employer cannot.",
    "visibility.personalConversation": "A conversation with one officer or worker: only you and {name} can read it. Committee members, other officers and your employer cannot.",
    "visibility.otherPerson": "the other person",
    "visibility.profileDetails": "Your work and contact details: only you, unless they are shared. Then Admins, and your campaign chair and Secretary-Treasurer, see them. Committee members and other workers do not.",
    "visibility.sharedContact": "An email or phone a committee member or officer shares for workers: the workers of their campaign.",
    "visibility.qa": "Questions and replies in Q&A: everyone in your campaign and your organization's officers can read them, shown with your first name and last initial.",
    "visibility.employer": "Your employer never sees your messages, your profile details or your activity here.",
    "morehub.footerPrivacy": "Your activity is visible to you and your organizing committee — never to the employer.",
    "settings.visibilityBody": "You and campaign staff authorized by campaign policy and their role can see activity needed to support campaign work. Private issues and messages may be visible to authorized campaign-wide staff, not only an assigned staff member. Your employer cannot see this workspace.",

    "officerContact.title": "Write to an officer",
    "officerContact.body": "Write privately to an officer or Admin of your campaign. No contact code or reward is needed.",
    "officerContact.othersTitle": "Not on this list?",
    "officerContact.othersBody": "For a committee member or another colleague in your campaign, ask them for their contact code. They find it in Messages, under Contacts. Send a request with that code, and you can write to each other once they accept.",
    "officerContact.othersOpen": "Send a contact request",
    "officerContact.loading": "Loading your campaign's officers…",
    "officerContact.error": "Your campaign's officers could not be loaded. Try again in a moment.",
    "officerContact.empty": "No officer or Admin of your campaign can be messaged yet.",
    "officerContact.pick": "Choose who to write to",
    "officerContact.write": "Write to {name}",
    "officerContact.startTitle": "First message to {name}",
    "officerContact.cancel": "Choose someone else",
    "officerContact.noStewardTitle": "No committee member is assigned to your campaign yet",
    "officerContact.noStewardBody": "Your message was not sent. You can send it to one of your campaign's officers instead; it is still in the box.",
    "officerContact.message": "Message",
    "officerContact.messageNamed": "Message {name}",
    "officerContact.email": "Email",
    "officerContact.phone": "Phone",
    "officerContact.regionalRep": "Regional rep",
    "officerContact.chapter": "Campaign",
    "officerContact.ownChapter": "Your campaign",
    "officerContact.regionBody": "Write privately to an officer or Admin of this campaign of your region. No contact code or reward is needed.",
    "officerContact.regionLoading": "Loading this campaign's officers…",
    "officerContact.regionError": "This campaign's officers could not be loaded. Try again in a moment.",
    "officerContact.regionEmpty": "No officer or Admin of this campaign can be messaged yet.",
    "officerContact.chaptersLoading": "Loading the campaigns of your region…",
    "officerContact.regionWithoutChapter": "No campaign is assigned to your region yet.",
    "officerContact.chaptersError": "The campaigns of your region could not be loaded.",
    "officerContact.retry": "Try again",
    "officerContact.repCoverageEnded": "This Regional rep no longer covers your campaign. If someone else covers it now, you can find them under Write to an officer.",
    "officerContact.ownCoverageEnded": "You no longer cover this campaign.",
    "rpcError.officer_unavailable": "Your message was not sent, because this person can't be messaged here any more. Choose someone else from the list.",
    "rpcError.officer_contact_limit": "Your message was not sent. You have started three new conversations in the last 24 hours. Try again tomorrow, or continue a conversation you already have.",
    "settings.contactSharingBody": "Choose an email or phone number the workers of your campaign can see beside your name under Who runs this campaign (and on your committee member card, if you are a committee member). Nothing is shared until you turn it on.",
  },
  get es() { return messageVisibilityCatalogueSpanish; },
};
