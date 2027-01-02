export function storedNoticeText(text: string): string;
export function inThisEditionsWords<T extends { title?: string | null; body?: string | null } | null | undefined>(notice: T): T;
export function replacedOlderWords(text: string): boolean;
export function storedBetweenRewordings(text: string): boolean;
export function storedRoleWord(word: string): string;
