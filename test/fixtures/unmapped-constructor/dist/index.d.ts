export declare class Base {
  value: number;
  constructor(value: number);
}
export declare class Derived extends Base {
  /** Whether it is ready. */
  private ready;
  /** Always one. */
  constructor();
  /** A method. */
  method(): boolean;
}
export declare class Spaced extends Base {
  private ready;
  /**
   * Separated from its comment.
   */
  constructor();
}
//# sourceMappingURL=index.d.ts.map
