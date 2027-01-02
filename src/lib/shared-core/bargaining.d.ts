export declare const bargainingLimits: Readonly<Record<'title' | 'proposal' | 'update', Readonly<{ min: number; max: number }>>>;
export declare function validBargainingLength(kind: keyof typeof bargainingLimits, text: string): boolean;
