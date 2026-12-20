export class Base {
  constructor(public value: number) {}
}

export class Derived extends Base {
  /** Whether it is ready. */
  private ready = false;

  /** Always one. */
  constructor() {
    super(1);
  }

  /** A method. */
  method(): boolean {
    return this.ready;
  }
}

export class Spaced extends Base {
  private ready = false;

  /**
   * Separated from its comment.
   */

  constructor() {
    super(2);
  }
}
