import type { Batch, Command, Event, Reply } from "@openform/contracts";
import { useEffect, useState } from "react";
import { CrewMap } from "../src/CrewMap";
import { CrewFeed, CrewNotes, useCrewFeed } from "../src/index";
import { artifactName, moments, sampleEvents, sampleProject } from "./sample-events";

/** Stands in for the core: it holds every event, and can lose a message or stop answering. */
class PretendCore {
  saved: Event[] = sampleEvents.slice(0, moments.handoff + 1);
  answers = true;
  feed = new CrewFeed(sampleProject, (command) => this.#read(command));

  #batch = (events: Event[]): Batch => ({
    stream: { stream: "project", project_id: sampleProject },
    events,
    previews: [],
    head: this.saved.length,
  });

  async #read(command: Command): Promise<Reply> {
    await new Promise((done) => setTimeout(done, 600));
    const command_id = crypto.randomUUID();
    if (!this.answers || command.command !== "read_events")
      return {
        command_id,
        result: "failed",
        error: { code: "no_reply", message: "openform did not answer.", next_step: "Try again." },
      };
    const value = this.#batch(this.saved.slice(command.args.after));
    return { command_id, result: "done", answer: { answer: "events", value } };
  }

  /** Saves the next events, and loses the first ones on their way to the screen. */
  send(count: number, lost: number) {
    const from = this.saved.length;
    this.saved = sampleEvents.slice(0, from + count);
    this.feed.take(this.#batch(this.saved.slice(from + lost)));
  }
}

export function CatchUp() {
  const [core] = useState(() => new PretendCore());
  const state = useCrewFeed(core.feed);
  const [agent, setAgent] = useState("lead");
  const [answers, setAnswers] = useState(true);
  useEffect(() => {
    core.answers = answers;
  }, [core, answers]);
  const all = core.saved.length >= sampleEvents.length;
  return (
    <main className="work catch-up" aria-label="Catching up">
      <div className="catch-up-bar">
        <button type="button" disabled={all} onClick={() => core.send(4, 0)}>
          Send 4 events
        </button>
        <button type="button" disabled={all} onClick={() => core.send(4, 3)}>
          Send 4, lose 3
        </button>
        <label>
          <input type="checkbox" checked={answers} onChange={(e) => setAnswers(e.target.checked)} /> The core answers
        </label>
        <CrewNotes {...state} onRetry={() => core.feed.retry()} />
      </div>
      <CrewMap crew={state.crew} selectedId={agent} onSelect={setAgent} artifactName={artifactName} />
    </main>
  );
}
