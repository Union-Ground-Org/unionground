import type { ChannelMessage, DemoChannel } from '../data/demoChannels';
import { inReaderLanguage } from '../../../../src/lib/bilingualContent.js';
import { DEFAULT_LANGUAGE, isShippedLanguage } from '../../../../src/lib/languages.js';
import { channelModerationText } from './channelModerationCopy';

export type ChannelContentLanguage = 'en' | 'es';

// The device locale as a content language: channelReaderLanguage falls back to
// it only when the member's saved language is not known.
export function channelContentLanguage(locale: string): ChannelContentLanguage {
  const base = locale.toLowerCase().split('-')[0];
  return (isShippedLanguage(base) ? base : DEFAULT_LANGUAGE) as ChannelContentLanguage;
}

// A reader whose language is a shipped one other than the default reads the
// record's version in that language (the shared list, src/lib/languages.js).
const readsTranslation = (language: ChannelContentLanguage) => language !== DEFAULT_LANGUAGE && isShippedLanguage(language);

// The language a channel's posts are shown in: the member's saved language
// first (the profile choice, then the dashboard's), the device locale only
// when neither is known. The newest posts and every earlier history page read
// this one answer (UX-UG-WORDING-AND-SPANISH-GAPS-FROM-REVIEWS-20261117,
// Earlier pages used to follow the device locale alone).
export function channelReaderLanguage(memberLanguage: ChannelContentLanguage | null | undefined, dashboardLanguage: ChannelContentLanguage | null | undefined, deviceLocale: string): ChannelContentLanguage {
  return memberLanguage ?? dashboardLanguage ?? channelContentLanguage(deviceLocale);
}

// The website's rule (src/lib/bilingualContent.js): keep the supplied Spanish
// version intact when nonblank; otherwise keep the original, field by field.
function readerText(language: ChannelContentLanguage, original: string, spanish?: string | null): string {
  return inReaderLanguage(language, original, spanish) as string;
}

export function channelInReaderLanguage(channel: DemoChannel, language: ChannelContentLanguage): DemoChannel {
  if (!readsTranslation(language)) return channel;
  return {
    ...channel,
    name: readerText(language, channel.name, channel.nameEs),
    topic: readerText(language, channel.topic, channel.topicEs),
    messages: channel.messages.map((message) => channelMessageInReaderLanguage(message, language)),
  };
}

// One post, as channelInReaderLanguage shows it; earlier history pages use it.
export function channelMessageInReaderLanguage<Message extends ChannelMessage>(message: Message, language: ChannelContentLanguage): Message {
  if (!readsTranslation(language)) return message;
  return {
    ...message, body: readerText(language, message.body, message.bodyEs),
    ...(message.withheld ? { withheld: { ...message.withheld, body: readerText(language, message.withheld.body, message.withheld.bodyEs) } } : {}),
  };
}

// #15989: a post of a person the reader blocked. Its name and words leave the
// fields every screen reads and wait under `withheld`.
export function withholdChannelPost<Message extends ChannelMessage>(message: Message): Message {
  const { author, authorId, initials, role, body, bodyEs, mentionsMe } = message;
  return { ...message, author: '', authorId: undefined, initials: '', role: undefined, body: '', bodyEs: null, mentionsMe: undefined,
    withheld: { author, authorId, initials, role, body, bodyEs, mentionsMe } };
}

/** The post as it was written, once the reader opened it. */
export function shownChannelPost<Message extends ChannelMessage>(message: Message): Message {
  return message.withheld ? { ...message, ...message.withheld, withheld: undefined } : message;
}

/**
 * A removed post stores no words. Every entry that writes a channel post into
 * the phone's store (a window read, an earlier page, one opened post, a
 * confirmed send, a confirmed removal) goes through this, so a removed post
 * keeps an empty body and no Spanish body even when the row still carries them.
 */
export function storedChannelPost<Message extends { body: string; bodyEs?: string | null; removedAt?: string | null }>(
  message: Message,
  removed: boolean,
): Message {
  return removed ? { ...message, body: '', bodyEs: null } : message;
}

/** What a person reads or hears: the removed sentence when the post is gone, else its words. */
export function shownChannelPostText(
  post: { body?: string | null; removedAt?: string | null } | null | undefined,
  language: ChannelContentLanguage,
): string {
  if (post?.removedAt) return channelModerationText(language, 'removed');
  return post?.body ?? '';
}

/** The newest post a list may show: never one that is withheld. */
export function newestShownPost(channel: Pick<DemoChannel, 'messages'>): ChannelMessage | undefined {
  for (let index = channel.messages.length - 1; index >= 0; index -= 1) {
    const message = channel.messages[index];
    if (message && !message.withheld) return message;
  }
  return undefined;
}
