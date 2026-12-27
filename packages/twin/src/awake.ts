/** Decision 0001 has the measurements behind this number. */
const EVERY_MS = 10_000;

/**
 * Keeps macOS at full speed while something moves. macOS does not count a 3D
 * view as a change, and after about a minute without one it halves the frame
 * rate. This changes one pixel of the page every ten seconds.
 *
 * Call `drawn` from the function that draws, with the time that
 * `requestAnimationFrame` gave it. It uses no page timer, because macOS slows
 * those down too, and it does nothing while nothing moves.
 */
export class Awake {
  readonly #pixel: { style: { background: string } };
  #last = Number.NEGATIVE_INFINITY;
  #dark = false;

  constructor(pixel: { style: { background: string } }) {
    this.#pixel = pixel;
  }

  drawn(milliseconds: number, moving: boolean) {
    if (!moving || milliseconds - this.#last < EVERY_MS) return;
    this.#last = milliseconds;
    this.#dark = !this.#dark;
    this.#pixel.style.background = this.#dark ? "#111316" : "#121417";
  }
}
