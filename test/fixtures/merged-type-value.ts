import type * as self from "./merged-type-value.ts";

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

export { merged as alias, Kind as Alias };
/** See {@link alias.x} and {@link self.merged.x}. */
export type AliasLinked = number;
export type SelfKind = self.Kind;
export type Box = { value: string };
export declare const Box: { value: number };
export interface N {
  x: string;
}
export declare namespace N {
  class x {}
}
export declare class C {
  static Tool: number;
}
export declare namespace C {
  type Tool = string;
}
export interface P {
  x: string;
}
export declare namespace P {
  const x: number;
}
