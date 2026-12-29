// A sample answer to play in the preview, so that the chat's movement can be judged
// by hand. It only tells the page events, as a core would. No AI is asked.

/** Runs in the page. `head` is how many events the stand-in core holds already. */
export function demo(head: number) {
  Object.assign(window, { openformAgent: {} });
  type Sent = { command: string; args?: { stream?: { project_id?: string } } };
  const w = window as unknown as { fake: { tell: (batch: unknown) => void }; sent: Sent[] };
  let sequence = head;
  let turn = 0;
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  async function play() {
    const project = w.sent.find((s) => s.command === "read_events" && s.args?.stream?.project_id)?.args?.stream
      ?.project_id;
    if (!project) return;
    const at = { session_id: "ses-demo", turn_id: `turn-demo-${++turn}` };
    const tell = (events: [string, object][], previews: object[] = []) =>
      w.fake.tell({
        stream: { stream: "project", project_id: project },
        events: events.map(([kind, payload]) => ({
          event_id: `demo-${++sequence}`,
          sequence,
          timestamp: new Date().toISOString(),
          source: "preview",
          schema_version: 1,
          project_id: project,
          ...at,
          kind,
          payload,
        })),
        previews,
        head: sequence,
      });
    // In bursts, as a program sends them.
    const say = async (block: string, text: string) => {
      const pieces = text.match(/[\s\S]{1,110}/g) ?? [];
      for (const [piece, part] of pieces.entries()) {
        tell([], [{ ...at, of: "reply", block, piece, text: part }]);
        await wait(550);
      }
      tell([["reply.text", { block, first_piece: 0, last_piece: pieces.length - 1, text }]]);
    };
    const step = async (call: string, label: string, output: string) => {
      tell([["tool.started", { call, tool: "command", label }]]);
      await wait(1200);
      tell([
        ["tool.output", { call, first_piece: 0, last_piece: 0, text: output }],
        ["tool.ended", { call, outcome: "completed", interrupted: false }],
      ]);
      await wait(900);
    };
    if (turn === 1) tell([["session.ready", { provider: "codex", model: "sample", resumed: false }]]);
    tell([["turn.started", { prompt: "Make a desk lamp with a button", asked_by: { who: "user" } }]]);
    await wait(1500);
    await say(`n${turn}`, "I will look at what the project holds first, so that nothing is added twice.");
    await step(`a${turn}`, "openform: overview", "4 parts, 5 wires");
    await step(`b${turn}`, "Edit /work/desk-arm/firmware/desk_lamp/desk_lamp.ino", "1 file written");
    const questions = JSON.stringify({
      kind: "questions",
      intro: "Two things before I go on.",
      questions: [{ id: "size", ask: "How big should it be?", options: ["Small", "Large"], suggest: 0 }],
    });
    await say(
      `r${turn}`,
      `Here is the plan for the lamp. **Press the button** and the light comes on, and a small flag swings while you hold it.\n\n- An Arduino Uno runs it, powered from your computer.\n- The bulb needs a driver and a power supply of its own, so it cannot be tried in openform yet.\n- The base is printed, about 90 mm across.\n\n\`\`\`openform\n${questions}\n\`\`\`\n\nPick a size, or tell me what to change.`,
    );
    tell([["turn.ended", { outcome: "completed", interrupted: false }]]);
  }
  addEventListener("DOMContentLoaded", () => {
    const button = document.createElement("button");
    button.textContent = "▶ Play a sample answer";
    button.style.cssText =
      "position:fixed;right:16px;bottom:16px;z-index:99999;font:13px system-ui;padding:8px 14px;border:0;border-radius:99px;background:Canvas;color:CanvasText;box-shadow:0 0 0 1px GrayText;cursor:pointer";
    button.onclick = async () => {
      button.disabled = true;
      await play();
      button.disabled = false;
    };
    document.body.append(button);
  });
}
