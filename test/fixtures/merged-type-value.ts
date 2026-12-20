export interface I {
  v: string;
}
export declare const I: { new (): I };

export type Kind = "a" | "b";
export declare const Kind: { A: "a"; B: "b" };

export declare function merged(): void;
export declare namespace merged {
  const x: number;
}

export type Instance = I;
export type Constructor = typeof I;
export type KindValue = typeof Kind;
export type MergedValue = typeof merged;
/** See {@link merged.x}. */
export type Linked = number;
