// A recorded example to play in the preview, so that the chat can be judged by
// hand. It only tells the page events, as a core would. No AI is asked.
// After the sample answer of preview.demo.ts (PR 238), with a permission question.

/** Runs in the page, so it uses nothing from outside itself. `head` is how many events the core holds already. */
export function recordedChat(head: number) {
  type Sent = { command: string; args?: { stream?: { project_id?: string }; approval_id?: string; decision?: string } };
  const w = window as unknown as { openformAgent?: object; fake: { tell: (batch: unknown) => void }; sent: Sent[] };
  let sequence = head;
  let turn = 0;
  // The chat shows its box only where agents run. Here they "do", and only a recording answers.
  w.openformAgent = {};
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

  let reads = 0;
  async function play(project: string) {
    const now = w.sent.filter((s) => s.command === "read_events" && s.args?.stream?.project_id).length;
    if (now !== reads) [reads, sequence, turn] = [now, head, 0];
    const at = { session_id: "ses-example", turn_id: `turn-example-${++turn}` };
    const tell = (events: [string, object][], previews: object[] = []) =>
      w.fake.tell({
        stream: { stream: "project", project_id: project },
        events: events.map(([kind, payload]) => ({
          event_id: `example-${++sequence}`,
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
      const pieces = text.match(/[\s\S]{1,90}/g) ?? [];
      for (const [piece, part] of pieces.entries()) {
        tell([], [{ ...at, of: "reply", block, piece, text: part }]);
        await wait(450);
      }
      tell([["reply.text", { block, first_piece: 0, last_piece: pieces.length - 1, text }]]);
    };
    const step = async (call: string, label: string, output: string, tool = "command") => {
      tell([["tool.started", { call, tool, label }]]);
      await wait(4000);
      tell([
        ["tool.output", { call, first_piece: 0, last_piece: 0, text: output }],
        ["tool.ended", { call, outcome: "completed", interrupted: false }],
      ]);
      await wait(700);
    };

    if (turn === 1) tell([["session.ready", { provider: "codex", model: "recorded example", resumed: false }]]);
    tell([["turn.started", { prompt: "Make the arm clear its lid", asked_by: { who: "user" } }]]);
    await wait(900);
    await say(`a${turn}`, "This is a recorded example, not a real AI. First I look at what the project holds.");
    await step(`b${turn}`, "openform_app: overview", "4 parts, 5 wires", "other");
    await step(`w${turn}`, "openform_app: wiring", "5 wires, no problem found", "other");
    await step(`r${turn}`, "Read firmware/arm.ino (5 - 7)", "3 lines read", "read");
    await step(`c${turn}`, "Edit /work/desk-arm/firmware/arm.ino", "1 file written", "edit");

    await step(`p${turn}`, "Edit /work/desk-arm/wires/light-power.json", "1 file written", "edit");

    const approval_id = `example-ap-${turn}`;
    tell([
      [
        "approval.requested",
        {
          approval_id,
          asked_by: "agent",
          title: "Run a command",
          details: {
            command: "rm -r build",
            folder: "/work/desk-arm",
            reason: "To build the firmware again from nothing",
            raw: { cmd: "rm -r build" },
          },
          choices: ["allow_once", "allow_for_session", "refuse"],
        },
      ],
    ]);
    const answer = () => w.sent.find((s) => s.command === "answer" && s.args?.approval_id === approval_id);
    while (!answer()) await wait(200);
    const refused = answer()?.args?.decision === "refuse";
    tell([
      [
        "approval.closed",
        { approval_id, asked_by: "agent", outcome: refused ? "refused" : "allowed", interrupted: false },
      ],
    ]);
    if (!refused) await step(`d${turn}`, "rm -r build", "");
    await say(
      `e${turn}`,
      `${refused ? "You said no, so nothing was deleted." : "The old build is gone."} **The lid is the part in the way.** In a real session I would now:\n\n- shorten the lid, so that the arm clears it\n- run the movement again in the 3D view\n- show you what changed before it is kept\n\nNothing here was really run.`,
    );
    tell([["turn.ended", { outcome: "completed", interrupted: false }]]);
  }

  addEventListener("DOMContentLoaded", () => {
    const button = document.createElement("button");
    const name = "▶ Play a recorded chat (not a real AI)";
    button.textContent = name;
    button.style.cssText =
      "position:fixed;right:16px;bottom:72px;z-index:99999;font:13px system-ui;padding:8px 14px;border:0;border-radius:99px;background:Canvas;color:CanvasText;box-shadow:0 0 0 1px GrayText;cursor:pointer";
    button.onclick = async () => {
      const project = w.sent.find((s) => s.command === "read_events" && s.args?.stream?.project_id)?.args?.stream
        ?.project_id;
      if (!project) {
        button.textContent = "Open Desk arm first, then press here";
        setTimeout(() => (button.textContent = name), 3000);
        return;
      }
      button.hidden = true;
      await play(project);
      button.hidden = false;
    };
    document.body.append(button);
  });
}
