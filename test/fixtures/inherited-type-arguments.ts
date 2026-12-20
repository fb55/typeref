export declare class Base<T> {
  constructor(value: T);
  field: T;
  method<U>(u: U, t: T): T;
  shadow<T>(value: T): T;
}

export declare class Direct extends Base<string> {}
export declare class Middle<T> extends Base<T[]> {}
export declare class Derived extends Middle<number> {}

export interface BaseOptions<T = string, U = T[]> {
  field: T;
  list: U;
  method<T>(first: T, second: U): T;
}

export interface Defaults extends BaseOptions {}
export interface PartialDefaults extends BaseOptions<boolean> {}

export declare class Conditional<T> {
  field: T extends [T, infer T] ? T : never;
}
export declare class Instantiated extends Conditional<string> {}

export interface Callbacks<T> {
  /** @param value The first's. */
  first: T;
  /** @param value The second's. */
  second: T;
}
export interface Handlers extends Callbacks<(value: number) => void> {}
