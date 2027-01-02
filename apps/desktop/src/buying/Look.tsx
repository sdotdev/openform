// Asking the agent of the open session to look for prices. openform writes the
// request and takes the answer; this only says which session and which turn.
import { Button } from "@openform/ui";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useKept } from "../kept";
import { SessionsContext, useSessions } from "../sessions/context";
import type { SessionStore } from "../sessions/store";
import { providerName } from "../sessions/words";
import { send } from "../transport";

interface Looking {
  session: string;
  turn: string;
}

interface Looked {
  added: number;
  leftOut: string[];
}

interface Props {
  projectId: string;
  locked: boolean;
  /** Reads the list again, after offers were added to it. */
  read: () => Promise<void>;
  /** Something that is bought has had no price looked for yet. */
  unlooked: boolean;
}

export function Look(props: Props) {
  const store = useContext(SessionsContext);
  return store ? <Ask {...props} store={store} /> : null;
}

function Ask({ store, projectId, locked, read, unlooked }: Props & { store: SessionStore }) {
  const { sessions } = useSessions(store);
  const session = store.current();
  const [looking, setLooking] = useKept<Looking | null>("buy:looking", null);
  const [looked, setLooked] = useKept<Looked | null>("buy:looked", null);
  const [wrong, setWrong] = useKept("buy:look-wrong", "");
  const [sending, setSending] = useState(false);
  const taking = useRef("");
  const [asked, setAsked] = useKept("buy:asked", false);
  const ended = sessions.find((s) => s.id === looking?.session)?.turns.find((t) => t.id === looking?.turn)?.ended;

  const takeThem = useCallback(
    async ({ session, turn }: Looking) => {
      const result = await send({
        command: "take_offers",
        args: { project_id: projectId, session_id: session, turn_id: turn },
      });
      setLooking(null);
      if (result.result === "failed") return setWrong(`${result.error.message} ${result.error.next_step}`);
      if (result.answer.answer !== "offers") return;
      const { added, left_out } = result.answer.value;
      setLooked({ added, leftOut: left_out });
      await read();
    },
    [projectId, read, setLooking, setLooked, setWrong],
  );

  useEffect(() => {
    if (!looking || !ended || taking.current === looking.turn) return;
    taking.current = looking.turn;
    void takeThem(looking);
  }, [looking, ended, takeThem]);

  const ask = async () => {
    if (!session) return;
    setSending(true);
    setWrong("");
    setLooked(null);
    const result = await send({ command: "find_offers", args: { project_id: projectId, session_id: session.id } });
    setSending(false);
    if (result.result === "failed") return setWrong(`${result.error.message} ${result.error.next_step}`);
    if (result.answer.answer === "turn") setLooking({ session: session.id, turn: result.answer.value });
  };

  // Prices are looked for by themselves, once, when no turn is in the way. After that it is the button.
  const idle = !!session && session.turns.every((t) => t.ended);
  useEffect(() => {
    if (!unlooked || !idle || locked || asked || looking || sending) return;
    setAsked(true);
    void ask();
  });

  return (
    <section aria-label="Look for prices" className="flex flex-col items-start gap-1">
      {session ? (
        <Button variant="outline" disabled={locked || sending || !!looking} onClick={() => void ask()}>
          Ask {providerName(session.provider) || "the agent"} to look for prices
        </Button>
      ) : (
        <p>An agent can look for prices after your first message in the chat.</p>
      )}
      <p className="text-xs text-muted-foreground">
        It searches for what has no current price, on the same plan or key as the chat. What it brings counts only once
        you take it.
      </p>
      <p role="status">
        {looking && "It is looking. It may ask before it searches, and you answer in the chat."}
        {!looking &&
          looked &&
          (looked.added === 1 ? "1 offer was added. " : `${looked.added} offers were added. `) +
            (looked.added ? "Look at each before you take it." : "")}
      </p>
      {!looking && looked && looked.leftOut.length > 0 && (
        <details>
          <summary className="cursor-pointer">Left out: {looked.leftOut.length}</summary>
          <ul className="list-disc pl-5">
            {looked.leftOut.map((why) => (
              <li key={why}>{why}</li>
            ))}
          </ul>
        </details>
      )}
      {wrong && <p role="alert">{wrong}</p>}
    </section>
  );
}
