/** A job that cannot be done, in plain words. Anything else that is thrown counts as a fault in the engine. */
export class Refused extends Error {
  /** Whether the engine ran into a fault on the way. It cannot be trusted after that, so it has to start again. */
  readonly broken: boolean;

  constructor(message: string, broken = false) {
    super(message);
    this.broken = broken;
  }
}
