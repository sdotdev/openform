// The order in which new pieces are put in on screen while an agent is at work, so that
// the user sees them being placed, not popping up. Only the picture: the records hold
// them already. More hands move than there are agents, so that many pieces go quickly.

/** The most hands at once. */
const HANDS = 3;
/** One piece takes this long, less when there are many. */
const LONGEST = 900;
const SHORTEST = 240;
/** What all of them together take, if that does not make each too quick to see. */
const ALL = 8000;
/** The part of its time in which a hand goes to where the piece comes from. */
const TRAVEL = 0.4;

export interface Turn {
  id: string;
  hand: number;
  /** From 0 while the hand is on its way, then 0 to 1 while it puts the piece in. */
  travel: number;
  place: number;
}

interface Booked {
  id: string;
  hand: number;
  from: number;
  takes: number;
}

export class Staging {
  #booked: Booked[] = [];

  add(ids: readonly string[], now: number) {
    const fresh = ids.filter((id) => !this.#booked.some((b) => b.id === id));
    const hands = Math.min(HANDS, fresh.length);
    const takes = Math.min(LONGEST, Math.max(SHORTEST, (ALL * hands) / fresh.length));
    const free = Array.from({ length: hands }, (_, hand) =>
      // Not all start at the same moment.
      this.#booked.reduce((at, b) => (b.hand === hand ? Math.max(at, b.from + b.takes) : at), now + (hand * takes) / 3),
    );
    fresh.forEach((id, at) => {
      const hand = at % hands;
      this.#booked.push({ id, hand, from: free[hand] as number, takes });
      free[hand] = (free[hand] as number) + takes;
    });
  }

  get busy() {
    return this.#booked.length > 0;
  }

  /** Those whose turn has not come, and those being put in now. What is done is forgotten. */
  at(now: number) {
    this.#booked = this.#booked.filter((b) => now < b.from + b.takes);
    const waiting = new Set<string>();
    const turns: Turn[] = [];
    for (const { id, hand, from, takes } of this.#booked) {
      const t = (now - from) / takes;
      if (t < 0) waiting.add(id);
      else {
        const travel = Math.min(1, t / TRAVEL);
        turns.push({ id, hand, travel, place: Math.max(0, (t - TRAVEL) / (1 - TRAVEL)) });
      }
    }
    return { waiting, turns };
  }

  clear() {
    this.#booked = [];
  }
}
