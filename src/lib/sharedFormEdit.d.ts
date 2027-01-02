// The part of sharedFormEdit.js that the phones use (#15526).
export type SharedEdit<V extends object> = {
  read: V; stored: V; draft: V;
  newer: Array<keyof V & string>; kept: Array<keyof V & string>; untold: Array<keyof V & string>;
  older?: Partial<Record<keyof V & string, { value: unknown; last: unknown; quiet: boolean }>>;
};
export type SentSaves = { sent: unknown[]; ids: unknown[]; own?: unknown[]; known?: Record<string, unknown> };
export type SentMemory = Map<string, SentSaves>;
export function startEdit<V extends object>(read: V): SharedEdit<V>;
export function changedFields<V extends object>(edit: SharedEdit<V>): Array<keyof V & string>;
export function newerFields<V extends object>(edit: SharedEdit<V>): Array<keyof V & string>;
export function storedToName<V extends object>(edit: SharedEdit<V>): V;
export function savedEdit<V extends object>(edit: SharedEdit<V>, sent: Partial<V>): SharedEdit<V>;
export function tellNewer<V extends object>(edit: SharedEdit<V>, names: readonly (keyof V)[]): SharedEdit<V>;
export function checkBeforeSave<V extends object>(edit: SharedEdit<V>, now: V): {
  edit: SharedEdit<V>; clashes: Array<keyof V & string>; kept: Array<keyof V & string>;
};
export function sentFor(memory: SentMemory, id: string): SentSaves;
export function rememberSent<V extends object>(kept: SentSaves): {
  own(edit: SharedEdit<V>, now: V): SharedEdit<V>;
  follow(read: V): (edit: SharedEdit<V>) => SharedEdit<V>;
  take(now: V): (edit: SharedEdit<V>) => SharedEdit<V>;
  changedBack(now: V): boolean;
  add(edit: SharedEdit<V>, now: V, values: Partial<V>): void;
  refused(error: unknown): void;
  confirmed(): void;
  clear(): void;
};
