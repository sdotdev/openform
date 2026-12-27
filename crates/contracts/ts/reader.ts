import {
  type Batch,
  EVENT_SCHEMA_VERSION,
  type Event,
  KIND_NEEDS,
  type Preview,
  type ReceivedEvent,
  type StreamId,
} from "./generated";

/** False for a kind from a newer openform. Show such an event as unknown. */
export const isKnown = (event: ReceivedEvent): event is Event =>
  event.schema_version <= EVENT_SCHEMA_VERSION && Object.hasOwn(KIND_NEEDS, event.kind);

export interface Taken {
  /** New saved events, in order. Ask `isKnown` before using a payload. */
  events: ReceivedEvent[];
  /** Text not saved yet. Drop a preview once a saved event covers its piece. */
  previews: Preview[];
  /**
   * When set, events are missing. Send `read_events` with this `after`, and pass
   * the reply to `answer`. It is set once, not on every batch until then.
   */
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
  /** The newest `sequence` that any batch has told of. */
  #head: number;
  #asked = false;

  /** `last` is the newest `sequence` already held, or 0 to read from the start. */
  constructor(stream: StreamId, last = 0) {
    this.stream = stream;
    this.#last = last;
    this.#head = last;
  }

  get last() {
    return this.#last;
  }

  /** Takes a batch as it comes in. */
  take(batch: Batch): Taken {
    if (!sameStream(batch.stream, this.stream)) return { events: [], previews: [] };
    const events: ReceivedEvent[] = [];
    for (const event of batch.events) {
      if (event.sequence <= this.#last) continue;
      // Showing what follows a gap would hide the gap. The answer will bring it.
      if (event.sequence !== this.#last + 1) break;
      this.#last = event.sequence;
      events.push(event);
    }
    this.#head = Math.max(this.#head, batch.head);
    const taken: Taken = { events, previews: batch.previews };
    if (this.#last < this.#head && !this.#asked) {
      this.#asked = true;
      taken.askAfter = this.#last;
    }
    return taken;
  }

  /**
   * Takes the reply to `askAfter`. Call it with nothing when the request failed:
   * the next batch then asks again.
   */
  answer(batch?: Batch): Taken {
    this.#asked = false;
    return batch ? this.take(batch) : { events: [], previews: [] };
  }
}
