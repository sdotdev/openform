import { type Command, type CommandError, type CommandId, type Reply, type Request, TIME_LIMITS_MS } from "./generated";

/** Carries one request to the core. The desktop shell supplies it. */
export type Send = (request: Request) => Promise<Reply>;

const noReply = (limitMs: number): CommandError => ({
  code: "no_reply",
  message: `openform did not answer within ${Math.round(limitMs / 1000)} seconds.`,
  next_step: "Try again. If it keeps happening, restart openform. Saved work is safe.",
});

const shellFailed = (cause: unknown): CommandError => ({
  code: "internal",
  message: `openform could not pass on the request: ${cause instanceof Error ? cause.message : String(cause)}`,
  next_step: "Try again. If it keeps happening, restart openform. Saved work is safe.",
});

/**
 * An id that starts with the time (a UUID of version 7), as those from Rust do.
 * After a repair of the history, this tells a new prompt from one that may have
 * run before, so do not make command ids in any other way.
 */
export function newCommandId(now = Date.now()): CommandId {
  const time = now.toString(16).padStart(12, "0");
  const random = crypto.randomUUID();
  return `${time.slice(0, 8)}-${time.slice(8)}-7${random.slice(15)}`;
}

/**
 * Sends a command and always settles: with the reply, or with an error once the
 * time limit passes. To retry, pass the same `commandId`, and it runs only once.
 */
export async function send(
  via: Send,
  command: Command,
  commandId: CommandId = newCommandId(),
  limitMs: number = TIME_LIMITS_MS[command.command],
): Promise<Reply> {
  const failed = (error: CommandError): Reply => ({ command_id: commandId, result: "failed", error });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<Reply>((resolve) => {
    timer = setTimeout(() => resolve(failed(noReply(limitMs))), limitMs);
  });
  const reply = Promise.resolve()
    .then(() => via({ command_id: commandId, ...command }))
    .catch((cause) => failed(shellFailed(cause)));
  try {
    return await Promise.race([reply, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** Binds `send` to one way of reaching the core. */
export const sendWith = (via: Send) => (command: Command, commandId?: CommandId) => send(via, command, commandId);
