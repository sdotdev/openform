import type { Batch, Event, Preview, StreamId } from "./generated";

export interface Taken {
  /** New saved events, in order. */
  events: Event[];
  /** Text not saved yet. Drop a preview once a saved event covers its piece. */
  previews: Preview[];
  /** When set, events are missing. Send `read_events` with this `after`, and take the answer. */
  askAfter?: number;
}

const sameStream = (a: StreamId, b: StreamId) =>
  a.stream === "app" ? b.stream === "app" : b.stream === "project" && a.project_id === b.project_id;

/**
 * Takes batches of one stream and makes sure that nothing is missed or shown twice.
 *
 * It checks the whole stream. Pick out one run from what it returns, never
 * before, because a stream filtered by run always looks as if it has gaps.
 */
export class StreamReader {
  readonly stream: StreamId;
  #last: number;

  /** `last` is the newest `sequence` already held, or 0 to read from the start. */
  constructor(stream: StreamId, last = 0) {
    this.stream = stream;
    this.#last = last;
  }

  get last() {
    return this.#last;
  }

  take(batch: Batch): Taken {
    if (!sameStream(batch.stream, this.stream)) return { events: [], previews: [] };
    const events: Event[] = [];
    for (const event of batch.events) {
      if (event.sequence <= this.#last) continue;
      // Showing what follows a gap would hide the gap. The answer will bring it.
      if (event.sequence !== this.#last + 1) break;
      this.#last = event.sequence;
      events.push(event);
    }
    const taken: Taken = { events, previews: batch.previews };
    if (this.#last < batch.head) taken.askAfter = this.#last;
    return taken;
  }
}
